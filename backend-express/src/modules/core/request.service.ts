/**
 * File: backend-express/src/modules/core/request.service.ts
 *
 * Purpose: Implements domain service responsibilities for the core domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import crypto from 'crypto';
import prisma from '../../config/database';
import { ValidationError, NotFoundError, ForbiddenError } from '../../utils/errors';
import { AuditService } from './audit.service';
import { RoleCode } from '../../types/roles';
import { Prisma } from '@prisma/client';
import { postRequestDisbursement } from '../finance/request-disbursement.service';
import { BudgetingService } from '../finance/budgeting.service';
import { DEFAULT_RECURRING_DAYS, meetingOccurrenceDates, normalizeRecurringDays } from './meeting-occurrence.service';
import { normalizeRequestStatus } from './request-status';
import { moveOpportunityStage } from '../crm/crm-pipeline.service';
import { HrService } from '../hr/hr.service';
import { assertLeaveQuotaStillAvailable, recordLeaveDetail, validateLeaveRequest, type ValidatedLeave } from '../hr/hr-leave.service';
import { getExecutiveUserIds, isHrTier1User } from '../hr/hr-approval.util';

export interface TaggedUser {
  id: string;
  name: string;
  avatar_url?: string;
  email?: string;
  role?: string;
}

export interface LPJInvoiceItem {
  invoice_number?: string;
  amount?: number;
  file_url: string;
  description?: string;
}

export interface CreateRequestPayload {
  request_type: 'MEETING' | 'LEAVE' | 'OTHER' | 'FUND_REQUEST';
  title: string;
  description?: string;
  amount?: number;
  budget_category?: string;
  bank_target?: string;
  project_id?: string;
  department_id?: string;
  cost_center_id?: string;
  budget_allocation_id?: string;
  crm_opportunity_id?: string;
  external_participants?: Array<{ name: string; email?: string }>;

  /**
   * User yang ditugaskan menangani request.
   * Null / undefined berarti request belum di-assign.
   */
  assignee_user_id?: string;

  start_at?: string | Date;
  end_at?: string | Date;
  tagged_users?: TaggedUser[];
  attachment_url?: string;
  /** Kode jenis cuti (hanya untuk LEAVE) dari pengaturan HR. */
  leave_type_code?: string;
  is_draft?: boolean;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  meeting_type?: 'INTERNAL' | 'CLIENT' | 'VENDOR' | 'PROJECT' | 'OTHER';
  recurrence_type?: 'RECURRING' | 'NON_RECURRING';
  recurrence_end_at?: string | Date | null;
  recurrence_days?: number[];
  timezone?: string;
  location?: string;
  meeting_url?: string;
  organizer_user_id?: string;
  notetaker_user_id?: string;
  agenda_items?: Array<{ title: string; description?: string; presenter_user_id?: string; planned_duration_minutes?: number }>;
}

export class RequestService {

  // ---------------------------------------------------------------------------
  // 1. CREATE REQUEST CARD
  // ---------------------------------------------------------------------------

/**
 * createRequest implements a named method within this file's domain service boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `core_workflow_instance`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
static async createRequest(
  payload: CreateRequestPayload,
  userId: string,
  companyId: string,
  tenantId?: string | null,
) {
  const {
    request_type,
    title: rawTitle,
    description: rawDescription,
    leave_type_code,
    amount,
    budget_category,
    bank_target,
    project_id,
    department_id,
    cost_center_id,
    budget_allocation_id,
    crm_opportunity_id,
    external_participants = [],
    assignee_user_id,
    start_at,
    end_at,
    tagged_users = [],
    attachment_url,
    is_draft,
    priority = 'MEDIUM',
    meeting_type = 'INTERNAL',
    recurrence_type = 'NON_RECURRING',
    recurrence_end_at,
    recurrence_days,
    timezone = 'Asia/Jakarta',
    location,
    meeting_url,
    organizer_user_id,
    notetaker_user_id,
    agenda_items = [],
  } = payload;

  let title = rawTitle;
  let description = rawDescription;
  if (!title || title.trim().length === 0) {
    throw new ValidationError('Judul/Topik request wajib diisi.');
  }

  if (
    request_type === 'FUND_REQUEST' &&
    (!amount || Number(amount) <= 0)
  ) {
    throw new ValidationError(
      'Nominal dana (amount) wajib diisi lebih dari 0 untuk Fund Request.',
    );
  }

  const meetingStart = start_at ? new Date(start_at) : null;
  const meetingEnd = end_at ? new Date(end_at) : null;
  const recurrenceEnd = recurrence_end_at ? new Date(recurrence_end_at) : null;
  const normalizedRecurringDays = recurrence_type === 'RECURRING'
    ? normalizeRecurringDays(recurrence_days)
    : [...DEFAULT_RECURRING_DAYS];
  if (request_type === 'MEETING') {
    if (!meetingStart || !meetingEnd || Number.isNaN(meetingStart.getTime()) || Number.isNaN(meetingEnd.getTime())) {
      throw new ValidationError('Waktu mulai dan selesai wajib diisi untuk Meeting Request.');
    }
    if (meetingEnd <= meetingStart) {
      throw new ValidationError('Waktu selesai meeting harus setelah waktu mulai.');
    }
    if (!['RECURRING', 'NON_RECURRING'].includes(recurrence_type)) {
      throw new ValidationError('Tipe schedule meeting tidak valid.');
    }
    if (recurrence_type === 'RECURRING') {
      if (!recurrenceEnd || Number.isNaN(recurrenceEnd.getTime())) {
        throw new ValidationError('Tanggal akhir recurring wajib diisi.');
      }
      meetingOccurrenceDates({ recurrence_type, recurrence_end_at: recurrenceEnd, recurrence_days: normalizedRecurringDays,
        start_at: meetingStart, timezone });
    }
    if (crm_opportunity_id) {
      const opportunity = await prisma.crm_opportunity.findFirst({
        where: { id: crm_opportunity_id, company_id: companyId },
        select: { id: true },
      });
      if (!opportunity) throw new ValidationError('Opportunity CRM tidak ditemukan pada company aktif.');
    }
    for (const participant of external_participants) {
      if (!participant.name?.trim()) throw new ValidationError('Nama peserta eksternal meeting wajib diisi.');
      if (participant.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(participant.email.trim())) {
        throw new ValidationError('Email peserta eksternal meeting tidak valid.');
      }
    }
  } else if (request_type === 'LEAVE') {
    if (!meetingStart || !meetingEnd || Number.isNaN(meetingStart.getTime()) || Number.isNaN(meetingEnd.getTime())) {
      throw new ValidationError('Tanggal dan jam mulai serta selesai wajib diisi untuk cuti/izin.');
    }
    if (meetingEnd <= meetingStart) {
      throw new ValidationError('Waktu selesai cuti harus setelah waktu mulai.');
    }
  } else if (crm_opportunity_id || external_participants.length) {
    throw new ValidationError('Tautan Opportunity dan peserta eksternal hanya berlaku untuk Meeting.');
  }

  // Cuti: validasi jenis, batas hari berturut-turut, tabrakan tanggal, dan kuota tahunan.
  let validatedLeave: ValidatedLeave | null = null;
  if (request_type === 'LEAVE' && meetingStart && meetingEnd) {
    validatedLeave = await validateLeaveRequest(companyId, userId, { leave_type_code, start_at: meetingStart, end_at: meetingEnd });
    title = `[${validatedLeave.type.name}] ${title.trim()}`;
    const baseDescription = (description ?? '').trim();
    description = `${baseDescription}${baseDescription ? '\n\n' : ''}Jenis: ${validatedLeave.type.name} | ${validatedLeave.start_date} s/d ${validatedLeave.end_date} | ${validatedLeave.working_days} hari kerja | ${validatedLeave.type.deducts_quota ? 'Memotong kuota cuti' : 'Tidak memotong kuota'}`;
  }

  // ---------------------------------------------------------------------------
  // Leave routing: auto-assign ke HR (jika ada) atau Executive sebagai fallback.
  // Pemohon tidak perlu memilih tujuan secara manual (Requirement §5).
  // ---------------------------------------------------------------------------
  let effectiveAssigneeUserId = assignee_user_id ?? null;
  // HR Tier 1 tidak boleh meng-ACC cutinya sendiri: pengajuannya dialihkan ke Direktur/Executive.
  const requesterIsHrLead = request_type === 'LEAVE' ? await isHrTier1User(companyId, userId) : false;
  if (request_type === 'LEAVE' && !effectiveAssigneeUserId) {
    const approvers = requesterIsHrLead
      ? await getExecutiveUserIds(companyId)
      : await HrService.getHrTier1Users(companyId);
    effectiveAssigneeUserId = approvers.filter((id) => id !== userId)[0] ?? null;
  }

  /**
   * Kalau request langsung di-assign saat dibuat,
   * pastikan user tersebut:
   *
   * - aktif
   * - memang anggota company yang sama
   */
  if (effectiveAssigneeUserId) {
    const assigneeToValidate = effectiveAssigneeUserId;
    const [assignee, membership, activeMembership] = await Promise.all([
      prisma.iam_user.findFirst({
        where: {
          id: assigneeToValidate,
          is_active: true,
        },
        select: {
          id: true,
          full_name: true,
        },
      }),

      prisma.iam_user_role.findFirst({
        where: {
          user_id: assigneeToValidate,
          company_id: companyId,
        },
        select: {
          id: true,
        },
      }),
      prisma.iam_user_company_membership.findFirst({
        where: { user_id: assigneeToValidate, company_id: companyId, status: 'ACTIVE' },
        select: { id: true },
      }),
    ]);

    if (!assignee || (!membership && !activeMembership)) {
      throw new ValidationError(
        'User assignee tidak ditemukan atau bukan anggota company aktif.',
      );
    }
  }

  const requestNumber = `REQ-${Date.now()
    .toString()
    .slice(-6)}`;

  const initialStatus = is_draft
    ? 'DRAFT'
    : request_type === 'LEAVE' ? 'PENDING_HR' : 'REGISTERED';

  /**
   * Workflow instance tetap menjadi status backplane.
   */
  const instanceId = crypto.randomUUID();
  const requesterUser = await prisma.iam_user.findFirst({
    where: { id: userId },
    select: { department_id: true, role_level: true },
  }).catch(() => null);
  const resolvedDepartmentId = department_id ?? requesterUser?.department_id ?? null;

  await prisma.$transaction(async (tx) => {
    await tx.core_workflow_instance.create({ data: {
      id: instanceId,
      tenant_id: tenantId ?? null,
      company_id: companyId,
      created_by_id: userId,

      workflow_code: `INTERNAL_${request_type}`,
      current_state: initialStatus,

      status: is_draft ? 'DRAFT' : request_type === 'LEAVE' ? 'IN_PROGRESS' : 'COMPLETED',
      completed_at: is_draft || request_type === 'LEAVE' ? null : new Date(),

      started_at: new Date(),
    } });

    await tx.request_ticket.create({ data: {
      id: instanceId,
      tenant_id: tenantId ?? null,
      company_id: companyId,
      created_by_id: userId,
      workflow_instance_id: instanceId,
      request_number: requestNumber,
      request_type,
      title: title.trim(),
      description: description?.trim() ?? '',
      requester_user_id: userId,
      assignee_user_id: effectiveAssigneeUserId,
      project_id: project_id ?? null,
      department_id: resolvedDepartmentId,
      cost_center_id: cost_center_id ?? null,
      budget_allocation_id: budget_allocation_id ?? null,
      priority,
      status: initialStatus,
      submitted_at: is_draft ? null : new Date(),
      completed_at: is_draft || request_type === 'LEAVE' ? null : new Date(),
    } });

    if (validatedLeave) {
      await recordLeaveDetail(tx, { requestId: instanceId, companyId, userId, validated: validatedLeave });
    }

    if (request_type === 'MEETING' && meetingStart && meetingEnd) {
      const meetingId = crypto.randomUUID();
      await tx.request_meeting.create({ data: {
        id: meetingId,
        tenant_id: tenantId ?? null,
        company_id: companyId,
        created_by_id: userId,
        request_id: instanceId,
        crm_opportunity_id: crm_opportunity_id ?? null,
        organizer_user_id: organizer_user_id ?? userId,
        notetaker_user_id: notetaker_user_id ?? null,
        meeting_type,
        recurrence_type,
        recurrence_end_at: recurrence_type === 'RECURRING' ? recurrenceEnd : null,
        recurrence_days: normalizedRecurringDays,
        start_at: meetingStart,
        end_at: meetingEnd,
        timezone,
        location: location?.trim() || null,
        meeting_url: meeting_url?.trim() || null,
        agenda_summary: description?.trim() || null,
        status: is_draft ? 'DRAFT' : 'SCHEDULED',
      } });

      if (crm_opportunity_id && !is_draft) {
        const linkedOpportunity = await tx.crm_opportunity.findFirst({
          where: { id: crm_opportunity_id, company_id: companyId },
          select: { id: true, pipeline_stage: true, status: true },
        });
        if (!linkedOpportunity) throw new ValidationError('Opportunity CRM tidak ditemukan pada company aktif.');
        if (['PROSPECT', 'OPEN', 'FOLLOW_UP'].includes(String(linkedOpportunity.pipeline_stage || '').toUpperCase())) await moveOpportunityStage(tx, {
          opportunityId: linkedOpportunity.id, companyId, stage: 'DISCOVERY', actorId: userId,
          reason: 'Meeting discovery dijadwalkan dari CRM',
        });
      }

      const participantIds = Array.from(new Set([
        organizer_user_id ?? userId,
        notetaker_user_id,
        ...tagged_users.map((item) => item.id),
      ].filter((id): id is string => Boolean(id))));
      if (participantIds.length) {
        await tx.request_meeting_participant.createMany({ data: participantIds.map((participantId) => ({
          id: crypto.randomUUID(), tenant_id: tenantId ?? null, company_id: companyId,
          created_by_id: userId, meeting_id: meetingId, user_id: participantId,
          participant_role: participantId === (organizer_user_id ?? userId) ? 'ORGANIZER' : participantId === notetaker_user_id ? 'NOTETAKER' : 'ATTENDEE',
          invitation_status: participantId === userId ? 'ACCEPTED' : 'PENDING',
        })) });
      }
      const cleanExternalParticipants = external_participants.filter((item) => item.name?.trim());
      if (cleanExternalParticipants.length) {
        await tx.request_meeting_participant.createMany({ data: cleanExternalParticipants.map((item) => ({
          id: crypto.randomUUID(), tenant_id: tenantId ?? null, company_id: companyId,
          created_by_id: userId, meeting_id: meetingId, user_id: null,
          external_name: item.name.trim(), external_email: item.email?.trim() || null,
          participant_role: 'ATTENDEE', invitation_status: 'PENDING',
        })) });
      }
      const cleanAgenda = agenda_items.filter((item) => item.title?.trim());
      if (cleanAgenda.length) {
        await tx.request_meeting_agenda.createMany({ data: cleanAgenda.map((item, index) => ({
          id: crypto.randomUUID(), tenant_id: tenantId ?? null, company_id: companyId,
          created_by_id: userId, meeting_id: meetingId, sequence_number: index + 1,
          title: item.title.trim(), description: item.description?.trim() || null,
          presenter_user_id: item.presenter_user_id ?? null,
          planned_duration_minutes: item.planned_duration_minutes ?? null,
        })) });
      }
    }
  });

  // Every person involved in a meeting receives a personal notification. The
  // creator is excluded because they are already looking at the newly-created
  // request; assignee notifications remain handled by the existing flow below.
  if (request_type === 'MEETING' && meetingStart && meetingEnd && !is_draft) {
    const meeting = await prisma.request_meeting.findUnique({
      where: { request_id: instanceId },
      select: { id: true },
    });
    // Seluruh orang yang di-invite di meeting (organizer, notulis, PIC/assignee, peserta)
    // kecuali pembuat/creator meeting mendapatkan notifikasi undangan meeting.
    const relatedUserIds = Array.from(new Set([
      organizer_user_id,
      notetaker_user_id,
      effectiveAssigneeUserId,
      ...tagged_users.map((item) => item.id),
    ].filter((id): id is string => Boolean(id) && id !== userId)));
    await Promise.all(relatedUserIds.map((recipientUserId) => this.createNotification({
      title: `Undangan Meeting: ${title.trim()}`,
      message: `${requestNumber} dijadwalkan ${meetingStart.toLocaleString('id-ID', { timeZone: timezone })}. Anda diundang dalam meeting ini.`,
      action_url: meeting ? `/requests?meeting=${meeting.id}` : '/requests',
      notification_type: 'MEETING_INVITATION',
      priority: 'HIGH',
      recipient_user_id: recipientUserId,
      actor_user_id: userId,
      company_id: companyId,
    })));
  }

  // Auto-commit budget reservation for FUND_REQUEST when active budget plan line matches
  let budgetReservation: any = null;
  if (request_type === 'FUND_REQUEST' && !is_draft && amount && Number(amount) > 0) {
    try {
      budgetReservation = await BudgetingService.autoCommitForFundRequest({
        companyId,
        tenantId: tenantId ?? null,
        userId,
        requestId: instanceId,
        description: `Komitmen Fund Request ${requestNumber}: ${title.trim()}`,
        amount: Number(amount),
        departmentId: resolvedDepartmentId,
        costCenterId: cost_center_id ?? null,
        projectId: project_id ?? null,
        allocationId: budget_allocation_id ?? null,
      });
    } catch (budgetErr) {
      if (budget_allocation_id) {
        throw budgetErr;
      }
    }
  }

  /**
   * Persistent request payload.
   */
  const requestData = {
    id: instanceId,

    request_number: requestNumber,

    request_type,

    title,

    description: description ?? '',

    amount:
      amount !== undefined &&
      amount !== null
        ? Number(amount)
        : null,

    budget_category:
      budget_category ??
      (
        request_type === 'FUND_REQUEST'
          ? 'OPERATIONAL'
          : null
      ),

    bank_target:
      bank_target ?? null,

    project_id:
      project_id ?? null,

    department_id:
      resolvedDepartmentId,

    cost_center_id:
      cost_center_id ?? null,

    budget_allocation_id:
      budgetReservation?.allocation_id ?? budget_allocation_id ?? null,

    budget_reservation_id:
      budgetReservation?.id ?? null,

    /**
     * NEW
     */
    assignee_user_id:
      effectiveAssigneeUserId,

    start_at:
      start_at
        ? new Date(start_at).toISOString()
        : null,

    end_at:
      end_at
        ? new Date(end_at).toISOString()
        : null,

    tagged_users,

    attachment_url:
      attachment_url ?? null,

    status:
      initialStatus,

    created_by_id:
      userId,

    company_id:
      companyId ?? null,

    created_at:
      new Date().toISOString(),

    updated_at:
      new Date().toISOString(),

    om_review: null,
    exec_review: null,
    disbursement: null,
    lpj: null,
  };

  /**
   * CREATE_REQUEST tetap menjadi base snapshot request.
   */
  await AuditService.logDeltaEvent({
    entity: 'core_internal_request',
    entityId: instanceId,
    action: 'CREATE_REQUEST',

    before: {},

    after:
      requestData as any,

    userId,

    description:
      `Permohonan baru ${request_type}: ${title} (${requestNumber})${
        amount
          ? ` sebesar Rp ${Number(amount).toLocaleString('id-ID')}`
          : ''
      }`,

    companyId:
      companyId ?? undefined,
  });

  /**
   * Targeted notifications — hanya pihak yang benar-benar terlibat (Requirement §7).
   * Tidak ada broadcast ke seluruh role.
   */
  if (!is_draft) {
    if (request_type === 'LEAVE') {
      const leaveNotice = {
        title: `Permohonan Cuti/Izin Baru: ${title}`,
        message: requesterIsHrLead
          ? `${requestNumber} diajukan oleh HR Tier 1 dan memerlukan persetujuan Direktur/Executive.`
          : `${requestNumber} memerlukan penanganan HR Level 1.`,
        actionUrl: `/requests?tab=request&requestId=${instanceId}`,
        referenceId: instanceId,
      };
      if (requesterIsHrLead) {
        await HrService.notifyUsers(companyId, userId, await getExecutiveUserIds(companyId), leaveNotice);
      } else {
        await HrService.notifyHrTier1(companyId, userId, leaveNotice);
      }
    } else if (request_type === 'OTHER') {
      if (effectiveAssigneeUserId && effectiveAssigneeUserId !== userId) {
        await this.createNotification({
          title: `Permintaan Baru Ditugaskan kepada Anda: ${title}`,
          message: `${requestNumber} — ${title}. Memerlukan tindak lanjut Anda.`,
          action_url: `/dashboard?tab=requests&id=${instanceId}`,
          notification_type: 'REQUEST_ASSIGNED',
          priority: 'MEDIUM',
          recipient_user_id: effectiveAssigneeUserId,
          actor_user_id: userId,
          company_id: companyId ?? null,
        });
      }
    } else if (request_type === 'MEETING') {
      // Notifikasi sudah dikirimkan secara serentak kepada seluruh peserta yang di-invite di atas.
    } else {
      if (effectiveAssigneeUserId && effectiveAssigneeUserId !== userId) {
        await this.createNotification({
          title: 'Request Baru Ditugaskan kepada Anda',
          message: `${requestNumber} — ${title}`,
          action_url: `/dashboard?tab=requests&id=${instanceId}`,
          notification_type: 'REQUEST_ASSIGNED',
          priority: 'MEDIUM',
          recipient_user_id: effectiveAssigneeUserId,
          actor_user_id: userId,
          company_id: companyId ?? null,
        });
      }
    }
  }

  const createdMeeting = request_type === 'MEETING'
    ? await prisma.request_meeting.findUnique({ where: { request_id: instanceId }, select: { id: true } })
    : null;
  return { ...requestData, ...(createdMeeting ? { meeting_id: createdMeeting.id } : {}) };
}

  static async updateLeaveRequest(params: {
    requestId: string;
    companyId: string;
    userId: string;
    title: string;
    description?: string;
    start_at: string | Date;
    end_at: string | Date;
    leave_type_code?: string;
    attachment_url?: string | null;
  }) {
    const { requestId, companyId, userId } = params;
    const rawTitle = String(params.title ?? '').trim();
    if (!rawTitle) throw new ValidationError('Judul pengajuan cuti wajib diisi.');

    const ticket = await prisma.request_ticket.findFirst({
      where: { id: requestId, company_id: companyId, request_type: 'LEAVE', cancelled_at: null },
      select: { id: true, request_number: true, requester_user_id: true, status: true, title: true, description: true },
    });
    if (!ticket) throw new NotFoundError('Pengajuan cuti');
    if (ticket.requester_user_id !== userId) {
      throw new ForbiddenError('Hanya pemohon yang dapat mengubah pengajuan cuti ini.');
    }
    if (!['PENDING_HR', 'REGISTERED'].includes(ticket.status)) {
      throw new ValidationError('Pengajuan cuti sudah diverifikasi/diproses dan tidak dapat diubah lagi.');
    }

    const meetingStart = new Date(params.start_at);
    const meetingEnd = new Date(params.end_at);
    if (Number.isNaN(meetingStart.getTime()) || Number.isNaN(meetingEnd.getTime())) {
      throw new ValidationError('Tanggal mulai dan selesai cuti wajib diisi dengan format valid.');
    }

    const validatedLeave = await validateLeaveRequest(
      companyId,
      userId,
      { leave_type_code: params.leave_type_code, start_at: meetingStart, end_at: meetingEnd },
      ticket.id,
    );

    const cleanTitle = rawTitle.replace(/^\[[^\]]+\]\s*/, '').trim() || rawTitle;
    const formattedTitle = `[${validatedLeave.type.name}] ${cleanTitle}`;
    const baseDescription = String(params.description ?? '')
      .replace(/\n*Jenis:\s*[^|\n]+\|\s*\d{4}-\d{2}-\d{2}\s*s\/d\s*\d{4}-\d{2}-\d{2}\s*\|\s*\d+\s*hari kerja\s*\|[^\n]*$/i, '')
      .trim();
    const formattedDescription = `${baseDescription}${baseDescription ? '\n\n' : ''}Jenis: ${validatedLeave.type.name} | ${validatedLeave.start_date} s/d ${validatedLeave.end_date} | ${validatedLeave.working_days} hari kerja | ${validatedLeave.type.deducts_quota ? 'Memotong kuota cuti' : 'Tidak memotong kuota'}`;

    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.request_ticket.updateMany({
        where: { id: ticket.id, company_id: companyId, status: { in: ['PENDING_HR', 'REGISTERED'] }, cancelled_at: null },
        data: {
          title: formattedTitle,
          description: formattedDescription,
        },
      });
      if (changed.count !== 1) {
        throw new ValidationError('Pengajuan cuti sudah diverifikasi/diproses dan tidak dapat diubah lagi.');
      }
      await recordLeaveDetail(tx, { requestId: ticket.id, companyId, userId, validated: validatedLeave });
      return tx.request_ticket.findUnique({ where: { id: ticket.id } });
    });

    await AuditService.logDeltaEvent({
      entity: 'core_internal_request',
      entityId: ticket.id,
      action: 'UPDATE_LEAVE_REQUEST',
      before: { title: ticket.title, description: ticket.description } as any,
      after: {
        title: formattedTitle,
        description: formattedDescription,
        start_at: meetingStart.toISOString(),
        end_at: meetingEnd.toISOString(),
        ...(params.attachment_url !== undefined ? { attachment_url: params.attachment_url || null } : {}),
      } as any,
      userId,
      description: `Perubahan pengajuan cuti ${ticket.request_number}: ${formattedTitle}`,
      companyId,
    });

    return updated;
  }

  static async decideLeaveByHr(params: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    remarks?: string;
    approverUserId: string;
    companyId: string;
    /** True bila pemutus adalah Direktur/Company Admin/Super Admin. */
    approverIsExecutive?: boolean;
  }) {
    const { requestId, decision, approverUserId, companyId } = params;
    const remarks = String(params.remarks ?? '').trim();
    if (decision === 'REJECT' && !remarks) throw new ValidationError('Alasan penolakan cuti wajib diisi.');

    const ticket = await prisma.request_ticket.findFirst({
      where: { id: requestId, company_id: companyId, request_type: 'LEAVE', cancelled_at: null },
      select: { id: true, requester_user_id: true, request_number: true, title: true, status: true, workflow_instance_id: true },
    });
    if (!ticket) throw new NotFoundError('Pengajuan cuti');
    if (!['PENDING_HR', 'REGISTERED'].includes(ticket.status)) {
      throw new ValidationError(`Pengajuan cuti sudah diproses atau tidak menunggu HR (status: ${ticket.status}).`);
    }

    // Tidak ada yang boleh memutuskan cutinya sendiri. Cuti HR Tier 1 hanya diputuskan Direktur/Executive.
    if (ticket.requester_user_id === approverUserId) {
      throw new ForbiddenError('Anda tidak dapat menyetujui atau menolak pengajuan cuti milik sendiri.');
    }
    const requesterIsHrLead = await isHrTier1User(companyId, ticket.requester_user_id);
    if (requesterIsHrLead) {
      if (!params.approverIsExecutive) throw new ForbiddenError('Pengajuan cuti HR Tier 1 hanya dapat diputuskan oleh Direktur/Executive.');
    } else if (!params.approverIsExecutive && !(await isHrTier1User(companyId, approverUserId))) {
      throw new ForbiddenError('Hanya HR Tier 1 atau Direktur/Executive yang dapat memutuskan pengajuan cuti.');
    }
    if (decision === 'APPROVE') await assertLeaveQuotaStillAvailable(companyId, ticket.requester_user_id, ticket.id);

    const nextStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const changed = await tx.request_ticket.updateMany({
        where: { id: ticket.id, company_id: companyId, status: { in: ['PENDING_HR', 'REGISTERED'] }, cancelled_at: null },
        data: { status: nextStatus, completed_at: now },
      });
      if (changed.count !== 1) throw new ValidationError('Pengajuan cuti sudah diproses pengguna lain. Muat ulang daftar.');
      await tx.core_workflow_instance.update({
        where: { id: ticket.workflow_instance_id },
        data: { current_state: nextStatus, status: 'COMPLETED', completed_at: now },
      });
      await tx.core_workflow_approval.create({
        data: {
          id: crypto.randomUUID(),
          company_id: companyId,
          workflow_instance_id: ticket.workflow_instance_id,
          approver_user_id: approverUserId,
          created_by_id: approverUserId,
          approval_level: 'HR_TIER_1_LEAVE',
          decision,
          remarks,
          decided_at: now,
        },
      });
    });

    await AuditService.logDeltaEvent({
      entity: 'core_internal_request',
      entityId: ticket.id,
      action: `HR_LEAVE_${decision}`,
      before: { status: ticket.status },
      after: { status: nextStatus, approval_level: 'HR_TIER_1_LEAVE', remarks },
      userId: approverUserId,
      companyId,
      description: `HR Tier 1 ${decision === 'APPROVE' ? 'menyetujui' : 'menolak'} pengajuan cuti ${ticket.request_number}.`,
    });

    await this.createNotification({
      title: decision === 'APPROVE' ? 'Pengajuan cuti disetujui' : 'Pengajuan cuti ditolak',
      message: `${ticket.request_number} — ${ticket.title}${remarks ? `. Catatan HR: ${remarks}` : ''}`,
      action_url: `/requests?tab=request&requestId=${ticket.id}`,
      notification_type: 'HR_LEAVE_DECISION',
      priority: decision === 'APPROVE' ? 'MEDIUM' : 'HIGH',
      recipient_user_id: ticket.requester_user_id,
      actor_user_id: approverUserId,
      company_id: companyId,
    });
    return { id: ticket.id, status: nextStatus, decision, remarks };
  }

  static async cancelRequest(params: { requestId: string; requesterUserId: string; companyId: string; reason?: string }) {
    const { requestId, requesterUserId, companyId } = params;
    const reason = String(params.reason ?? '').trim();
    const ticket = await prisma.request_ticket.findFirst({
      where: { id: requestId, company_id: companyId, request_type: { in: ['LEAVE', 'OTHER'] }, created_by_id: requesterUserId },
      select: { id: true, requester_user_id: true, request_number: true, title: true, status: true, workflow_instance_id: true, cancelled_at: true },
    });
    if (!ticket) throw new NotFoundError('Request milik Anda');
    if (ticket.cancelled_at || ['CANCELLED', 'CANCELLATION_PENDING'].includes(ticket.status)) {
      throw new ValidationError('Request ini sudah dibatalkan atau sedang menunggu persetujuan pembatalan.');
    }

    const approvalRequired = ['APPROVED', 'COMPLETED', 'IN_PROGRESS', 'DISBURSED'].includes(ticket.status);
    const now = new Date();
    if (approvalRequired) {
      await prisma.$transaction(async (tx) => {
        const changed = await tx.request_ticket.updateMany({
          where: { id: ticket.id, company_id: companyId, status: ticket.status, cancelled_at: null },
          data: { status: 'CANCELLATION_PENDING' },
        });
        if (changed.count !== 1) throw new ValidationError('Status request sudah berubah. Muat ulang daftar.');
        await tx.core_workflow_instance.update({ where: { id: ticket.workflow_instance_id }, data: { current_state: 'CANCELLATION_PENDING' } });
        await tx.core_workflow_approval.create({ data: {
          id: crypto.randomUUID(), company_id: companyId, workflow_instance_id: ticket.workflow_instance_id,
          approver_user_id: null, created_by_id: requesterUserId, approval_level: 'REQUEST_CANCELLATION',
          decision: 'PENDING', remarks: JSON.stringify({ reason, previous_status: ticket.status }), decided_at: null,
        } });
      });
      await AuditService.logDeltaEvent({ entity: 'core_internal_request', entityId: ticket.id, action: 'REQUEST_CANCELLATION_SUBMITTED', before: { status: ticket.status }, after: { status: 'CANCELLATION_PENDING', reason }, userId: requesterUserId, companyId, description: `Permintaan pembatalan ${ticket.request_number} menunggu persetujuan HR Tier 1.` });
      return { id: ticket.id, status: 'CANCELLATION_PENDING', approval_required: true };
    }

    await prisma.$transaction(async (tx) => {
      const changed = await tx.request_ticket.updateMany({
        where: { id: ticket.id, company_id: companyId, status: ticket.status, cancelled_at: null },
        data: { status: 'CANCELLED', cancelled_at: now, completed_at: now },
      });
      if (changed.count !== 1) throw new ValidationError('Status request sudah berubah. Muat ulang daftar.');
      await tx.core_workflow_instance.update({ where: { id: ticket.workflow_instance_id }, data: { current_state: 'CANCELLED', status: 'COMPLETED', completed_at: now } });
    });
    await AuditService.logDeltaEvent({ entity: 'core_internal_request', entityId: ticket.id, action: 'REQUEST_CANCELLED', before: { status: ticket.status }, after: { status: 'CANCELLED', reason }, userId: requesterUserId, companyId, description: `Request ${ticket.request_number} dibatalkan pemohon.` });
    return { id: ticket.id, status: 'CANCELLED', approval_required: false };
  }

  static async decideRequestCancellation(params: { requestId: string; decision: 'APPROVE' | 'REJECT'; remarks?: string; approverUserId: string; companyId: string }) {
    const { requestId, decision, approverUserId, companyId } = params;
    const ticket = await prisma.request_ticket.findFirst({ where: { id: requestId, company_id: companyId, status: 'CANCELLATION_PENDING', request_type: { in: ['LEAVE', 'OTHER'] } } });
    const pending = ticket ? await prisma.core_workflow_approval.findFirst({
      where: { company_id: companyId, workflow_instance_id: ticket.workflow_instance_id, approval_level: 'REQUEST_CANCELLATION', decision: 'PENDING' },
      orderBy: { created_at: 'desc' },
    }) : null;
    if (!pending || !ticket) throw new NotFoundError('Pembatalan request yang menunggu persetujuan');
    const metadata = (() => { try { return JSON.parse(pending.remarks || '{}') as { reason?: string; previous_status?: string }; } catch { return {}; } })();
    const previousStatus = metadata.previous_status || 'APPROVED';
    const reason = String(params.remarks ?? '').trim();
    const now = new Date();
    const nextStatus = decision === 'APPROVE' ? 'CANCELLED' : previousStatus;
    await prisma.$transaction(async (tx) => {
      const changed = await tx.request_ticket.updateMany({ where: { id: ticket.id, company_id: companyId, status: 'CANCELLATION_PENDING', cancelled_at: null }, data: decision === 'APPROVE' ? { status: nextStatus, cancelled_at: now, completed_at: now } : { status: nextStatus } });
      if (changed.count !== 1) throw new ValidationError('Status request sudah berubah. Muat ulang daftar.');
      await tx.core_workflow_instance.update({ where: { id: ticket.workflow_instance_id }, data: decision === 'APPROVE' ? { current_state: nextStatus, status: 'COMPLETED', completed_at: now } : { current_state: nextStatus } });
      await tx.core_workflow_approval.update({ where: { id: pending.id }, data: { approver_user_id: approverUserId, created_by_id: pending.created_by_id || approverUserId, decision: decision === 'APPROVE' ? 'CANCEL_APPROVE' : 'CANCEL_REJECT', remarks: JSON.stringify({ ...metadata, decision_remarks: reason }), decided_at: now } });
    });
    await AuditService.logDeltaEvent({ entity: 'core_internal_request', entityId: ticket.id, action: `REQUEST_CANCELLATION_${decision}`, before: { status: 'CANCELLATION_PENDING' }, after: { status: nextStatus, remarks: reason }, userId: approverUserId, companyId, description: `HR Tier 1 ${decision === 'APPROVE' ? 'menyetujui' : 'menolak'} pembatalan ${ticket.request_number}.` });
    await this.createNotification({ title: decision === 'APPROVE' ? 'Pembatalan request disetujui' : 'Pembatalan request ditolak', message: `${ticket.request_number} — ${ticket.title}${reason ? `. Catatan HR: ${reason}` : ''}`, action_url: `/requests?tab=request&requestId=${ticket.id}`, notification_type: 'REQUEST_CANCELLATION_DECISION', priority: decision === 'APPROVE' ? 'MEDIUM' : 'HIGH', recipient_user_id: ticket.requester_user_id, actor_user_id: approverUserId, company_id: companyId });
    return { id: ticket.id, status: nextStatus, decision };
  }

  // ---------------------------------------------------------------------------
  // 2. LEGACY OM ENDPOINT (DISABLED)
  // ---------------------------------------------------------------------------

/**
 * validateByOM implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_workflow_instance`; transaction scope is exactly the coded scope.
 */
  static async validateByOM(params: {
    requestId: string;
    decision:  'APPROVE' | 'RE_CHECK' | 'REJECT';
    remarks?:  string;
    omUserId:  string;
    companyId: string;
  }) {
    throw new ValidationError('Request otomatis dibuat tanpa persetujuan OM maupun PM/Direktur.');
  }

  /** Compatibility endpoint: request creation no longer needs executive approval. */
  static async approveByExecutive(params: {
    requestId: string; decision: 'APPROVE' | 'REJECT'; remarks?: string;
    execUserId: string; companyId: string;
  }) {
    throw new ValidationError('Request otomatis dibuat tanpa persetujuan OM maupun PM/Direktur.');
  }

  /** Activate existing pending requests in the active company using existing status fields. */
  static async activatePendingRequests(companyId: string) {
    const pendingStates = ['PENDING_OM', 'PENDING_EXEC', 'RE_CHECKING'];
    const now = new Date();
    return prisma.$transaction(async tx => {
      const workflows = await tx.core_workflow_instance.updateMany({
        where: { company_id: companyId, workflow_code: { in: ['INTERNAL_MEETING', 'INTERNAL_LEAVE', 'INTERNAL_OTHER', 'INTERNAL_FUND_REQUEST'] },
          current_state: { in: pendingStates } },
        data: { current_state: 'REGISTERED', status: 'COMPLETED', completed_at: now },
      });
      const tickets = await tx.request_ticket.updateMany({
        where: { company_id: companyId, request_type: { in: ['MEETING', 'LEAVE', 'OTHER', 'FUND_REQUEST'] },
          status: { in: pendingStates }, cancelled_at: null },
        data: { status: 'REGISTERED', completed_at: now },
      });
      return workflows.count + tickets.count;
    });
  }

  // ---------------------------------------------------------------------------
  // 4. PENCAIRAN DANA (DISBURSEMENT) - FINANCE
  // ---------------------------------------------------------------------------

/**
 * disburseRequest implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_workflow_instance`; transaction scope is exactly the coded scope.
 */
  static async disburseRequest(params: {
    requestId:         string;
    disburseAccountId?: string;
    disburseReference?: string;
    disburseUserId:    string;
    companyId:          string;
  }) {
    const { requestId, disburseAccountId, disburseReference, disburseUserId, companyId } = params;

    const result = await postRequestDisbursement(requestId, disburseAccountId ?? '', disburseReference ?? '', disburseUserId, companyId);
    await BudgetingService.autoReleaseOrRecognizeForFundRequest({
      companyId,
      userId: disburseUserId,
      requestId,
      action: 'RECOGNIZE',
      actualAmount: Number((result as any)?.disbursement?.amount ?? 0) || undefined,
    }).catch(() => null);
    return result;
  }

  // ---------------------------------------------------------------------------
  // 5. SUBMIT LPJ & NOTA BUKTI (SETTLEMENT) - PEMOHON
  // ---------------------------------------------------------------------------

/**
 * submitLPJ implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_workflow_instance`; transaction scope is exactly the coded scope.
 */
  static async submitLPJ(params: {
    requestId:         string;
    realizationAmount: number;
    discrepancyAmount?: number;
    discrepancyType?:  string;
    notes?:            string;
    invoices?:         LPJInvoiceItem[];
    requesterUserId:   string;
    companyId:          string;
  }) {
    const { requestId, realizationAmount, discrepancyAmount = 0, discrepancyType = 'NONE', notes = '', invoices = [], requesterUserId, companyId } = params;

    const instance = await prisma.core_workflow_instance.findFirst({ where: { id: requestId, company_id: companyId } });
    if (!instance) throw new NotFoundError('Request');

    if (instance.created_by_id !== requesterUserId) {
      throw new ForbiddenError('LPJ hanya dapat dikirim oleh pembuat request.');
    }

    if (instance.current_state !== 'REGISTERED' && instance.current_state !== 'DISBURSED' && instance.current_state !== 'LPJ_REVISION') {
      throw new ValidationError(`Request belum siap untuk pelaporan LPJ (Status saat ini: ${instance.current_state}).`);
    }

    const lpjData = {
      submitted_at:        new Date().toISOString(),
      submitted_by_id:     requesterUserId,
      realization_amount:  Number(realizationAmount),
      discrepancy_amount:  Number(discrepancyAmount),
      discrepancy_type:    discrepancyType,
      notes,
      invoices,
    };

    await prisma.core_workflow_instance.update({
      where: { id: requestId },
      data:  { current_state: 'PENDING_LPJ_VERIFICATION' },
    });

    await AuditService.logDeltaEvent({
      entity:      'core_internal_request',
      entityId:    requestId,
      action:      'SUBMIT_LPJ',
      before:      { status: instance.current_state },
      after:       { status: 'PENDING_LPJ_VERIFICATION', lpj: lpjData },
      userId:      requesterUserId,
      companyId,
      description: `Pemohon mengunggah pertanggungjawaban LPJ realisasi Rp ${Number(realizationAmount).toLocaleString('id-ID')}`,
    });

    // Notifikasi ke OM untuk verifikasi nota
    await this.createNotification({
      title:              `Verifikasi LPJ Diperlukan`,
      message:            `Pemohon telah menyetor bukti nota LPJ untuk tiket #${requestId.slice(0, 8)}. Mohon verifikasi kesesuaian nota.`,
      action_url:         `/dashboard?tab=requests&id=${requestId}`,
      notification_type:  'LPJ_VERIFICATION',
      priority:           'HIGH',
      recipient_role_id:  'OPERATIONS_MANAGER',
      company_id:         companyId,
    });

    return {
      id:     requestId,
      status: 'PENDING_LPJ_VERIFICATION',
      lpj:    lpjData,
    };
  }

  // ---------------------------------------------------------------------------
  // 6. VERIFIKASI LPJ OLEH OM (TUTUP TIKET / CLOSED)
  // ---------------------------------------------------------------------------

/**
 * verifyLPJByOM implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_workflow_instance`; transaction scope is exactly the coded scope.
 */
  static async verifyLPJByOM(params: {
    requestId: string;
    decision:  'APPROVE' | 'REVISE';
    remarks?:  string;
    omUserId:  string;
    companyId: string;
  }) {
    const { requestId, decision, remarks = '', omUserId, companyId } = params;

    const instance = await prisma.core_workflow_instance.findFirst({ where: { id: requestId, company_id: companyId } });
    if (!instance) throw new NotFoundError('Request');

    if (instance.current_state !== 'PENDING_LPJ_VERIFICATION') {
      throw new ValidationError(`LPJ belum diajukan atau tidak dalam status verifikasi OM (Status: ${instance.current_state}).`);
    }

    const nextState = decision === 'APPROVE' ? 'COMPLETED' : 'LPJ_REVISION';

    await prisma.$transaction(async (tx) => {
      await tx.core_workflow_instance.update({
        where: { id: requestId },
        data: {
          current_state: nextState,
          status:        decision === 'APPROVE' ? 'COMPLETED' : 'IN_PROGRESS',
          completed_at:  decision === 'APPROVE' ? new Date() : null,
        },
      });

      await tx.core_workflow_approval.create({
        data: {
          id:                   crypto.randomUUID(),
          tenant_id:            instance.tenant_id,
          company_id:           companyId,
          created_by_id:        omUserId,
          workflow_instance_id: requestId,
          approver_user_id:     omUserId,
          approval_level:       'OM_LPJ_VERIFICATION',
          decision:             decision === 'APPROVE' ? 'APPROVED' : 'REVISION_REQUESTED',
          remarks,
          decided_at:           new Date(),
        },
      });
    });

    await AuditService.logDeltaEvent({
      entity:      'core_internal_request',
      entityId:    requestId,
      action:      `OM_LPJ_${decision}`,
      before:      { status: 'PENDING_LPJ_VERIFICATION' },
      after:       { status: nextState, om_lpj_remarks: remarks, om_user_id: omUserId },
      userId:      omUserId,
      companyId,
      description: `OM ${decision === 'APPROVE' ? 'memverifikasi nota LPJ cocok (TIKET RESMI CLOSED)' : 'meminta revisi nota LPJ'}: ${remarks}`,
    });

    // Notifikasi hasil
    await this.createNotification({
      title:              decision === 'APPROVE' ? `✅ LPJ Terverifikasi & Tiket Selesai (Closed)` : `Nota LPJ Membutuhkan Revisi`,
      message:            decision === 'APPROVE'
        ? `OM telah memvalidasi seluruh nota belanja fisik. Tiket telah resmi diselesaikan (CLOSED).`
        : `OM meminta revisi dokumen LPJ: ${remarks}`,
      action_url:         `/dashboard?tab=requests&id=${requestId}`,
      notification_type:  'LPJ_RESULT',
      priority:           decision === 'APPROVE' ? 'LOW' : 'HIGH',
      company_id:         companyId,
    });

    if (decision === 'APPROVE') {
      await BudgetingService.autoReleaseOrRecognizeForFundRequest({
        companyId,
        userId: omUserId,
        requestId,
        action: 'RECOGNIZE',
      }).catch(() => null);
    }

    return {
      id:           requestId,
      status:       nextState,
      decision,
      remarks,
      verified_by:  omUserId,
      verified_at:  new Date(),
    };
  }

  // ---------------------------------------------------------------------------
// ASSIGN / REASSIGN REQUEST
// ---------------------------------------------------------------------------

static async assignRequest(params: {
  requestId: string;
  assigneeUserId: string;
  assignedByUserId: string;
  companyId: string;
}) {
  const {
    requestId,
    assigneeUserId,
    assignedByUserId,
    companyId,
  } = params;

  /**
   * Request harus berada dalam company yang sama.
   */
  const instance =
    await prisma.core_workflow_instance.findFirst({
      where: {
        id: requestId,
        company_id: companyId,
      },

      select: {
        id: true,
        tenant_id: true,
        company_id: true,
        current_state: true,
      },
    });

  if (!instance) {
    throw new NotFoundError('Request');
  }

  /**
   * Pastikan target assignee merupakan user aktif
   * dalam company yang sama.
   */
  const [assignee, membership] =
    await Promise.all([
      prisma.iam_user.findFirst({
        where: {
          id: assigneeUserId,
          is_active: true,
        },

        select: {
          id: true,
          full_name: true,
          email: true,
        },
      }),

      prisma.iam_user_role.findFirst({
        where: {
          user_id: assigneeUserId,
          company_id: companyId,
        },

        select: {
          id: true,
        },
      }),
    ]);

  if (!assignee || !membership) {
    throw new ValidationError(
      'User assignee tidak ditemukan atau bukan anggota company aktif.',
    );
  }

  /**
   * Base CREATE_REQUEST.
   */
  const createEvent =
    await prisma.core_audit_event.findFirst({
      where: {
        entity_name: 'core_internal_request',
        entity_id: requestId,
        event_type: 'CREATE_REQUEST',
        company_id: companyId,
      },

      orderBy: [
        {
          occurred_at: 'asc',
        },
        {
          id: 'asc',
        },
      ],

      select: {
        after_data: true,
      },
    });

  /**
   * Cari assignment terakhir.
   */
  const latestAssignment =
    await prisma.core_audit_event.findFirst({
      where: {
        entity_name: 'core_internal_request',
        entity_id: requestId,
        company_id: companyId,

        event_type: {
          in: [
            'ASSIGN_REQUEST',
            'REASSIGN_REQUEST',
          ],
        },
      },

      orderBy: [
        {
          occurred_at: 'desc',
        },
        {
          id: 'desc',
        },
      ],

      select: {
        after_data: true,
      },
    });

  const createPayload =
    (createEvent?.after_data as Record<
      string,
      any
    > | null) ?? {};

  const latestPayload =
    (latestAssignment?.after_data as Record<
      string,
      any
    > | null) ?? {};

  /**
   * Assignment terakhir menang.
   * Kalau belum pernah reassign, gunakan assignment
   * dari CREATE_REQUEST.
   */
  const currentAssigneeUserId =
    latestPayload.assignee_user_id ??
    createPayload.assignee_user_id ??
    null;

  /**
   * Kalau sama dengan assignee sekarang,
   * tidak perlu membuat audit event baru.
   */
  if (
    currentAssigneeUserId ===
    assigneeUserId
  ) {
    return {
      id: requestId,

      assignee_user_id:
        assigneeUserId,

      assignee_user: {
        id: assignee.id,
        name: assignee.full_name,
        email: assignee.email,
      },

      reassigned: false,
    };
  }

  const action =
    currentAssigneeUserId
      ? 'REASSIGN_REQUEST'
      : 'ASSIGN_REQUEST';

  const assignedAt =
    new Date().toISOString();

  /**
   * Assignment disimpan sebagai audit delta.
   *
   * CREATE_REQUEST tidak dimutasi supaya history
   * request tetap immutable.
   */
  await AuditService.logDeltaEvent({
    entity:
      'core_internal_request',

    entityId:
      requestId,

    action,

    before: {
      assignee_user_id:
        currentAssigneeUserId,
    },

    after: {
      assignee_user_id:
        assigneeUserId,

      assigned_by_id:
        assignedByUserId,

      assigned_at:
        assignedAt,
    },

    userId:
      assignedByUserId,

    companyId,

    description:
      currentAssigneeUserId
        ? `Request dialihkan kepada ${assignee.full_name}.`
        : `Request ditugaskan kepada ${assignee.full_name}.`,
  });

  await prisma.request_ticket.updateMany({
    where: { id: requestId, company_id: companyId },
    data: { assignee_user_id: assigneeUserId },
  });

  /**
   * Notify assignee baru.
   */
  await this.createNotification({
    title:
      currentAssigneeUserId
        ? 'Request Dialihkan kepada Anda'
        : 'Request Ditugaskan kepada Anda',

    message:
      `Anda ditugaskan menangani request #${requestId.slice(0, 8)}.`,

    action_url:
      `/dashboard?tab=requests&id=${requestId}`,

    notification_type:
      currentAssigneeUserId
        ? 'REQUEST_REASSIGNED'
        : 'REQUEST_ASSIGNED',

    priority:
      'MEDIUM',

    recipient_user_id:
      assigneeUserId,

    company_id:
      companyId,
  });

  return {
    id:
      requestId,

    assignee_user_id:
      assigneeUserId,

    assignee_user: {
      id:
        assignee.id,

      name:
        assignee.full_name,

      email:
        assignee.email,
    },

    previous_assignee_user_id:
      currentAssigneeUserId,

    reassigned:
      Boolean(
        currentAssigneeUserId,
      ),

    assigned_by_id:
      assignedByUserId,

    assigned_at:
      assignedAt,
  };
}

  // ---------------------------------------------------------------------------
  // 7. GET REQUESTS LIST & FEED
  // ---------------------------------------------------------------------------

/**
 * getRequests implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_audit_event`, `core_workflow_instance`, `core_workflow_approval`; transaction scope is exactly the coded scope.
 */
static async getRequests(params: {
  type?: string;
  status?: string;
  page?: number;
  pageSize?: number;

  companyId?: string | null;

  /**
   * User yang sedang login.
   * Dibutuhkan untuk personal Staff feed.
   */
  requesterUserId?: string | null;

  /**
   * Active role dari authentication context.
   */
  activeRole?: RoleCode | string | null;
  dataScope?: 'OWN' | 'TEAM' | 'ALL' | string | null;
  scopeDepartmentId?: string | null;
  canReviewHrRequests?: boolean;
}) {
  const {
    type,
    status,
    companyId,
    requesterUserId,
    activeRole,
    dataScope,
    scopeDepartmentId,
    canReviewHrRequests = false,
  } = params;

  const page = Math.max(
    1,
    Math.trunc(
      Number(params.page) || 1,
    ),
  );

  const pageSize = Math.min(
    100,
    Math.max(
      1,
      Math.trunc(
        Number(params.pageSize) || 20,
      ),
    ),
  );

  /**
   * Support baik enum RoleCode maupun raw role string.
   */
  const normalizedRole =
    String(activeRole ?? '')
      .trim()
      .toUpperCase();

  const isStaff =
    activeRole === RoleCode.STAFF ||
    normalizedRole === 'STAFF' ||
    normalizedRole === 'ROLE-STAFF';

  // Role-based visibility flags (Requirement §8)
  const EXEC_ROLE_CODES_SET = new Set([
    'SUPER_ADMIN', 'COMPANY_ADMIN', 'DIRECTOR',
    'ROLE-SUPER-ADMIN', 'ROLE-COMPANY-ADMIN', 'ROLE-DIRECTOR',
  ]);
  const isExecutiveRole = EXEC_ROLE_CODES_SET.has(normalizedRole);
  const isOMRole =
    normalizedRole === 'OPERATIONAL_MANAGER' ||
    normalizedRole === 'ROLE-OPERATIONAL-MANAGER' ||
    normalizedRole === 'OPERATIONS_MANAGER' ||
    normalizedRole === 'ROLE-OPERATIONS-MANAGER';
  const isPMRole =
    normalizedRole === 'PROJECT_MANAGER' ||
    normalizedRole === 'ROLE-PROJECT-MANAGER';
  const rawScope = String(dataScope || '').trim().toUpperCase();
  const assignmentScope = rawScope === 'ALL_MODULE' ? 'ALL' : rawScope;
  const isAssignmentScoped = ['OWN', 'TEAM', 'ALL'].includes(assignmentScope);
  const isAllScope = assignmentScope === 'ALL';
  const isTeamScope = assignmentScope === 'TEAM';
  const hasTeamDepartmentScope = isTeamScope && Boolean(scopeDepartmentId);
  const effectiveScopeDepartmentId = hasTeamDepartmentScope ? String(scopeDepartmentId) : '';
  const effectiveRequesterUserId = requesterUserId ? String(requesterUserId) : '';
  const hasRequesterUserId = Boolean(effectiveRequesterUserId);
  const hasCompanyId = Boolean(companyId);
  const effectiveCompanyId = companyId ? String(companyId) : '';

  /**
   * Non-executive harus memiliki identity untuk membaca feed.
   */
  if (!isExecutiveRole && !requesterUserId) {
    throw new ForbiddenError(
      'User identity tidak tersedia untuk memuat Request Card.',
    );
  }

  type RequestFeedRow = {
    id: string;

    entity_id:
      string | null;

    user_id:
      string | null;

    company_id:
      string | null;

    after_data:
      Record<string, unknown> | null;

    occurred_at:
      Date;

    current_state:
      string | null;

    assignee_user_id:
      string | null;

    assignee_full_name:
      string | null;

    assignee_email:
      string | null;

    assignee_username:
      string | null;

    approvals: Array<{
      approval_level: string;
      decision: string;
      remarks: string;
      decided_at:
        Date | string | null;
      approver_user_id:
        string | null;
    }>;

    total_count:
      bigint;
  };

  const companyClause =
    companyId
      ? Prisma.sql`
          AND ae.company_id =
            ${companyId}::text
        `
      : Prisma.empty;

  const requestTypeClause =
    type && type !== 'ALL'
      ? Prisma.sql`
          AND ae.after_data ->> 'request_type' = ${type}
        `
      : Prisma.empty;

  /**
   * Request feed:
   *
   * 1. Ambil CREATE_REQUEST sebagai base request.
   * 2. Cari assignment paling baru.
   * 3. Overlay assignee terbaru.
   * 4. Kalau Staff, filter hanya request assigned ke dirinya.
   * 5. Join user assignee agar frontend langsung punya nama.
   */
  const feedRows =
    await prisma.$queryRaw<
      RequestFeedRow[]
    >(Prisma.sql`

      WITH create_logs AS (
        SELECT
          ae.id,
          ae.entity_id,
          ae.user_id,
          ae.company_id,
          ae.after_data,
          ae.occurred_at

        FROM core_audit_event ae

        WHERE
          ae.entity_name =
            'core_internal_request'

          AND ae.event_type =
            'CREATE_REQUEST'

          AND NOT EXISTS (
            SELECT 1 FROM request_ticket removed
            WHERE removed.id = ae.entity_id AND removed.company_id = ae.company_id
              AND removed.cancelled_at IS NOT NULL
          )

          ${companyClause}

          ${requestTypeClause}
      ),

      request_state AS (
        SELECT
          cl.*,

          COALESCE(

            /**
             * Assignment terbaru menang.
             */
            NULLIF(
              (
                SELECT
                  assignment.after_data
                    ->> 'assignee_user_id'

                FROM core_audit_event assignment

                WHERE
                  assignment.entity_name =
                    'core_internal_request'

                  AND assignment.entity_id =
                    cl.entity_id

                  AND assignment.event_type IN (
                    'ASSIGN_REQUEST',
                    'REASSIGN_REQUEST'
                  )

                  AND (
                    cl.company_id IS NULL

                    OR assignment.company_id =
                      cl.company_id
                  )

                ORDER BY
                  assignment.occurred_at
                    DESC NULLS LAST,

                  assignment.id DESC

                LIMIT 1
              ),
              ''
            ),

            /**
             * Fallback ke initial assignee dari
             * CREATE_REQUEST.
             */
            NULLIF(
              cl.after_data
                ->> 'assignee_user_id',
              ''
            )

          ) AS assignee_user_id

        FROM create_logs cl
      ),

      filtered_logs AS (
        SELECT
          rs.*,

          count(*) OVER()
            AS total_count

        FROM request_state rs

        WHERE
          (
            -- Module assignment scope is authoritative when the REQUESTS
            -- module is in assignment mode; it does not require a global role.
            (
              ${isAssignmentScoped}::boolean = true
              AND (
                ${isAllScope}::boolean = true
                OR (
                  ${hasTeamDepartmentScope}::boolean = true
                  AND rs.after_data ->> 'department_id' = ${effectiveScopeDepartmentId}::text
                )
                OR (
                  ${hasRequesterUserId}::boolean = true
                  AND (
                    rs.user_id = ${effectiveRequesterUserId}::text
                    OR rs.assignee_user_id = ${effectiveRequesterUserId}::text
                  )
                )
                OR (
                  ${canReviewHrRequests}::boolean = true
                  AND (rs.after_data ->> 'request_type' = 'LEAVE' OR EXISTS (
                    SELECT 1 FROM request_ticket cancel_ticket
                    WHERE cancel_ticket.id = rs.entity_id
                      AND cancel_ticket.company_id = rs.company_id
                      AND cancel_ticket.status = 'CANCELLATION_PENDING'
                  ))
                )
              )
            )

            OR (
            NOT ${isAssignmentScoped}::boolean
            AND (
            -- HR Tier 1 can review company leave requests in either access mode.
            (
              ${canReviewHrRequests}::boolean = true
              AND (rs.after_data ->> 'request_type' = 'LEAVE' OR EXISTS (
                SELECT 1 FROM request_ticket cancel_ticket
                WHERE cancel_ticket.id = rs.entity_id
                  AND cancel_ticket.company_id = rs.company_id
                  AND cancel_ticket.status = 'CANCELLATION_PENDING'
              ))
            )

            -- Executive sees everything
            OR ${isExecutiveRole}::boolean = true

            -- OM: milik sendiri + di-assign ke sendiri; validasi awal OM dihapus
            OR (
              ${isOMRole}::boolean = true
              AND ${hasRequesterUserId}::boolean = true
              AND (
                rs.user_id = ${effectiveRequesterUserId}::text
                OR rs.assignee_user_id = ${effectiveRequesterUserId}::text
              )
            )

            -- PM: milik sendiri + di-assign ke sendiri + meeting yang dapat dihapus
            OR (
              ${isPMRole}::boolean = true
              AND (
                (
                  ${hasRequesterUserId}::boolean = true
                  AND (
                    rs.user_id = ${effectiveRequesterUserId}::text
                    OR rs.assignee_user_id = ${effectiveRequesterUserId}::text
                  )
                )
                OR rs.after_data ->> 'request_type' = 'MEETING'

              )
            )

            -- Supervisor / Staff / Finance / dll: hanya milik sendiri atau di-assign ke sendiri
            OR (
              NOT ${isExecutiveRole}::boolean
              AND NOT ${isOMRole}::boolean
              AND NOT ${isPMRole}::boolean
              AND ${hasRequesterUserId}::boolean = true
              AND (
                rs.user_id = ${effectiveRequesterUserId}::text
                OR rs.assignee_user_id = ${effectiveRequesterUserId}::text
              )
            )
            )
            )
          )

        ORDER BY
          rs.occurred_at DESC

        OFFSET ${
          (page - 1) * pageSize
        }

        LIMIT ${pageSize}
      )

      SELECT
        logs.*,

        CASE
          WHEN rt.status IN ('PENDING_HR', 'APPROVED', 'REJECTED') THEN rt.status
          WHEN wi.current_state IN ('PENDING_HR', 'APPROVED', 'REJECTED') THEN wi.current_state
          WHEN rt.status IS NOT NULL THEN rt.status
          ELSE wi.current_state
        END AS current_state,

        au.full_name
          AS assignee_full_name,

        au.email
          AS assignee_email,

        au.username
          AS assignee_username,

        COALESCE(
          (
            SELECT
              jsonb_agg(
                jsonb_build_object(
                  'approval_level',
                    wa.approval_level,

                  'decision',
                    wa.decision,

                  'remarks',
                    wa.remarks,

                  'decided_at',
                    wa.decided_at,

                  'approver_user_id',
                    wa.approver_user_id
                )

                ORDER BY
                  wa.decided_at ASC
              )

            FROM core_workflow_approval wa

            WHERE
              wa.workflow_instance_id =
                logs.entity_id

              AND (
                NOT ${hasCompanyId}::boolean

                OR wa.company_id =
                  ${effectiveCompanyId}::text
              )
          ),
          '[]'::jsonb
        ) AS approvals

      FROM filtered_logs logs

      LEFT JOIN core_workflow_instance wi
        ON wi.id =
          logs.entity_id

        AND (
          NOT ${hasCompanyId}::boolean

          OR wi.company_id =
            ${effectiveCompanyId}::text
        )

      LEFT JOIN request_ticket rt
        ON rt.id = logs.entity_id

        AND (
          NOT ${hasCompanyId}::boolean

          OR rt.company_id =
            ${effectiveCompanyId}::text
        )

      /**
       * Join via text supaya invalid historical
       * JSON tidak menyebabkan UUID cast error.
       */
      LEFT JOIN iam_user au
        ON au.id::text =
          logs.assignee_user_id

      ORDER BY
        logs.occurred_at DESC
    `);

  const total =
    Number(
      feedRows[0]?.total_count ?? 0,
    );

  const requesterIds = [...new Set(feedRows.map((log) => log.user_id).filter((id): id is string => Boolean(id)))];
  const requesterUsers = requesterIds.length ? await prisma.iam_user.findMany({
    where: { id: { in: requesterIds } },
    select: { id: true, full_name: true, email: true },
  }) : [];
  const requesterById = new Map(requesterUsers.map((requester) => [requester.id, requester]));

  const rows =
    feedRows.map((log) => {
      const payload =
        (log.after_data as any) || {};

      const entityId =
        log.entity_id ||
        log.id;

      const reqApprovals =
        log.approvals ?? [];

      return {
        id:
          entityId,

        request_number:
          payload.request_number ||
          `REQ-${entityId.slice(-6)}`,

        request_type:
          payload.request_type ||
          'OTHER',

        title:
          payload.title ||
          'Untitled Request',

        description:
          payload.description ||
          '',

        amount:
          payload.amount ??
          null,

        budget_category:
          payload.budget_category ??
          null,

        bank_target:
          payload.bank_target ??
          null,

        project_id:
          payload.project_id ??
          null,

        /**
         * Assignment terbaru.
         */
        assignee_user_id:
          log.assignee_user_id ??
          null,

        /**
         * Frontend bisa langsung render:
         *
         * Assigned to: Nama Staff
         */
        assignee_user:
          log.assignee_user_id
            ? {
                id:
                  log.assignee_user_id,

                name:
                  log.assignee_full_name ??
                  'Unknown User',

                email:
                  log.assignee_email,

                username:
                  log.assignee_username,
              }
            : null,

        start_at:
          payload.start_at,

        end_at:
          payload.end_at,

        attachment_url:
          payload.attachment_url ?? null,

        tagged_users:
          payload.tagged_users ||
          [],

        status: normalizeRequestStatus(
          log.current_state ||
          payload.status ||
          'REGISTERED'),

        created_by_id:
          payload.created_by_id ||
          log.user_id,

        requester_user: log.user_id ? {
          id: log.user_id,
          name: requesterById.get(log.user_id)?.full_name || requesterById.get(log.user_id)?.email || 'Karyawan',
          email: requesterById.get(log.user_id)?.email || null,
        } : null,

        company_id:
          payload.company_id ||
          log.company_id,

        created_at:
          log.occurred_at,

        approvals:
          reqApprovals.map(
            (approval) => ({
              level:
                approval.approval_level,

              decision:
                approval.decision,

              remarks:
                approval.remarks,

              decided_at:
                approval.decided_at,

              decided_by:
                approval.approver_user_id,
            }),
          ),
      };
    });

  /**
   * Existing filters.
   */
  let filtered =
    rows;

  if (
    type &&
    type !== 'ALL'
  ) {
    filtered =
      filtered.filter(
        (request) =>
          request.request_type === type,
      );
  }

  if (
    status &&
    status !== 'ALL'
  ) {
    filtered =
      filtered.filter(
        (request) =>
          request.status === normalizeRequestStatus(status),
      );
  }

  return {
    total,

    page,

    page_size:
      pageSize,

    total_pages:
      Math.ceil(
        total / pageSize,
      ),

    rows:
      filtered,
  };
}

  // ---------------------------------------------------------------------------
  // 8. GET TEAM MEMBERS (Company Isolated Search)
  // ---------------------------------------------------------------------------

/**
 * getTeamMembers implements a named method within this file's domain service boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `iam_user_role`, `iam_user`, `iam_role`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
  static async getTeamMembers(companyId?: string | null, search?: string) {
    let companyUserIds: string[] = [];

    if (companyId) {
      const userRoles = await prisma.iam_user_role.findMany({
        where: { company_id: companyId },
        select: { user_id: true, role_id: true },
      });
      const ids = userRoles.map(r => r.user_id).filter(Boolean) as string[];
      companyUserIds = ids;
    }

    const whereClause: any = { is_active: true };

    if (companyId) whereClause.id = { in: companyUserIds };

    if (search && search.trim()) {
      const q = search.trim();
      whereClause.AND = [
        {
          OR: [
            { full_name: { contains: q, mode: 'insensitive' } },
            { email:     { contains: q, mode: 'insensitive' } },
            { username:  { contains: q, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const users = await prisma.iam_user.findMany({
      where: whereClause,
      take: 30,
      select: {
        id:           true,
        full_name:    true,
        email:        true,
        username:     true,
      },
    }).catch(() => []);

    const userRoleMappings = await prisma.iam_user_role.findMany({
      where: {
        user_id: { in: users.map(u => u.id) },
        ...(companyId ? { company_id: companyId } : {}),
      },
    }).catch(() => []);
    const roleIds = [...new Set(userRoleMappings.map((mapping) => mapping.role_id).filter((id): id is string => Boolean(id)))];
    const roles = roleIds.length
      ? await prisma.iam_role.findMany({ where: { id: { in: roleIds } } }).catch(() => [])
      : [];
    const roleCodeById = new Map(roles.map((role) => [role.id, role.role_code]));

    return users.map((u) => {
      const roleCodes = userRoleMappings
        .filter((mapping) => mapping.user_id === u.id && mapping.role_id)
        .map((mapping) => roleCodeById.get(mapping.role_id!))
        .filter((code): code is RoleCode => code !== undefined);
      let roleLabel = 'Team Member';
      
      if (roleCodes.includes(RoleCode.SUPER_ADMIN)) {
        roleLabel = 'Superadmin';
      } else if (roleCodes.includes(RoleCode.COMPANY_ADMIN)) {
        roleLabel = 'Company Admin';
      } else if (roleCodes.includes(RoleCode.PROJECT_MANAGER)) {
        roleLabel = 'Project Manager';
      } else if (roleCodes.includes(RoleCode.DIRECTOR)) {
        roleLabel = 'Director';
      }

      return {
        id:         u.id,
        name:       u.full_name || u.username || u.email.split('@')[0],
        email:      u.email,
        role:       roleLabel,
        avatar_url: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(u.id || u.username || u.email)}`,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // HELPER: NOTIFICATION CREATOR (Safe UUID handling)
  // ---------------------------------------------------------------------------

/**
 * createNotification implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_notification`, `iam_role`, `core_notification_recipient`; transaction scope is exactly the coded scope.
 */
  private static async createNotification(params: {
    title:              string;
    message:            string;
    action_url:         string;
    notification_type:  string;
    priority:           string;
    recipient_role_id?: string;
    recipient_user_id?: string;
    actor_user_id?: string;
    company_id?:        string | null;
  }) {
    try {
      const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

      const notifId = crypto.randomUUID();
      const notif = await prisma.core_notification.create({
        data: {
          id:                 notifId,
          title:              params.title,
          message:            params.message,
          action_url:         params.action_url,
          notification_type:  params.notification_type,
          priority:           params.priority,
          company_id:         params.company_id && UUID_REGEX.test(params.company_id) ? params.company_id : null,
          created_at:         new Date(),
        },
      });

      let validRoleId: string | null = null;
      if (params.recipient_role_id) {
        if (UUID_REGEX.test(params.recipient_role_id)) {
          validRoleId = params.recipient_role_id;
        } else {
          const roleRecord = await prisma.iam_role.findFirst({
            where: {
              OR: [
                { role_code: { equals: params.recipient_role_id as RoleCode } },
                { role_name: { equals: params.recipient_role_id, mode: 'insensitive' } },
              ],
            },
            select: { id: true },
          }).catch(() => null);

          if (roleRecord && UUID_REGEX.test(roleRecord.id)) {
            validRoleId = roleRecord.id;
          }
        }
      }

      let validUserId: string | null = null;
      if (params.recipient_user_id && UUID_REGEX.test(params.recipient_user_id)) {
        validUserId = params.recipient_user_id;
      }

      if (validRoleId || validUserId) {
        await prisma.core_notification_recipient.create({
          data: {
            id:                crypto.randomUUID(),
            notification_id:   notif.id,
            recipient_role_id: validRoleId,
            recipient_user_id: validUserId,
            company_id: params.company_id && UUID_REGEX.test(params.company_id) ? params.company_id : null,
            delivery_status:   'UNREAD',
          },
        });
      }

      // The real-time sidebar reads core_app_notification. Keep the workflow
      // notification ledger above and its user-facing projection in sync.
      if (validUserId) {
        const now = new Date();
        await prisma.core_app_notification.create({
          data: {
            id: crypto.randomUUID(),
            company_id: params.company_id && UUID_REGEX.test(params.company_id) ? params.company_id : null,
            recipient_id: validUserId,
            actor_id: params.actor_user_id && UUID_REGEX.test(params.actor_user_id) ? params.actor_user_id : null,
            category: params.notification_type,
            title: params.title,
            description: params.message,
            target_url: params.action_url,
            is_read: false,
            created_at: now,
            updated_at: now,
          },
        });
      }
    } catch (err) {
      console.warn('[RequestService] Notification creation non-blocking warning:', err);
    }
  }
}
