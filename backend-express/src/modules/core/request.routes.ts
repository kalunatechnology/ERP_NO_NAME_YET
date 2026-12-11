/**
 * File: backend-express/src/modules/core/request.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the core domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import { NextFunction, Request, Response, Router } from 'express';

import { RequestService } from './request.service';
import { ReadThroughCache } from '../../utils/read-through-cache';
import { ForbiddenError, ValidationError, NotFoundError } from '../../utils/errors';
import { RoleCode } from '../../types/roles';
import { requireActiveRole, requireModuleTier } from '../../middlewares/rbac.middleware';
import { sendSuccess, sendError } from '../../utils/response';
import prisma from '../../config/database';
import { MeetingRequestService } from './meeting-request.service';
import { isUsableModuleAssignment } from '../../utils/module-assignments';
import { HrService } from '../hr/hr.service';
import { getMyLeaveSummary } from '../hr/hr-leave.service';
import { isExecutiveUser, requireExecutive, requireHrTierOrExecutive } from '../hr/hr-approval.util';

export const requestRouter = Router();

requestRouter.get('/disbursement-accounts', requireActiveRole(RoleCode.FINANCE), async (req, res, next) => {
  try {
    const accounts = await prisma.fin_bank_account.findMany({
      where: { company_id: activeCompanyId(req), status: 'ACTIVE', ledger_account_id: { not: null } },
      select: { id: true, account_name: true, bank_name: true, account_number: true }
    });
    sendSuccess(res, accounts);
  } catch (error) { next(error); }
});

/**
 * Cache feed request.
 */
const requestFeedCache =
  new ReadThroughCache<Record<string, unknown>>(250);

const REQUEST_FEED_CACHE_OPTIONS = {
  ttlMs: 15_000,
  staleMs: 45_000,
  timeoutMs: 1_500,
};

/**
 * Revision digunakan sebagai cache-buster.
 *
 * Setiap request berubah:
 * - create
 * - assign
 * - reassign
 * - approval
 * - LPJ
 *
 * revision dinaikkan sehingga cache lama tidak digunakan lagi.
 */
let requestFeedCacheRevision = 0;

function invalidateRequestFeedCache() {
  requestFeedCacheRevision += 1;
}

requestRouter.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        invalidateRequestFeedCache();
        requestFeedCache.clear();
      }
    });
  }
  next();
});

// Existing pending requests become active automatically in their own company.
requestRouter.use(async (req, _res, next) => {
  try {
    if (await RequestService.activatePendingRequests(activeCompanyId(req))) {
      invalidateRequestFeedCache(); requestFeedCache.clear();
    }
    next();
  } catch (error) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      console.warn('[requests] non-blocking activatePendingRequests error:', error);
      next();
      return;
    }
    next(error);
  }
});

function activeCompanyId(req: Request): string {
  if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses request.');
  return req.companyId;
}

function activeUserId(req: Request): string {
  if (!req.user?.id) throw new ForbiddenError('User terautentikasi diperlukan.');
  return req.user.id;
}

function getActiveHrAssignment(req: Request) {
  const matches = (req.user?.module_assignments ?? []).filter((assignment: any) =>
    ['REQUESTS', 'HR', 'HRMS'].some((code) => isUsableModuleAssignment(assignment, code)),
  );
  if (!matches.length) return undefined;
  return [...matches].sort((a: any, b: any) => Number(a.tier_level ?? 3) - Number(b.tier_level ?? 3))[0];
}

function resolveHrFallbackRole(req: Request): string {
  const assignment = getActiveHrAssignment(req);
  if (assignment?.legacy_role_code) return String(assignment.legacy_role_code);
  const tier = Number(assignment?.tier_level ?? 3);
  if (tier === 0) return RoleCode.DIRECTOR;
  if (tier === 1) return RoleCode.PROJECT_MANAGER;
  if (tier === 2) return RoleCode.SUPERVISOR;
  return RoleCode.STAFF;
}

function activeRoleCode(req: Request): string {
  if (!req.user?.active_role_code && req.moduleAccess?.accessMode === 'ASSIGNMENT'
    && ['REQUESTS', 'HR', 'HRMS'].includes(req.moduleAccess.moduleCode)) {
    return resolveHrFallbackRole(req);
  }
  if (!req.user?.active_role_code) throw new ForbiddenError('Role aktif diperlukan.');
  return String(req.user.active_role_code);
}

// Dedicated Meeting Request module. These routes are intentionally declared
// before the generic /:id handlers below.
requestRouter.get('/meetings', async (req, res, next) => {
  try {
    const data = await MeetingRequestService.list(activeCompanyId(req), activeUserId(req), activeRoleCode(req), {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      crm_opportunity_id: typeof req.query.crm_opportunity_id === 'string' ? req.query.crm_opportunity_id : undefined,
    });
    sendSuccess(res, data);
  } catch (error) { next(error); }
});

requestRouter.get('/meeting-minutes/references', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const meetings = await MeetingRequestService.list(companyId, activeUserId(req), activeRoleCode(req), {});
    const meetingIds = meetings.map((meeting) => meeting.id);
    if (!meetingIds.length) return sendSuccess(res, []);
    const minutes = await prisma.request_meeting_minutes.findMany({
      where: { company_id: companyId, meeting_id: { in: meetingIds } },
      orderBy: [{ occurrence_date: 'desc' }, { updated_at: 'desc' }],
      select: { id: true, meeting_id: true, occurrence_date: true, summary: true, status: true },
    });
    const meetingById = new Map(meetings.map((meeting) => [meeting.id, meeting]));
    return sendSuccess(res, minutes.map((minute) => ({
      ...minute,
      meeting_title: meetingById.get(minute.meeting_id)?.request?.title ?? 'Meeting',
    })));
  } catch (error) { next(error); }
});

requestRouter.post('/meetings', async (req, res, next) => {
  try {
    const result = await RequestService.createRequest({ ...req.body, request_type: 'MEETING' }, activeUserId(req), activeCompanyId(req), req.user?.tenant_id);
    sendSuccess(res, result, 201);
  } catch (error) { next(error); }
});

function canManageMeetingByRole(req: Request): boolean {
  const roles = req.user?.roles ?? [];
  if (roles.includes(RoleCode.SUPER_ADMIN)) return true;
  return ((req.user as any)?.module_assignments ?? []).some(
    (a: any) =>
      ['HR', 'HRMS', 'REQUESTS'].includes(String(a.module_code || '').toUpperCase())
      && String(a.status || '').toUpperCase() === 'ACTIVE'
      && Number(a.tier_level ?? 3) <= 2,
  );
}

requestRouter.patch('/meetings/:meetingId', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const userId = activeUserId(req);
    const meeting = await prisma.request_meeting.findFirst({
      where: { id: req.params.meetingId, company_id: companyId, status: { not: 'CANCELLED' } },
    });
    if (!meeting) throw new NotFoundError('Meeting');

    if (!canManageMeetingByRole(req)) {
      throw new ForbiddenError('Hanya HR Tier 1 atau Tier 2 yang dapat mengedit meeting ini.');
    }

    const body = req.body ?? {};
    await prisma.$transaction(async (tx) => {
      if (meeting.request_id && (body.title !== undefined || body.description !== undefined)) {
        await tx.request_ticket.update({
          where: { id: meeting.request_id },
          data: {
            ...(typeof body.title === 'string' && body.title.trim() ? { title: body.title.trim() } : {}),
            ...(body.description !== undefined ? { description: String(body.description || '') } : {}),
          },
        });
      }
      const locationVal = typeof body.location === 'string' ? body.location.trim() : undefined;
      const isUrl = locationVal ? /^https?:\/\/\S+$/i.test(locationVal) : false;
      await tx.request_meeting.update({
        where: { id: meeting.id },
        data: {
          ...(body.start_at ? { start_at: new Date(body.start_at) } : {}),
          ...(body.end_at ? { end_at: new Date(body.end_at) } : {}),
          ...(body.recurrence_end_at ? { recurrence_end_at: new Date(body.recurrence_end_at) } : {}),
          ...(Array.isArray(body.recurring_days) ? { recurring_days: body.recurring_days.map(Number) } : {}),
          ...(locationVal !== undefined
            ? { location: isUrl ? null : locationVal || null, meeting_url: isUrl ? locationVal : (body.meeting_url ?? null) }
            : {}),
          ...(body.agenda_summary !== undefined ? { agenda_summary: String(body.agenda_summary || '') } : {}),
          ...(body.notetaker_user_id !== undefined ? { notetaker_user_id: body.notetaker_user_id || null } : {}),
        },
      });
    });

    invalidateRequestFeedCache();
    sendSuccess(
      res,
      await MeetingRequestService.getById(meeting.id, companyId, userId, activeRoleCode(req)),
    );
  } catch (error) { next(error); }
});

requestRouter.delete('/meetings/:meetingId', async (req, res, next) => {
  try {
    const allowed = canManageMeetingByRole(req);
    await MeetingRequestService.deleteMeeting(req.params.meetingId, activeCompanyId(req), activeUserId(req), activeRoleCode(req), allowed);
    res.status(204).send();
  } catch (error) { next(error); }
});

// The dashboard request card uses the ticket ID rather than the meeting ID.
requestRouter.delete('/:id', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const meeting = await prisma.request_meeting.findFirst({ where: { request_id: req.params.id, company_id: companyId, status: { not: 'CANCELLED' } } });
    if (!meeting) throw new NotFoundError('Meeting Request');
    const allowed = canManageMeetingByRole(req);
    await MeetingRequestService.deleteMeeting(meeting.id, companyId, activeUserId(req), activeRoleCode(req), allowed);
    res.status(204).send();
  } catch (error) { next(error); }
});

requestRouter.get('/meetings/:meetingId', async (req, res, next) => {
  try {
    const occurrenceDate = typeof req.query.date === 'string' ? req.query.date : undefined;
    sendSuccess(res, await MeetingRequestService.getById(req.params.meetingId, activeCompanyId(req), activeUserId(req), activeRoleCode(req), occurrenceDate));
  } catch (error) { next(error); }
});

requestRouter.put('/meetings/:meetingId/minutes', async (req, res, next) => {
  try {
    sendSuccess(res, await MeetingRequestService.saveMinutes(req.params.meetingId, req.body ?? {}, activeCompanyId(req), activeUserId(req), activeRoleCode(req)));
  } catch (error) { next(error); }
});

requestRouter.post('/meetings/:meetingId/minutes/publish', async (req, res, next) => {
  try {
    sendSuccess(res, await MeetingRequestService.publishMinutes(req.params.meetingId, activeCompanyId(req), activeUserId(req), activeRoleCode(req), req.body?.occurrence_date, req.body?.mentioned_user_ids));
  } catch (error) { next(error); }
});

requestRouter.post('/meetings/:meetingId/submit', async (req, res, next) => {
  try {
    const meeting = await MeetingRequestService.submitDraftMeeting(
      req.params.meetingId,
      activeCompanyId(req),
      activeUserId(req),
      activeRoleCode(req),
    );
    invalidateRequestFeedCache();
    sendSuccess(res, meeting, 200);
  } catch (error) { next(error); }
});

// =============================================================================
// MARKA+ INTERNAL REQUESTS & TICKETING ENDPOINTS
// =============================================================================

// List request cards with filters
/**
 * GET route handler: `/` and `/requests`.
 */
requestRouter.get(
  ['/', '/requests'],
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const companyId = req.companyId;

      const userId =
        req.user?.id;

      const requestAssignment = getActiveHrAssignment(req);
      const assignmentMode = req.moduleAccess?.accessMode === 'ASSIGNMENT';
      const activeRole = req.user?.active_role_code ?? (assignmentMode ? resolveHrFallbackRole(req) : null);
      const canReviewHrRequests = (req.user?.module_assignments ?? []).some((assignment: any) =>
        ['HR', 'HRMS', 'REQUESTS'].includes(String(assignment.module_code || '').toUpperCase())
        && String(assignment.status || '').toUpperCase() === 'ACTIVE'
        && Number(assignment.tier_level ?? 3) <= 1,
      );

      if (!companyId) {
        throw new ForbiddenError(
          'Company aktif diperlukan untuk memuat request.',
        );
      }

      if (!userId) {
        throw new ForbiddenError(
          'User aktif tidak tersedia untuk memuat request.',
        );
      }

      if (!activeRole && !assignmentMode) {
        throw new ForbiddenError(
          'Role aktif tidak tersedia untuk memuat request.',
        );
      }

      const type =
        typeof req.query.type === 'string'
          ? req.query.type
          : undefined;

      const status =
        typeof req.query.status === 'string'
          ? req.query.status
          : undefined;

      const page = Math.max(
        1,
        Math.trunc(
          Number(req.query.page) || 1,
        ),
      );

      const pageSize = Math.min(
        100,
        Math.max(
          1,
          Math.trunc(
            Number(
              req.query.page_size ??
              req.query.pageSize,
            ) || 20,
          ),
        ),
      );

      /**
       * PENTING:
       *
       * Cache harus user-aware dan role-aware.
       *
       * Staff A:
       * company|staff-a|STAFF
       *
       * Staff B:
       * company|staff-b|STAFF
       *
       * sehingga tidak mungkin memakai feed satu sama lain.
       */
      const cacheKey = [
        'request-feed',

        /**
         * invalidate version
         */
        requestFeedCacheRevision,

        /**
         * Tenant isolation.
         */
        req.user?.tenant_id ?? 'no-tenant',

        /**
         * Company isolation.
         */
        companyId,

        /**
         * User isolation.
         */
        userId,

        /**
         * Role isolation.
         */
        activeRole,
        requestAssignment?.profile_code ?? '',
        requestAssignment?.data_scope ?? '',
        canReviewHrRequests ? 'hr-tier-1' : '',
        requestAssignment?.department_id ?? req.user?.department_id ?? '',

        /**
         * Query projection.
         */
        type ?? 'ALL',
        status ?? 'ALL',
        page,
        pageSize,
      ].join('|');

      const cached =
        await requestFeedCache.get(
          cacheKey,

          async () => {
            return RequestService.getRequests({
              type,
              status,

              page,
              pageSize,

              companyId,

              /**
               * NEW
               *
               * Dipakai service untuk:
               *
               * Staff:
               * assignee_user_id = current user
               */
              requesterUserId:
                userId,

              /**
               * NEW
               */
              activeRole,
              dataScope: assignmentMode ? requestAssignment?.data_scope : undefined,
              canReviewHrRequests,
              scopeDepartmentId: assignmentMode
                ? requestAssignment?.department_id ?? req.user?.department_id ?? null
                : undefined,
            }) as unknown as Record<string, unknown>;
          },

          REQUEST_FEED_CACHE_OPTIONS,
        );

      /**
       * Response berbeda berdasarkan Authorization
       * dan company.
       */
      res.vary('Authorization');
      res.vary('X-Company-ID');

      res.setHeader(
        'Cache-Control',
        'private, max-age=15',
      );

      res.setHeader(
        'X-Request-Feed-Cache',
        cached.state,
      );

      return res.json({
        success: true,
        data: cached.value,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// Create new card request (Meeting, Leave, Fund Request, Other)
/**
 * POST route handler: `/` and `/requests`.
 */
requestRouter.post(
  ['/', '/requests'],
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      if (!req.companyId) {
        throw new ForbiddenError(
          'Company aktif diperlukan untuk membuat request.',
        );
      }

      if (!req.user?.id) {
        throw new ForbiddenError(
          'User aktif tidak tersedia.',
        );
      }

      const result =
        await RequestService.createRequest(
          req.body,
          req.user.id,
          req.companyId,
          req.user.tenant_id,
        );

      /**
       * CREATE_REQUEST mengubah feed.
       */
      invalidateRequestFeedCache();

      return res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// List team members for "Who's inside" selector with search
requestRouter.get('/team-members', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const search = req.query.search as string | undefined;
    const members = await RequestService.getTeamMembers(activeCompanyId(req), search);
    sendSuccess(res, members);
  } catch (err) { next(err); }
});

// Compatibility endpoint: initial OM approval has been disabled.
requestRouter.post('/:id/validate-om', requireActiveRole(RoleCode.OPERATIONAL_MANAGER), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const existing = await prisma.core_workflow_instance.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('Request');
    const { decision, remarks } = req.body;
    if (!decision || !['APPROVE', 'RE_CHECK', 'REJECT'].includes(decision)) {
      return sendError(res, 'decision wajib diisi (APPROVE, RE_CHECK, atau REJECT).', 400);
    }
    if (decision !== 'APPROVE' && !String(remarks || '').trim()) {
      return sendError(res, 'Catatan wajib diisi untuk pemeriksaan ulang atau penolakan.', 400);
    }
    const result = await RequestService.validateByOM({
      requestId: req.params.id,
      decision,
      remarks,
      omUserId: activeUserId(req),
      companyId,
    });
    invalidateRequestFeedCache();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Compatibility endpoint: initial Executive/PM approval has been disabled.
requestRouter.post('/:id/approve-exec', requireActiveRole(RoleCode.PROJECT_MANAGER, RoleCode.DIRECTOR), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const existing = await prisma.core_workflow_instance.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('Request');
    const { decision, remarks } = req.body;
    if (!decision || !['APPROVE', 'REJECT'].includes(decision)) {
      return sendError(res, 'decision wajib diisi (APPROVE atau REJECT).', 400);
    }
    const result = await RequestService.approveByExecutive({
      requestId: req.params.id,
      decision,
      remarks,
      execUserId: activeUserId(req),
      companyId,
    });
    invalidateRequestFeedCache();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Kebijakan & sisa kuota cuti milik user yang sedang login (dipakai form pengajuan cuti).
requestRouter.get('/leave-policy/my', async (req: Request, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, await getMyLeaveSummary(activeCompanyId(req), activeUserId(req)));
  } catch (err) { next(err); }
});

// Antrean lembur milik HR Tier 1: hanya Direktur/Executive yang dapat memutuskan.
requestRouter.get('/hr-lead/overtimes', requireExecutive, async (req: Request, res: Response, next: NextFunction) => {
  try {
    sendSuccess(res, await HrService.listHrLeadOvertimesForExecutive(activeCompanyId(req)));
  } catch (err) { next(err); }
});

requestRouter.post('/hr-lead/overtimes/:overtimeId/decision', requireExecutive, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const decision = String(req.body?.decision ?? '').toUpperCase();
    if (!['APPROVE', 'REJECT'].includes(decision)) return sendError(res, 'decision wajib diisi (APPROVE atau REJECT).', 400);
    const reason = String(req.body?.reason ?? '').trim();
    if (decision === 'REJECT' && !reason) return sendError(res, 'Alasan penolakan lembur wajib diisi.', 400);
    const result = decision === 'APPROVE'
      ? await HrService.approveOvertime(activeCompanyId(req), req.params.overtimeId, activeUserId(req), true)
      : await HrService.rejectOvertime(activeCompanyId(req), req.params.overtimeId, activeUserId(req), reason, true);
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

requestRouter.put('/:id/leave', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await RequestService.updateLeaveRequest({
      requestId: String(req.params.id),
      companyId: activeCompanyId(req),
      userId: activeUserId(req),
      title: req.body?.title,
      description: req.body?.description,
      start_at: req.body?.start_at,
      end_at: req.body?.end_at,
      leave_type_code: req.body?.leave_type_code,
      attachment_url: req.body?.attachment_url,
    });
    invalidateRequestFeedCache();
    requestFeedCache.clear();
    sendSuccess(res, updated);
  } catch (err) { next(err); }
});

requestRouter.post('/:id/hr-decision', requireHrTierOrExecutive(1), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const decision = String(req.body?.decision ?? '').toUpperCase();
    if (!['APPROVE', 'REJECT'].includes(decision)) {
      return sendError(res, 'decision wajib diisi (APPROVE atau REJECT).', 400);
    }
    const result = await RequestService.decideLeaveByHr({
      requestId: req.params.id,
      decision: decision as 'APPROVE' | 'REJECT',
      remarks: req.body?.remarks,
      approverUserId: activeUserId(req),
      companyId: activeCompanyId(req),
      approverIsExecutive: isExecutiveUser(req.user as any),
    });
    invalidateRequestFeedCache();
    requestFeedCache.clear();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

requestRouter.post('/:id/cancel-request', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await RequestService.cancelRequest({ requestId: req.params.id, requesterUserId: activeUserId(req), companyId: activeCompanyId(req), reason: req.body?.reason });
    invalidateRequestFeedCache();
    requestFeedCache.clear();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

requestRouter.post('/:id/cancel-decision', requireModuleTier('HR', 1), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const decision = String(req.body?.decision ?? '').toUpperCase();
    if (!['APPROVE', 'REJECT'].includes(decision)) return sendError(res, 'decision wajib diisi (APPROVE atau REJECT).', 400);
    const result = await RequestService.decideRequestCancellation({ requestId: req.params.id, decision: decision as 'APPROVE' | 'REJECT', remarks: req.body?.remarks, approverUserId: activeUserId(req), companyId: activeCompanyId(req) });
    invalidateRequestFeedCache();
    requestFeedCache.clear();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Level 3: Finance Disbursement
requestRouter.post('/:id/disburse', requireActiveRole(RoleCode.FINANCE), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const existing = await prisma.core_workflow_instance.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('Request');
    const { disburse_account_id, disburse_reference } = req.body;
    const result = await RequestService.disburseRequest({
      requestId: req.params.id,
      disburseAccountId: disburse_account_id,
      disburseReference: disburse_reference,
      disburseUserId: activeUserId(req),
      companyId,
    });
    invalidateRequestFeedCache();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Level 4: Requester Submit LPJ / Nota Belanja
requestRouter.post('/:id/submit-lpj', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const existing = await prisma.core_workflow_instance.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('Request');
    const { realization_amount, discrepancy_amount, discrepancy_type, notes, invoices } = req.body;
    if (!realization_amount || Number(realization_amount) <= 0) {
      return sendError(res, 'realization_amount (total belanja riil) wajib diisi lebih dari 0.', 400);
    }
    const result = await RequestService.submitLPJ({
      requestId: req.params.id,
      realizationAmount: Number(realization_amount),
      discrepancyAmount: discrepancy_amount ? Number(discrepancy_amount) : 0,
      discrepancyType: discrepancy_type ?? 'NONE',
      notes,
      invoices,
      requesterUserId: activeUserId(req),
      companyId,
    });
    invalidateRequestFeedCache();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Level 5: OM Final Verification of LPJ (Closes Ticket)
requestRouter.post('/:id/verify-lpj-om', requireActiveRole(RoleCode.OPERATIONAL_MANAGER), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { decision, remarks } = req.body;
    if (!decision || !['APPROVE', 'REVISE'].includes(decision)) {
      return sendError(res, 'decision wajib diisi (APPROVE atau REVISE).', 400);
    }
    const result = await RequestService.verifyLPJByOM({
      requestId: req.params.id,
      decision,
      remarks,
      omUserId: activeUserId(req),
      companyId: activeCompanyId(req),
    });
    invalidateRequestFeedCache();
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Assign / Reassign Request to a Staff
/**
 * PATCH /requests/:requestId/assignee
 *
 * Assign pertama dan reassign menggunakan endpoint yang sama.
 *
 * Backend service menentukan:
 *
 * belum ada assignee
 *   -> ASSIGN_REQUEST
 *
 * sudah ada assignee
 *   -> REASSIGN_REQUEST
 */
requestRouter.patch(
  [
    '/:requestId/assignee',
    '/:id/assignee',
    '/requests/:requestId/assignee',
    '/requests/:id/assignee',
  ],
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const companyId =
        req.companyId;

      const assignedByUserId =
        req.user?.id;

      const activeRole =
        req.user?.active_role_code;

      const requestId =
        String(
          req.params.requestId ?? req.params.id ?? '',
        ).trim();

      const assigneeUserId =
        typeof req.body?.assignee_user_id ===
          'string'
          ? req.body.assignee_user_id.trim()
          : '';

      if (!companyId) {
        throw new ForbiddenError(
          'Company aktif diperlukan untuk assign request.',
        );
      }

      if (!assignedByUserId) {
        throw new ForbiddenError(
          'User aktif tidak tersedia untuk assign request.',
        );
      }

      if (!activeRole) {
        throw new ForbiddenError(
          'Role aktif tidak tersedia untuk assign request.',
        );
      }

      if (!requestId) {
        throw new ValidationError(
          'Request ID wajib diisi.',
        );
      }

      if (!assigneeUserId) {
        throw new ValidationError(
          'assignee_user_id wajib diisi.',
        );
      }

      /**
       * Staff tidak boleh assign/reassign request.
       *
       * Assignment merupakan fungsi koordinasi /
       * managerial.
       */
      const allowedRoles =
        new Set<string>([
          RoleCode.PROJECT_MANAGER,
          RoleCode.OPERATIONAL_MANAGER,
          RoleCode.DIRECTOR,
          RoleCode.SUPERVISOR,
          RoleCode.SUPER_ADMIN,
          RoleCode.COMPANY_ADMIN,
        ]);

      if (
        !allowedRoles.has(activeRole)
      ) {
        throw new ForbiddenError(
          'Role aktif tidak memiliki akses untuk assign atau reassign request.',
        );
      }

      const result =
        await RequestService.assignRequest({
          requestId,
          assigneeUserId,
          assignedByUserId,
          companyId,
        });

      /**
       * Assignment mengubah hasil GET /requests.
       *
       * Increment revision agar:
       *
       * Staff lama
       * Staff baru
       * PM
       * OM
       *
       * semuanya tidak menerima snapshot lama.
       */
      invalidateRequestFeedCache();

      return res.json({
        success: true,
        message:
          result.reassigned
            ? 'Request berhasil di-reassign.'
            : 'Request berhasil di-assign.',
        data:
          result,
      });
    } catch (error) {
      return next(error);
    }
  },
);
