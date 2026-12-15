/**
 * File: backend-express/src/modules/crm/crm.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the crm domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { CRMService } from './crm.service';
import { createCrudRouter } from '../../utils/crud-factory';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { requireActiveRole, requireAdminForWrite, requireModulePermission, requireModuleTier } from '../../middlewares/rbac.middleware';
import { enforceSoD } from '../../middleware/sod.middleware';
import { isCompanyAdmin, isSuperAdmin, RoleCode } from '../../types/roles';
import { hasModuleAssignmentCapability, isUsableModuleAssignment } from '../../utils/module-assignments';
import { queueWebhookEvent } from './crm-outbound-webhook.service';
import { CRM_OPEN_STAGES, moveOpportunityStage, normalizeCrmStage } from './crm-pipeline.service';
import { weeklyPeriodCalendar } from '../../utils/weekly-period-calendar';

export const crmRouter = Router();

crmRouter.get('/periods', (req, res, next) => {
  try { res.json(weeklyPeriodCalendar(req.query.month, req.query.today)); }
  catch (error) { next(error); }
});

const activeCRMRole = (req: Request) => String(req.user?.active_role_code ?? '').trim().toUpperCase().replace(/^ROLE-/, '');
const isCrmTier1 = (req: Request) =>
  isSuperAdmin(req.user?.roles ?? [])
  || isCompanyAdmin(req.user?.roles ?? [])
  || activeCRMRole(req) === RoleCode.CRM_LEAD
  || activeCRMRole(req) === RoleCode.DIRECTOR
  || (req.user?.module_assignments ?? []).some((assignment: any) =>
    ['CRM', 'SALES'].includes(String(assignment.module_code || '').trim().toUpperCase())
    && isUsableModuleAssignment(assignment)
    && Number(assignment.tier_level) === 1,
  );
const normalizeOptionalCustomerEmail = (value: unknown) => {
  const email = String(value ?? '').trim().toLowerCase();
  return ['-', '—', '–', 'n/a', 'na', 'null'].includes(email) ? '' : email;
};
const isActiveSales = (req: Request) => activeCRMRole(req) === RoleCode.SALES
  || (req.user?.module_assignments ?? []).some((assignment: any) =>
    ['CRM', 'SALES'].includes(String(assignment.module_code || '').trim().toUpperCase())
    && isUsableModuleAssignment(assignment)
    && String(assignment.data_scope || '').trim().toUpperCase() === 'OWN',
  );
const assertSalesOwnsRecord = (req: Request, record: { created_by_id?: string | null } | null | undefined) => {
  if (isActiveSales(req) && record?.created_by_id !== req.user?.id) {
    throw new ForbiddenError('Sales hanya dapat mengubah data yang dibuat sendiri. CRM Lead dapat mengubah data seluruh Sales.');
  }
};
const assertSalesOwnsModelRecord = async (req: Request, modelName: string, id: string) => {
  if (!isActiveSales(req)) return;
  const model = (prisma as any)[modelName];
  if (!model?.findFirst) throw new ValidationError('Resource CRM tidak dapat divalidasi untuk kepemilikan.');
  const record = await model.findFirst({
    where: { id: String(id), company_id: activeCompanyId(req) },
    select: { id: true, created_by_id: true },
  });
  if (!record) throw new NotFoundError(modelName);
  assertSalesOwnsRecord(req, record);
};
const createCrmCrudRouter = (options: Parameters<typeof createCrudRouter>[0]) => createCrudRouter({
  ...options,
  beforeCreate: async (req, data) => {
    const configured = options.beforeCreate ? await options.beforeCreate(req, data) : data;
    return isActiveSales(req) ? { ...configured, created_by_id: req.user?.id } : configured;
  },
  beforeUpdate: async (req, data, existing) => {
    const configured = options.beforeUpdate ? await options.beforeUpdate(req, data, existing) : data;
    return isActiveSales(req) ? { ...configured, created_by_id: existing.created_by_id } : configured;
  },
  writeAccessWhere: async (req) => {
    const configuredScope = options.writeAccessWhere ? await options.writeAccessWhere(req) : {};
    if (!isActiveSales(req)) return configuredScope;
    const ownRecordScope = { created_by_id: req.user?.id ?? '__NO_AUTHENTICATED_CREATOR__' };
    return Object.keys(configuredScope).length ? { AND: [configuredScope, ownRecordScope] } : ownRecordScope;
  },
});

crmRouter.get('/portal-tokens', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const rows = await prisma.core_portal_access_token.findMany({
      where: { company_id: companyId }, orderBy: { created_at: 'desc' }, take: 100,
      select: { id: true, party_id: true, scopes: true, expires_at: true, revoked_at: true, created_at: true, last_used_at: true },
    });
    res.json({ rows });
  } catch (error) { next(error); }
});

crmRouter.post('/portal-tokens', requireAdminForWrite, async (req, res, next) => {
  try {
    if (!req.tenantId || !req.user?.id) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const companyId = activeCompanyId(req);
    const partyId = String(req.body.party_id ?? '').trim();
    const party = await prisma.master_party.findFirst({ where: { id: partyId, company_id: companyId, party_type: 'CUSTOMER' }, select: { id: true } });
    if (!party) throw new ValidationError('party_id harus customer terdaftar pada company aktif.');
    const allowedScopes = ['quotation:read', 'ticket:read'];
    const scopes: string[] = Array.isArray(req.body.scopes) ? [...new Set<string>(req.body.scopes.map((scope: unknown) => String(scope)))] : allowedScopes;
    if (!scopes.length || scopes.some((scope) => !allowedScopes.includes(scope))) throw new ValidationError('scopes hanya boleh quotation:read dan ticket:read.');
    const days = req.body.expires_in_days === undefined ? 90 : Number(req.body.expires_in_days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new ValidationError('expires_in_days harus 1–365.');
    const token = `marka_portal_${crypto.randomBytes(32).toString('base64url')}`;
    const row = await prisma.core_portal_access_token.create({
      data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: companyId,
        party_id: party.id, token_hash: crypto.createHash('sha256').update(token).digest('hex'),
        scopes, expires_at: new Date(Date.now() + days * 24 * 60 * 60 * 1000), created_by_id: req.user.id,
      },
      select: { id: true, party_id: true, scopes: true, expires_at: true, created_at: true },
    });
    res.status(201).json({ ...row, api_key: token });
  } catch (error) { next(error); }
});

crmRouter.post('/portal-tokens/:id/revoke', requireAdminForWrite, async (req, res, next) => {
  try {
    const updated = await prisma.core_portal_access_token.updateMany({
      where: { id: req.params.id, company_id: activeCompanyId(req), revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (!updated.count) { res.status(404).json({ error: { message: 'Token portal tidak ditemukan atau sudah dicabut.' } }); return; }
    res.json({ id: req.params.id, revoked: true });
  } catch (error) { next(error); }
});

function activeCompanyId(req: Request): string {
  if (!req.companyId) throw new ForbiddenError('Pilih company sebelum menjalankan operasi CRM.');
  return req.companyId;
}

async function validateOpportunityCustomer(req: Request, data: Record<string, any>, existing?: { customer_party_id?: string | null }) {
  const hasCustomerInput = data.customer_party_id !== undefined || data.customer_party !== undefined;
  if (!hasCustomerInput && existing) return data;

  const customerPartyId = String(data.customer_party_id ?? data.customer_party ?? '').trim();
  if (!customerPartyId) throw new ValidationError('Pilih pelanggan/customer sebelum menyimpan opportunity.');
  if (!req.tenantId) throw new ForbiddenError('Tenant context wajib tersedia untuk memvalidasi customer opportunity.');

  const party = await prisma.master_party.findFirst({
    where: {
      id: customerPartyId,
      tenant_id: req.tenantId,
      company_id: activeCompanyId(req),
      party_type: { in: ['CUSTOMER', 'PROSPECT'] },
      status: 'ACTIVE',
    },
    select: { id: true, party_type: true },
  });
  if (!party) throw new ValidationError('Pelanggan tidak ditemukan, tidak aktif, atau bukan milik company yang dipilih.');
  if (party.party_type === 'PROSPECT') {
    await prisma.master_party.update({ where: { id: party.id }, data: { party_type: 'CUSTOMER' } });
  }
  return { ...data, customer_party_id: party.id };
}

async function assertProjectModuleAccess(req: Request, mode: 'read' | 'write') {
  const companyId = activeCompanyId(req);
  if (!req.user) throw new ForbiddenError();
  if (isSuperAdmin(req.user.roles)) return;
  const access = await prisma.iam_company_module_access.findUnique({
    where: { company_id_module_code: { company_id: companyId, module_code: 'PROJECTS' } },
  });
  const now = new Date();
  if (!access?.enabled || (access.effective_from && access.effective_from > now) || (access.effective_until && access.effective_until < now)) {
    throw new ForbiddenError('Modul Proyek harus aktif untuk menghubungkan rekanan dengan proyek.');
  }
  if (mode === 'read' && !access.allow_read) throw new ForbiddenError('Akses baca modul Proyek dinonaktifkan.');
  if (mode === 'write' && !access.allow_write) throw new ForbiddenError('Akses tulis modul Proyek dinonaktifkan.');
  const override = await prisma.iam_user_module_access.findUnique({
    where: { user_id_module_code: { user_id: req.user.id, module_code: 'PROJECTS' } },
  });
  if (!override) return;
  if (override.company_id !== companyId || override.tenant_id !== req.user.tenant_id) {
    throw new ForbiddenError('Konfigurasi akses personal Proyek tidak sesuai company.');
  }
  if (mode === 'read' && !override.allow_read) throw new ForbiddenError('Akses baca personal modul Proyek dinonaktifkan.');
  if (mode === 'write' && !override.allow_write) throw new ForbiddenError('Akses tulis personal modul Proyek dinonaktifkan.');
}

function relatedPartyProjectType(partyType: string | null | undefined): 'VENDOR_SUPPLIER' | 'PARTNER' {
  const normalized = String(partyType ?? '').toUpperCase();
  if (['SUPPLIER', 'VENDOR'].includes(normalized)) return 'VENDOR_SUPPLIER';
  if (normalized === 'PARTNER') return 'PARTNER';
  throw new ValidationError('Relasi proyek hanya tersedia untuk Vendor/Supplier atau Partner.');
}

crmRouter.get('/parties/:partyId/projects', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await assertProjectModuleAccess(req, 'read');
    const party = await prisma.master_party.findFirst({
      where: { id: req.params.partyId, company_id: companyId },
      select: { id: true, party_type: true, status: true },
    });
    if (!party) throw new NotFoundError('Rekanan');
    relatedPartyProjectType(party.party_type);
    const [projects, relations] = await Promise.all([
      prisma.project_project.findMany({
        where: { company_id: companyId },
        orderBy: [{ project_name: 'asc' }],
        select: { id: true, project_code: true, project_name: true, status: true, lifecycle_status: true },
      }),
      prisma.project_project_party.findMany({
        where: { party_id: party.id, company_id: companyId },
        select: { project_id: true, relationship_type: true },
      }),
    ]);
    res.json({ projects, project_ids: relations.map((relation) => relation.project_id) });
  } catch (error) { next(error); }
});

crmRouter.put('/parties/:partyId/projects', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await assertProjectModuleAccess(req, 'write');
    const tenantId = req.tenantId;
    const userId = req.user?.id;
    if (!tenantId || !userId) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const party = await prisma.master_party.findFirst({
      where: { id: req.params.partyId, company_id: companyId, status: 'ACTIVE' },
      select: { id: true, party_type: true, created_by_id: true },
    });
    if (!party) throw new NotFoundError('Rekanan aktif');
    assertSalesOwnsRecord(req, party);
    const relationshipType = relatedPartyProjectType(party.party_type);
    const rawProjectIds = req.body?.project_ids;
    if (!Array.isArray(rawProjectIds) || rawProjectIds.some((id: unknown) => typeof id !== 'string')) {
      throw new ValidationError('project_ids harus berupa daftar ID proyek.');
    }
    const projectIds = [...new Set<string>(rawProjectIds.map((id: string) => id.trim()).filter(Boolean))];
    const projects = projectIds.length ? await prisma.project_project.findMany({
      where: { id: { in: projectIds }, company_id: companyId },
      select: { id: true },
    }) : [];
    if (projects.length !== projectIds.length) throw new ValidationError('Semua proyek harus berasal dari company aktif.');

    await prisma.$transaction(async (tx) => {
      await tx.project_project_party.deleteMany({
        where: { party_id: party.id, company_id: companyId, relationship_type: { in: ['VENDOR_SUPPLIER', 'PARTNER'] } },
      });
      if (projectIds.length) await tx.project_project_party.createMany({
        data: projectIds.map((projectId) => ({
          id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
          project_id: projectId, party_id: party.id, relationship_type: relationshipType,
          created_by_id: userId,
        })),
      });
    });
    res.json({ party_id: party.id, project_ids: projectIds });
  } catch (error) { next(error); }
});

async function decideExecutiveApproval(req: Request, decision: 'APPROVED' | 'REJECTED') {
  if (!isCrmTier1(req)) {
    throw new ForbiddenError('Hanya CRM Lead (Tier 1) atau Direktur yang dapat memutuskan persetujuan quotation.');
  }
  const companyId = activeCompanyId(req);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM crm_executive_approval WHERE id = ${req.params.id} AND company_id = ${companyId} FOR UPDATE`;
    const approval = await tx.crm_executive_approval.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true, tenant_id: true, company_id: true, quotation_id: true, opportunity_id: true, approval_type: true, decision: true },
    });
    if (!approval) throw new NotFoundError('ExecutiveApproval');
    const updated = await tx.crm_executive_approval.update({
      where: { id: approval.id },
      data: {
        decision,
        remarks: req.body.remarks ?? '',
        approver_user_id: req.user?.id,
        decided_at: new Date(),
      },
    });
    if (approval.quotation_id) {
      await tx.sales_quotation.updateMany({
        where: { id: approval.quotation_id, company_id: companyId, status: 'PENDING_APPROVAL' },
        data: { status: decision === 'APPROVED' ? 'APPROVED' : 'REJECTED' },
      });
    }
    if (approval.decision !== decision) await queueWebhookEvent(tx, companyId, 'crm.executive_approval.decided', {
        approval_id: approval.id, decision, approval_type: approval.approval_type,
        quotation_id: approval.quotation_id, opportunity_id: approval.opportunity_id,
        decided_at: updated.decided_at?.toISOString() ?? null,
      });
    return updated;
  });
}

// =============================================================================
// CUSTOM ACTIONS ON INQUIRIES
// =============================================================================

/**
 * POST route handler: `/customer-inquiries/:id/qualify`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post('/customer-inquiries/:id/qualify', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const inquiry = await prisma.crm_customer_inquiry.findFirst({ where: { id: String(req.params.id), company_id: activeCompanyId(req) }, select: { created_by_id: true } });
    if (!inquiry) throw new NotFoundError('Lead / Inquiry');
    assertSalesOwnsRecord(req, inquiry);
    const result = await CRMService.qualifyInquiry(req.params.id, req.user?.id ?? 'system', activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

crmRouter.post('/customer-inquiries/:id/lead-status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const inquiry = await prisma.crm_customer_inquiry.findFirst({ where: { id: String(req.params.id), company_id: activeCompanyId(req) }, select: { created_by_id: true } });
    if (!inquiry) throw new NotFoundError('Lead / Inquiry');
    assertSalesOwnsRecord(req, inquiry);
    const result = await CRMService.updateInquiryLeadStatus(
      req.params.id, activeCompanyId(req), req.user?.id ?? 'system',
      { status: req.body.status, next_follow_up_at: req.body.next_follow_up_at, note: req.body.note },
    );
    res.json(result);
  } catch (error) { next(error); }
});

crmRouter.post('/customer-inquiries', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.tenantId || !req.user?.id) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const companyId = activeCompanyId(req);
    const subject = String(req.body.subject ?? '').trim();
    const customerPartyId = String(req.body.customer_party_id ?? req.body.customer_party ?? '').trim() || null;
    const requestedCustomerName = String(req.body.customer_name ?? '').trim();
    let customerEmail = normalizeOptionalCustomerEmail(req.body.customer_email);
    let customerPhone = String(req.body.customer_phone ?? '').trim();
    const contactId = String(req.body.contact_id ?? '').trim() || null;
    const contactName = String(req.body.contact_name ?? '').trim();
    const autoCreateCompany = Boolean(req.body.auto_create_company);
    const description = String(req.body.description ?? '').trim();
    if (!subject || subject.length > 240) throw new ValidationError('Subject inquiry wajib diisi dan maksimal 240 karakter.');
    if (!requestedCustomerName || requestedCustomerName.length > 200) throw new ValidationError('Nama customer wajib diisi dan maksimal 200 karakter.');
    if (description.length > 5000) throw new ValidationError('Deskripsi kebutuhan maksimal 5.000 karakter.');
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) throw new ValidationError('Format email customer tidak valid.');
    if (customerPhone.length > 50) throw new ValidationError('Nomor telepon kontak maksimal 50 karakter.');
    const expectedDeliveryDate = req.body.expected_delivery_date ? new Date(req.body.expected_delivery_date) : null;
    if (expectedDeliveryDate && !Number.isFinite(expectedDeliveryDate.getTime())) throw new ValidationError('Tanggal kebutuhan pelanggan tidak valid.');

    let customerName = requestedCustomerName;
    if (customerPartyId) {
      const party = await prisma.master_party.findFirst({
        where: { id: customerPartyId, tenant_id: req.tenantId, company_id: companyId, party_type: { in: ['CUSTOMER', 'PROSPECT'] }, status: 'ACTIVE' },
        select: { id: true, display_name: true, legal_name: true, party_type: true },
      });
      if (!party) throw new ValidationError('Pilih Customer atau Calon Customer aktif pada company yang dipilih.');
      customerName = party.display_name || party.legal_name || requestedCustomerName;
    }

    let contact: { id: string; email: string; phone: string } | null = null;
    if (contactId) {
      if (!customerPartyId) throw new ValidationError('Pilih customer sebelum memilih kontak.');
      contact = await prisma.master_contact.findFirst({
        where: { id: contactId, tenant_id: req.tenantId, company_id: companyId, party_id: customerPartyId },
        select: { id: true, email: true, phone: true },
      });
      if (!contact) throw new ValidationError('Kontak tidak terdaftar pada customer yang dipilih.');
      if (!customerEmail && contact.email) customerEmail = contact.email.trim().toLowerCase();
      if (!customerPhone && contact.phone) customerPhone = contact.phone.trim();
    }
    if (!customerEmail && !customerPhone) throw new ValidationError('Isi email atau nomor telepon kontak. PIC/kontak bernama boleh dikosongkan.');

    const now = new Date();
    const leadSource = req.body.lead_source ? String(req.body.lead_source).trim() : null;
    const interestedService = req.body.interested_service ? String(req.body.interested_service).trim() : null;
    const notes = req.body.notes ? String(req.body.notes).trim() : null;
    const industry = req.body.industry ? String(req.body.industry).trim() : null;
    const website = req.body.website ? String(req.body.website).trim() : null;
    const address = req.body.address ? String(req.body.address).trim() : null;
    const jobTitle = req.body.job_title ? String(req.body.job_title).trim() : '';
    const nextFollowUpAt = req.body.next_follow_up_at ? new Date(req.body.next_follow_up_at) : null;
    const validFollowUpAt = nextFollowUpAt && Number.isFinite(nextFollowUpAt.getTime()) ? nextFollowUpAt : null;
    const lastContactedAt = req.body.last_contacted_at ? new Date(req.body.last_contacted_at) : null;
    const validLastContactedAt = lastContactedAt && Number.isFinite(lastContactedAt.getTime()) ? lastContactedAt : null;
    const lastContactNote = req.body.last_contact_note ? String(req.body.last_contact_note).trim() : '';
    const requestedStatus = String(req.body.status || 'NEW').trim().toUpperCase();
    const allowedInitialStatuses = new Set(['NEW', 'CONTACTED', 'FOLLOW_UP', 'WAITING_RESPONSE', 'RESPONDED', 'INTERESTED', 'UNQUALIFIED', 'UNREACHABLE']);
    const initialStatus = allowedInitialStatuses.has(requestedStatus) ? requestedStatus : 'NEW';
    const requestedOwnerId = req.body.owner_user_id ? String(req.body.owner_user_id).trim() : '';
    const brandId = req.body.brand_id ? String(req.body.brand_id).trim() || null : null;
    const tenantId = req.tenantId;
    const userId = req.user.id;
    const ownerUserId = requestedOwnerId || userId;

    const inquiry = await prisma.$transaction(async (tx) => {
      let resolvedPartyId = customerPartyId;
      let resolvedContactId = contact?.id ?? null;

      if (!resolvedPartyId && autoCreateCompany) {
        const partyCode = `PROS-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
        const createdParty = await tx.master_party.create({
          data: {
            id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
            brand_id: brandId,
            created_by_id: userId, created_at: now, updated_at: now,
            party_code: partyCode, party_type: 'PROSPECT', legal_name: customerName,
            display_name: customerName, tax_number: '', default_currency_id: null, status: 'ACTIVE',
            industry, website, city: address, email: customerEmail || null, phone: customerPhone || null,
          },
        });
        resolvedPartyId = createdParty.id;
        const createdContact = await tx.master_contact.create({
          data: {
            id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
            brand_id: brandId,
            created_by_id: userId, created_at: now, updated_at: now,
            party_id: createdParty.id, contact_name: contactName || customerName,
            job_title: jobTitle, email: customerEmail, phone: customerPhone, primary_contact: true,
          },
        });
        resolvedContactId = createdContact.id;
      } else if (resolvedPartyId && !resolvedContactId && contactName) {
        const existingPrimary = await tx.master_contact.findFirst({
          where: { party_id: resolvedPartyId, company_id: companyId, primary_contact: true },
          select: { id: true },
        });
        const createdContact = await tx.master_contact.create({
          data: {
            id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
            brand_id: brandId,
            created_by_id: userId, created_at: now, updated_at: now,
            party_id: resolvedPartyId, contact_name: contactName,
            job_title: jobTitle, email: customerEmail, phone: customerPhone, primary_contact: !existingPrimary,
          },
        });
        resolvedContactId = createdContact.id;
      }

      return tx.crm_customer_inquiry.create({
        data: {
          id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
          brand_id: brandId,
          created_by_id: userId, owner_user_id: ownerUserId,
          customer_party_id: resolvedPartyId, contact_id: resolvedContactId,
          inquiry_number: `INQ-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          source_channel: String(req.body.source_channel || 'MANUAL').trim() || 'MANUAL',
          lead_source: leadSource,
          interested_service: interestedService,
          notes,
          subject, customer_name: customerName,
          customer_email: customerEmail, customer_phone: customerPhone, description,
          expected_delivery_date: expectedDeliveryDate,
          next_follow_up_at: validFollowUpAt,
          last_contacted_at: validLastContactedAt,
          status: initialStatus, last_contact_note: lastContactNote, created_at: now, updated_at: now,
        },
      });
    });
    res.status(201).json(inquiry);
  } catch (error) { next(error); }
});

crmRouter.patch('/customer-inquiries/:id/edit', requireActiveRole(RoleCode.SALES, RoleCode.CRM_LEAD, RoleCode.COMPANY_ADMIN, RoleCode.DIRECTOR), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.tenantId) throw new ForbiddenError('Tenant context wajib tersedia.');
    const companyId = activeCompanyId(req);
    const inquiry = await prisma.crm_customer_inquiry.findFirst({
      where: { id: String(req.params.id), tenant_id: req.tenantId, company_id: companyId },
    });
    if (!inquiry) throw new NotFoundError('Lead / Inquiry');
    assertSalesOwnsRecord(req, inquiry);

    const subject = req.body.subject === undefined ? inquiry.subject : String(req.body.subject ?? '').trim();
    const customerName = req.body.customer_name === undefined ? inquiry.customer_name : String(req.body.customer_name ?? '').trim();
    const customerEmail = normalizeOptionalCustomerEmail(req.body.customer_email === undefined ? inquiry.customer_email : req.body.customer_email);
    const customerPhone = req.body.customer_phone === undefined ? inquiry.customer_phone : String(req.body.customer_phone ?? '').trim();
    const description = req.body.description === undefined ? inquiry.description : String(req.body.description ?? '').trim();
    if (!subject || subject.length > 240) throw new ValidationError('Subject wajib diisi dan maksimal 240 karakter.');
    if (!customerName || customerName.length > 200) throw new ValidationError('Nama customer wajib diisi dan maksimal 200 karakter.');
    if (description.length > 5000) throw new ValidationError('Deskripsi kebutuhan maksimal 5.000 karakter.');
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) throw new ValidationError('Format email customer tidak valid.');
    if (customerPhone.length > 50) throw new ValidationError('Nomor telepon kontak maksimal 50 karakter.');
    if (!customerEmail && !customerPhone) throw new ValidationError('Lead harus memiliki email atau nomor telepon kontak.');

    const leadSource = req.body.lead_source === undefined ? inquiry.lead_source : (String(req.body.lead_source ?? '').trim() || null);
    const interestedService = req.body.interested_service === undefined ? inquiry.interested_service : (String(req.body.interested_service ?? '').trim() || null);
    const notes = req.body.notes === undefined ? inquiry.notes : (String(req.body.notes ?? '').trim() || null);

    let nextPartyId = inquiry.customer_party_id;
    let nextCustomerName = customerName;
    if (req.body.customer_party_id !== undefined) {
      const requestedPartyId = String(req.body.customer_party_id ?? '').trim() || null;
      if (requestedPartyId !== inquiry.customer_party_id) {
        if (inquiry.opportunity_id) {
          throw new ConflictError('Customer pada Lead yang sudah menjadi Opportunity tidak dapat diganti.');
        }
        if (requestedPartyId) {
          const party = await prisma.master_party.findFirst({
            where: { id: requestedPartyId, tenant_id: req.tenantId, company_id: companyId, party_type: { in: ['CUSTOMER', 'PROSPECT'] }, status: 'ACTIVE' },
            select: { id: true, display_name: true, legal_name: true },
          });
          if (!party) throw new ValidationError('Pilih Customer atau Calon Customer aktif pada company yang dipilih.');
          nextPartyId = party.id;
          nextCustomerName = party.display_name || party.legal_name || customerName;
        } else {
          nextPartyId = null;
        }
      }
    }

    let nextContactId = inquiry.contact_id;
    if (req.body.contact_id !== undefined) {
      const requestedContactId = String(req.body.contact_id ?? '').trim() || null;
      if (requestedContactId) {
        if (!nextPartyId) throw new ValidationError('Pilih perusahaan sebelum memilih Contact Person.');
        const contact = await prisma.master_contact.findFirst({
          where: { id: requestedContactId, tenant_id: req.tenantId, company_id: companyId, party_id: nextPartyId },
          select: { id: true },
        });
        if (!contact) throw new ValidationError('Contact Person tidak terdaftar pada perusahaan yang dipilih.');
        nextContactId = contact.id;
      } else {
        nextContactId = null;
      }
    } else if (nextPartyId !== inquiry.customer_party_id) {
      nextContactId = null;
    }

    const nextFollowUpAt = req.body.next_follow_up_at === undefined
      ? inquiry.next_follow_up_at
      : (req.body.next_follow_up_at ? new Date(req.body.next_follow_up_at) : null);
    const lastContactedAt = req.body.last_contacted_at === undefined
      ? inquiry.last_contacted_at
      : (req.body.last_contacted_at ? new Date(req.body.last_contacted_at) : null);
    const lastContactNote = req.body.last_contact_note === undefined
      ? inquiry.last_contact_note
      : String(req.body.last_contact_note ?? '').trim();
    const ownerUserId = req.body.owner_user_id === undefined
      ? inquiry.owner_user_id
      : (String(req.body.owner_user_id ?? '').trim() || inquiry.owner_user_id);
    const brandId = req.body.brand_id === undefined
      ? (inquiry as any).brand_id
      : (String(req.body.brand_id ?? '').trim() || null);

    const updated = await prisma.$transaction(async (tx) => {
      if (nextPartyId && (req.body.industry !== undefined || req.body.website !== undefined || req.body.address !== undefined || req.body.customer_name !== undefined)) {
        await tx.master_party.updateMany({
          where: { id: nextPartyId, company_id: companyId },
          data: {
            ...(req.body.customer_name !== undefined ? { display_name: nextCustomerName, legal_name: nextCustomerName } : {}),
            ...(req.body.industry !== undefined ? { industry: String(req.body.industry ?? '').trim() || null } : {}),
            ...(req.body.website !== undefined ? { website: String(req.body.website ?? '').trim() || null } : {}),
            ...(req.body.address !== undefined ? { city: String(req.body.address ?? '').trim() || null } : {}),
            updated_at: new Date(),
          },
        });
      }

      if (nextContactId && (req.body.contact_name !== undefined || req.body.job_title !== undefined || req.body.customer_email !== undefined || req.body.customer_phone !== undefined)) {
        await tx.master_contact.updateMany({
          where: { id: nextContactId, company_id: companyId },
          data: {
            ...(req.body.contact_name !== undefined && String(req.body.contact_name ?? '').trim() ? { contact_name: String(req.body.contact_name).trim() } : {}),
            ...(req.body.job_title !== undefined ? { job_title: String(req.body.job_title ?? '').trim() } : {}),
            ...(req.body.customer_email !== undefined ? { email: customerEmail } : {}),
            ...(req.body.customer_phone !== undefined ? { phone: customerPhone } : {}),
            updated_at: new Date(),
          },
        });
      }

      return tx.crm_customer_inquiry.update({
        where: { id: inquiry.id },
        data: {
          subject,
          customer_name: nextCustomerName,
          customer_email: customerEmail,
          customer_phone: customerPhone,
          customer_party_id: nextPartyId,
          contact_id: nextContactId,
          brand_id: brandId,
          owner_user_id: ownerUserId,
          description,
          lead_source: leadSource,
          interested_service: interestedService,
          notes,
          next_follow_up_at: nextFollowUpAt && Number.isFinite(nextFollowUpAt.getTime()) ? nextFollowUpAt : (req.body.next_follow_up_at === null ? null : inquiry.next_follow_up_at),
          last_contacted_at: lastContactedAt && Number.isFinite(lastContactedAt.getTime()) ? lastContactedAt : (req.body.last_contacted_at === null ? null : inquiry.last_contacted_at),
          last_contact_note: lastContactNote,
          updated_at: new Date(),
        },
      });
    });
    res.json({ success: true, data: updated });
  } catch (error) { next(error); }
});

crmRouter.post('/prospects', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.tenantId || !req.user?.id) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const tenantId = req.tenantId;
    const creatorId = req.user.id;
    const companyId = activeCompanyId(req);
    const displayName = String(req.body.display_name ?? '').trim();
    const legalName = String(req.body.legal_name ?? '').trim() || displayName;
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const phone = String(req.body.phone ?? '').trim();
    const requestedCode = String(req.body.party_code ?? '').trim();
    if (!displayName || displayName.length > 200) throw new ValidationError('Nama Calon Customer wajib diisi (maksimal 200 karakter).');
    if (!email && !phone) throw new ValidationError('Isi minimal email atau nomor telepon kontak Calon Customer.');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Format email kontak tidak valid.');
    if (phone.length > 50) throw new ValidationError('Nomor telepon kontak maksimal 50 karakter.');

    const party = await prisma.$transaction(async (tx) => {
      const partyCode = requestedCode || `PROS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const duplicateCode = await tx.master_party.findFirst({ where: { company_id: companyId, party_code: partyCode }, select: { id: true } });
      if (duplicateCode) throw new ConflictError(`Kode rekanan "${partyCode}" sudah digunakan pada company ini.`);
      const now = new Date();
      const createdParty = await tx.master_party.create({
        data: {
          id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
          created_by_id: creatorId, created_at: now, updated_at: now,
          party_code: partyCode, party_type: 'PROSPECT', legal_name: legalName,
          display_name: displayName, tax_number: '', default_currency_id: null, status: 'ACTIVE',
        },
      });
      const contact = await tx.master_contact.create({
        data: {
          id: crypto.randomUUID(), tenant_id: tenantId, company_id: companyId,
          created_by_id: creatorId, created_at: now, updated_at: now,
          party_id: createdParty.id, contact_name: String(req.body.contact_name ?? '').trim() || 'Kontak Utama',
          job_title: '', email, phone, primary_contact: true,
        },
      });
      return { party: createdParty, contact };
    }, { maxWait: 5_000, timeout: 20_000, isolationLevel: 'Serializable' });

    res.status(201).json({ success: true, data: party });
  } catch (error) { next(error); }
});

crmRouter.post('/prospects/:id/convert', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const prospect = await prisma.master_party.findFirst({
      where: { id: req.params.id, company_id: companyId, party_type: 'PROSPECT', status: 'ACTIVE' },
      select: { id: true, created_by_id: true },
    });
    if (!prospect) throw new NotFoundError('Calon Customer aktif');
    assertSalesOwnsRecord(req, prospect);
    const customer = await prisma.master_party.update({
      where: { id: prospect.id },
      data: { party_type: 'CUSTOMER' },
    });
    res.json({ success: true, detail: 'Calon Customer dikonversi menjadi Customer tanpa membuat record baru.', data: customer });
  } catch (error) { next(error); }
});

crmRouter.get('/won-contacts', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const opportunities = await prisma.crm_opportunity.findMany({
      where: {
        company_id: companyId,
        OR: [
          { status: { in: ['WON', 'CLOSED_WON'] } },
          { pipeline_stage: { in: ['WON', 'CLOSED_WON'] } },
        ],
      },
      orderBy: [{ closed_at: 'desc' }, { created_at: 'desc' }],
      take: 500,
      select: {
        id: true, opportunity_name: true, customer_party_id: true, source_inquiry_id: true,
        expected_amount: true, closed_at: true, created_at: true, status: true, pipeline_stage: true,
      },
    });
    const partyIds = [...new Set(opportunities.flatMap((item) => item.customer_party_id ? [item.customer_party_id] : []))];
    const inquiryIds = [...new Set(opportunities.flatMap((item) => item.source_inquiry_id ? [item.source_inquiry_id] : []))];
    const [parties, contacts, inquiries] = await Promise.all([
      partyIds.length ? prisma.master_party.findMany({ where: { company_id: companyId, id: { in: partyIds } }, select: { id: true, party_code: true, display_name: true, legal_name: true } }) : [],
      partyIds.length ? prisma.master_contact.findMany({ where: { company_id: companyId, party_id: { in: partyIds } }, orderBy: [{ primary_contact: 'desc' }, { created_at: 'asc' }] }) : [],
      inquiryIds.length ? prisma.crm_customer_inquiry.findMany({ where: { company_id: companyId, id: { in: inquiryIds } }, select: { id: true, contact_id: true, customer_name: true, customer_email: true } }) : [],
    ]);
    const partyById = new Map(parties.map((party) => [party.id, party]));
    const contactsByParty = new Map<string, typeof contacts>();
    for (const contact of contacts) {
      if (!contact.party_id) continue;
      contactsByParty.set(contact.party_id, [...(contactsByParty.get(contact.party_id) ?? []), contact]);
    }
    const inquiryById = new Map(inquiries.map((inquiry) => [inquiry.id, inquiry]));
    res.json({ results: opportunities.map((opportunity) => {
      const inquiry = opportunity.source_inquiry_id ? inquiryById.get(opportunity.source_inquiry_id) : undefined;
      const partyContacts = opportunity.customer_party_id ? contactsByParty.get(opportunity.customer_party_id) ?? [] : [];
      const inquiryContact = inquiry?.contact_id ? partyContacts.find((contact) => contact.id === inquiry.contact_id) : undefined;
      const primaryContact = inquiryContact ?? partyContacts[0];
      const party = opportunity.customer_party_id ? partyById.get(opportunity.customer_party_id) : undefined;
      return {
        opportunity_id: opportunity.id, opportunity_name: opportunity.opportunity_name,
        status: opportunity.status, pipeline_stage: opportunity.pipeline_stage,
        expected_amount: opportunity.expected_amount, closed_at: opportunity.closed_at, created_at: opportunity.created_at,
        customer_party_id: opportunity.customer_party_id,
        customer_name: party?.display_name || party?.legal_name || inquiry?.customer_name || 'Customer belum ditautkan',
        party_code: party?.party_code ?? null,
        contact_id: primaryContact?.id ?? inquiry?.contact_id ?? null,
        contact_name: primaryContact?.contact_name ?? '',
        job_title: primaryContact?.job_title ?? '',
        email: primaryContact?.email ?? inquiry?.customer_email ?? '',
        phone: primaryContact?.phone ?? '',
        contact_source: primaryContact ? (primaryContact.primary_contact ? 'Kontak utama customer' : 'Kontak customer') : 'Data Inquiry',
      };
    }) });
  } catch (error) { next(error); }
});

crmRouter.patch('/customer-inquiries/:id/customer', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.tenantId || !req.user?.id) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const companyId = activeCompanyId(req);
    const inquiry = await prisma.crm_customer_inquiry.findFirst({ where: { id: req.params.id, tenant_id: req.tenantId, company_id: companyId } });
    if (!inquiry) throw new NotFoundError('Lead / Inquiry');
    assertSalesOwnsRecord(req, inquiry);
    if (inquiry.opportunity_id) throw new ConflictError('Customer pada Inquiry yang sudah menjadi Opportunity tidak dapat diganti.');
    const partyId = String(req.body.customer_party_id ?? '').trim();
    const party = await prisma.master_party.findFirst({
      where: { id: partyId, tenant_id: req.tenantId, company_id: companyId, party_type: { in: ['CUSTOMER', 'PROSPECT'] }, status: 'ACTIVE' },
      select: { id: true, display_name: true, legal_name: true },
    });
    if (!party) throw new ValidationError('Pilih customer aktif pada company ini.');
    const contactId = String(req.body.contact_id ?? '').trim() || null;
    let contact: { id: string; email: string } | null = null;
    if (contactId) {
      contact = await prisma.master_contact.findFirst({ where: { id: contactId, tenant_id: req.tenantId, company_id: companyId, party_id: party.id } });
      if (!contact) throw new ValidationError('PIC harus berasal dari customer yang dipilih.');
    }
    const updated = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const row = await tx.crm_customer_inquiry.update({
        where: { id: inquiry.id },
        data: {
          customer_party_id: party.id, contact_id: contact?.id ?? null,
          customer_name: party.display_name || party.legal_name,
          customer_email: contact?.email || inquiry.customer_email,
          updated_at: now,
        },
      });
      await tx.crm_workflow_event.create({
        data: {
          id: crypto.randomUUID(), tenant_id: inquiry.tenant_id, company_id: companyId,
          inquiry_id: inquiry.id, event_type: 'CUSTOMER_LINK', from_status: inquiry.status,
          to_status: inquiry.status, actor_id: req.user!.id, created_by_id: req.user!.id,
          payload_json: { customer_party_id: party.id, contact_id: contact?.id ?? null }, created_at: now,
        },
      });
      return row;
    });
    res.json(updated);
  } catch (error) { next(error); }
});

// =============================================================================
// CUSTOM ACTIONS ON COST ESTIMATES
// =============================================================================

crmRouter.post('/cost-estimates', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (isActiveSales(req) && req.body?.inquiry_id) await assertSalesOwnsModelRecord(req, 'crm_customer_inquiry', String(req.body.inquiry_id));
    if (isActiveSales(req) && req.body?.opportunity_id) await assertSalesOwnsModelRecord(req, 'crm_opportunity', String(req.body.opportunity_id));
    const result = await CRMService.createCostEstimate(req.body ?? {}, req.user?.id ?? 'system', activeCompanyId(req));
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/cost-estimates/:id/calculate`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post('/cost-estimates/:id/calculate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_cost_estimate', String(req.params.id));
    const result = await CRMService.calculateEstimate(req.params.id, req.user?.id ?? 'system', activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/cost-estimates/:id/create-quotation`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post('/cost-estimates/:id/create-quotation', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_cost_estimate', String(req.params.id));
    const result = await CRMService.createQuotationFromEstimate(req.params.id, req.user?.id ?? 'system', activeCompanyId(req));
    res.status(result.created ? 201 : 200).json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// CUSTOM ACTIONS ON CREDIT SNAPSHOTS
// =============================================================================

/**
 * POST route handler: `/credit-status-snapshots/calculate`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post('/credit-status-snapshots/calculate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const customerPartyId = req.body.customer_party ?? req.body.customer_party_id;
    if (!customerPartyId) throw new ValidationError('customer_party_id is required');
    await assertSalesOwnsModelRecord(req, 'master_party', String(customerPartyId));
    const result = await CRMService.calculateCreditSnapshot(customerPartyId, activeCompanyId(req));
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// CUSTOM ACTIONS ON OPPORTUNITIES
// =============================================================================

crmRouter.post(
  '/quotations/:id/convert-to-order',
  requireModulePermission('CRM', 'approve'),
  requireModuleTier('CRM', 2),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const quotation = await prisma.sales_quotation.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true, opportunity_id: true },
    });
    if (!quotation) throw new NotFoundError('Quotation');
    if (!quotation.opportunity_id) throw new ValidationError('Quotation belum terhubung ke Opportunity.');
    await assertSalesOwnsModelRecord(req, 'crm_opportunity', quotation.opportunity_id);
    const result = await CRMService.processDealWon(quotation.opportunity_id, req.user, companyId);
    res.status(result.handoff?.sales_order_id ? 200 : 202).json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/opportunities/:id/process-deal-won`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post(
  '/opportunities/:id/process-deal-won',
  requireModulePermission('CRM', 'approve'),
  requireModuleTier('CRM', 2),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_opportunity', String(req.params.id));
    const result = await CRMService.processDealWon(req.params.id, req.user, activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/opportunities/:id/executive-override`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post('/opportunities/:id/executive-override', requireActiveRole(RoleCode.DIRECTOR), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const opportunity = await prisma.crm_opportunity.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!opportunity) throw new NotFoundError('Opportunity');
    const result = await CRMService.executiveOverride(req.params.id, req.user, companyId, String(req.body.remarks ?? ''));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/opportunities/:id/customer-360`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `crm_opportunity`, `master_party`, `sales_quotation`, `sales_order`, `project_project` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.get('/opportunities/:id/customer-360', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const opp = await prisma.crm_opportunity.findFirst({ where: { id: req.params.id, company_id: companyId } });
    if (!opp) throw new NotFoundError('Opportunity');

    const customer = opp.customer_party_id
      ? await prisma.master_party.findFirst({ where: { id: opp.customer_party_id, company_id: companyId } })
      : null;

    const [quotationsCount, ordersCount, orderTotals, projectsCount, activeProjectsCount, contractsCount, deliveriesCount, outstandingDocs, overdueDocs] = await Promise.all([
      customer ? prisma.sales_quotation.count({ where: { customer_party_id: customer.id, company_id: companyId } }) : 0,
      customer ? prisma.sales_order.count({ where: { customer_party_id: customer.id, company_id: companyId } }) : 0,
      customer ? prisma.sales_order.aggregate({ where: { customer_party_id: customer.id, company_id: companyId, status: { in: ['CONFIRMED', 'ALLOCATED', 'FULFILLED'] } }, _sum: { total_amount: true } }) : { _sum: { total_amount: null } },
      customer ? prisma.project_project.count({ where: { customer_party_id: customer.id, company_id: companyId } }) : 0,
      customer ? prisma.project_project.count({ where: { customer_party_id: customer.id, company_id: companyId, status: { notIn: ['CLOSED', 'COMPLETED', 'CANCELLED'] } } }) : 0,
      customer ? prisma.sales_contract.count({ where: { customer_party_id: customer.id, company_id: companyId } }) : 0,
      customer ? prisma.sales_delivery.count({ where: { customer_party_id: customer.id, company_id: companyId } }) : 0,
      customer ? prisma.fin_billing_document.aggregate({ where: { party_id: customer.id, company_id: companyId, billing_type: 'CUSTOMER_INVOICE', outstanding_amount: { gt: 0 }, status: 'POSTED' }, _sum: { outstanding_amount: true } }) : { _sum: { outstanding_amount: null } },
      customer ? prisma.fin_billing_document.count({ where: { party_id: customer.id, company_id: companyId, billing_type: 'CUSTOMER_INVOICE', outstanding_amount: { gt: 0 }, status: 'POSTED', due_date: { lt: new Date() } } }) : 0,
    ]);

    const activityCount = customer ? await prisma.crm_activity.count({ where: { party_id: customer.id, company_id: companyId } }) : 0;

    res.json({
      customer: {
        id: customer?.id ?? null,
        name: customer?.display_name ?? customer?.legal_name ?? 'No Customer',
        party_code: customer?.party_code ?? '-',
      },
      quotations: quotationsCount,
      orders: ordersCount,
      lifetime_value: orderTotals._sum.total_amount?.toString() ?? '0',
      projects: projectsCount,
      active_projects: activeProjectsCount,
      contracts: contractsCount,
      deliveries: deliveriesCount,
      outstanding_ar: outstandingDocs._sum.outstanding_amount?.toString() ?? '0',
      payment_reputation: overdueDocs > 0 ? 'AT_RISK' : 'GOOD',
      overdue_invoice_count: overdueDocs,
      activity_count: activityCount,
    });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// CUSTOM ACTIONS ON EXECUTIVE APPROVALS
// =============================================================================

/**
 * POST route handler: `/executive-approvals/:id/decide`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `crm_executive_approval` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
const enforceExecutiveApprovalSoD = enforceSoD({
  getCreatorId: async (req) => {
    const approval = await prisma.crm_executive_approval.findFirst({
      where: { id: req.params.id, company_id: activeCompanyId(req) },
      select: { requested_by: true },
    });
    return approval?.requested_by ?? null;
  },
  action: 'decide_executive_approval',
});

crmRouter.post(
  '/executive-approvals/:id/decide',
  requireActiveRole(RoleCode.DIRECTOR, RoleCode.CRM_LEAD),
  enforceExecutiveApprovalSoD,
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const approval = await prisma.crm_executive_approval.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!approval) throw new NotFoundError('Executive approval');
    const decision = String(req.body.decision ?? '').toUpperCase();
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      throw new ValidationError('Gunakan APPROVED atau REJECTED.');
    }
    const updated = await decideExecutiveApproval(req, decision as 'APPROVED' | 'REJECTED');
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/executive-approvals/:id/approve`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `crm_executive_approval` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post(
  '/executive-approvals/:id/approve',
  requireActiveRole(RoleCode.DIRECTOR, RoleCode.CRM_LEAD),
  enforceExecutiveApprovalSoD,
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await decideExecutiveApproval(req, 'APPROVED');
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/executive-approvals/:id/reject`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `crm_executive_approval` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
crmRouter.post(
  '/executive-approvals/:id/reject',
  requireActiveRole(RoleCode.DIRECTOR, RoleCode.CRM_LEAD),
  enforceExecutiveApprovalSoD,
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await decideExecutiveApproval(req, 'REJECTED');
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// Read-only first-phase inbox. External identity data is intentionally not
// joined to master_party here; a verified phone number is not proof of a
// customer relationship.
crmRouter.get('/inbox', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const company = activeCompanyId(req);
    const requestedSize = Number(req.query.page_size ?? 50);
    const pageSize = Number.isFinite(requestedSize) ? Math.min(Math.max(Math.trunc(requestedSize), 1), 100) : 50;
    const conversations = await prisma.crm_conversation.findMany({
      where: { company_id: company },
      orderBy: [{ updated_at: 'desc' }, { created_at: 'desc' }],
      take: pageSize,
    });
    const conversationIds = conversations.map((conversation) => conversation.id);
    const [messages, links, inquiries, assignees] = await Promise.all([
      conversationIds.length ? prisma.crm_message.findMany({
        where: { company_id: company, conversation_id: { in: conversationIds } },
        orderBy: [{ received_at: 'desc' }, { sent_at: 'desc' }, { created_at: 'desc' }],
        take: pageSize * 12,
      }) : Promise.resolve([]),
      conversationIds.length ? prisma.crm_external_thread.findMany({
        where: { company_id: company, conversation_id: { in: conversationIds } },
        select: { id: true, conversation_id: true, external_thread_id: true, link_method: true },
      }) : Promise.resolve([]),
      conversationIds.length ? prisma.crm_customer_inquiry.findMany({
        where: { company_id: company, id: { in: conversations.flatMap((item) => item.inquiry_id ? [item.inquiry_id] : []) } },
        select: { id: true, inquiry_number: true, status: true },
      }) : Promise.resolve([]),
      conversationIds.length ? prisma.iam_user.findMany({
        where: { id: { in: conversations.flatMap((item) => item.assigned_user_id ? [item.assigned_user_id] : []) }, tenant_id: req.tenantId ?? undefined },
        select: { id: true, full_name: true },
      }) : Promise.resolve([]),
    ]);
    const linkIds = links.map((link) => link.id);
    const threadIdentityLinks = linkIds.length ? await prisma.crm_external_thread_identity.findMany({
      where: { company_id: company, thread_link_id: { in: linkIds } },
      select: { thread_link_id: true, external_identity_id: true },
    }) : [];
    const externalIdentityIds = [...new Set(threadIdentityLinks.map((item) => item.external_identity_id))];
    const externalIdentities = externalIdentityIds.length ? await prisma.crm_external_identity.findMany({
      where: { company_id: company, id: { in: externalIdentityIds } },
      select: { id: true, identity_type: true, normalized_value: true, channel_verification_status: true, customer_match_status: true, party_id: true },
    }) : [];
    const latest = new Map<string, typeof messages[number]>();
    const grouped = new Map<string, typeof messages>();
    for (const message of messages) {
      if (!message.conversation_id) continue;
      if (!latest.has(message.conversation_id)) latest.set(message.conversation_id, message);
      const history = grouped.get(message.conversation_id) ?? [];
      if (history.length < 20) history.push(message);
      grouped.set(message.conversation_id, history);
    }
    const linkByConversation = new Map(links.map((link) => [link.conversation_id, link]));
    const inquiryById = new Map(inquiries.map((inquiry) => [inquiry.id, inquiry]));
    const assigneeById = new Map(assignees.map((assignee) => [assignee.id, assignee]));
    const identitiesById = new Map(externalIdentities.map((identity) => [identity.id, identity]));
    const identitiesByThread = new Map<string, Array<{ id: string; type: string; masked_value: string; channel_verification_status: string; customer_match_status: string; party_id: string | null }>>();
    for (const mapping of threadIdentityLinks) {
      const identity = identitiesById.get(mapping.external_identity_id);
      if (!identity) continue;
      const value = identity.normalized_value;
      const masked = identity.identity_type === 'PHONE'
        ? `${value.slice(0, 3)}••••${value.slice(-3)}`
        : identity.identity_type === 'EMAIL' && value.includes('@')
          ? `${value.slice(0, 1)}•••@${value.split('@')[1]}`
          : 'External identity';
      const identities = identitiesByThread.get(mapping.thread_link_id) ?? [];
      identities.push({ id: identity.id, type: identity.identity_type, masked_value: masked, channel_verification_status: identity.channel_verification_status, customer_match_status: identity.customer_match_status, party_id: identity.party_id });
      identitiesByThread.set(mapping.thread_link_id, identities);
    }
    res.json({ rows: conversations.map((conversation) => ({
      ...conversation,
      latest_message: latest.get(conversation.id) ?? null,
      messages: (grouped.get(conversation.id) ?? []).slice().reverse(),
      external_thread: linkByConversation.get(conversation.id) ?? null,
      inquiry: conversation.inquiry_id ? inquiryById.get(conversation.inquiry_id) ?? null : null,
      assigned_user: conversation.assigned_user_id ? assigneeById.get(conversation.assigned_user_id) ?? null : null,
      external_identities: (linkByConversation.get(conversation.id)?.id ? identitiesByThread.get(linkByConversation.get(conversation.id)!.id) : []) ?? [],
    })), page_size: pageSize });
  } catch (error) { next(error); }
});

crmRouter.post('/conversations/:id/reply', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_conversation', String(req.params.id));
    const company = activeCompanyId(req);
    const existingConversation = await prisma.crm_conversation.findFirst({
      where: { id: req.params.id, company_id: company },
      select: { id: true },
    });
    if (!existingConversation) throw new NotFoundError('Conversation');
    const text = String(req.body.message_text ?? '').trim();
    const clientMessageId = String(req.body.client_message_id ?? '').trim();
    if (!text || text.length > 10_000) throw new ValidationError('Balasan harus berisi 1–10.000 karakter.');
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(clientMessageId)) throw new ValidationError('client_message_id wajib unik dan valid.');
    const userId = req.user?.id;
    if (!userId) throw new ForbiddenError('User CRM wajib login untuk membalas conversation.');

    const result = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM crm_conversation WHERE id = ${req.params.id} AND company_id = ${company} FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundError('Conversation');
      const conversation = await tx.crm_conversation.findFirst({ where: { id: req.params.id, company_id: company } });
      if (!conversation) throw new NotFoundError('Conversation');
      if (conversation.status === 'IGNORED') throw new ConflictError('Pulihkan conversation sebelum mengirim balasan.');
      const thread = await tx.crm_external_thread.findFirst({
        where: { conversation_id: conversation.id, company_id: company },
        select: { id: true, external_thread_id: true, integration_source_id: true, channel_account_id: true },
      });
      if (!thread) throw new ValidationError('Conversation ini tidak memiliki thread eksternal untuk menerima balasan.');
      const source = await tx.core_integration_source.findFirst({
        where: { id: thread.integration_source_id, company_id: company, status: 'ACTIVE' },
        select: { id: true, source_code: true },
      });
      if (!source) throw new ConflictError('Sumber integrasi conversation sedang tidak aktif.');

      const externalMessageId = `marka-reply:${clientMessageId}`;
      const existing = await tx.crm_message.findFirst({ where: { conversation_id: conversation.id, external_message_id: externalMessageId } });
      if (existing) return { message: existing, created: false };
      const now = new Date();
      const message = await tx.crm_message.create({ data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company,
        created_by_id: userId, conversation_id: conversation.id, sender_user_id: userId,
        external_message_id: externalMessageId, direction: 'OUTBOUND', message_type: 'TEXT',
        message_text: text, status: 'QUEUED', created_at: now,
      } });
      const queuedSubscriptions = await queueWebhookEvent(tx, company, 'message.reply_requested', {
        conversation_id: conversation.id, message_id: message.id, client_message_id: clientMessageId,
        integration_source_id: source.id, source_code: source.source_code,
        channel_account_id: thread.channel_account_id, external_thread_id: thread.external_thread_id,
        message: { type: 'TEXT', text }, requested_at: now.toISOString(), requested_by: userId,
      });
      if (!queuedSubscriptions) throw new ValidationError('Belum ada outbound subscription aktif untuk event message.reply_requested.');
      await tx.crm_conversation.update({ where: { id: conversation.id }, data: { updated_at: now } });
      return { message, created: true };
    }, { maxWait: 5_000, timeout: 20_000, isolationLevel: 'Serializable' });
    res.status(result.created ? 202 : 200).json(result);
  } catch (error) { next(error); }
});

crmRouter.post('/external-identities/:id/confirm-customer', requireActiveRole(RoleCode.CRM_LEAD), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const company = activeCompanyId(req);
    const partyId = String(req.body.party_id ?? '').trim();
    if (!partyId) throw new ValidationError('party_id wajib dipilih secara eksplisit.');
    const identity = await prisma.crm_external_identity.findFirst({
      where: { id: req.params.id, company_id: company, channel_verification_status: 'VERIFIED' },
    });
    if (!identity) throw new NotFoundError('Verified external identity');
    const party = await prisma.master_party.findFirst({ where: { id: partyId, company_id: company, status: 'ACTIVE' } });
    if (!party) throw new ValidationError('Customer tidak aktif atau tidak ditemukan di company ini.');
    const mapping = await prisma.$transaction(async (tx) => {
      const updatedIdentity = await tx.crm_external_identity.update({
        where: { id: identity.id },
        data: { customer_match_status: 'CONFIRMED', party_id: party.id, verified_at: new Date(), verified_by_id: req.user?.id },
      });
      const threadLinks = await tx.crm_external_thread_identity.findMany({
        where: { external_identity_id: identity.id, company_id: company },
        select: { thread_link_id: true },
      });
      const threadIds = [...new Set(threadLinks.map((item) => item.thread_link_id))];
      if (threadIds.length) {
        const allThreadIdentities = await tx.crm_external_thread_identity.findMany({
          where: { thread_link_id: { in: threadIds }, company_id: company },
          select: { thread_link_id: true, external_identity_id: true },
        });
        const threadCounts = new Map<string, Set<string>>();
        for (const item of allThreadIdentities) {
          const ids = threadCounts.get(item.thread_link_id) ?? new Set<string>();
          ids.add(item.external_identity_id);
          threadCounts.set(item.thread_link_id, ids);
        }
        const safeThreadIds = threadIds.filter((id) => threadCounts.get(id)?.size === 1);
        const threads = safeThreadIds.length ? await tx.crm_external_thread.findMany({
          where: { id: { in: safeThreadIds }, company_id: company },
          select: { conversation_id: true },
        }) : [];
        const conversationIds = threads.map((thread) => thread.conversation_id);
        if (conversationIds.length) {
          await tx.crm_conversation.updateMany({ where: { id: { in: conversationIds }, company_id: company }, data: { customer_party_id: party.id } });
          await tx.crm_customer_inquiry.updateMany({ where: { company_id: company, id: { in: (await tx.crm_conversation.findMany({ where: { id: { in: conversationIds }, company_id: company }, select: { inquiry_id: true } })).flatMap((item) => item.inquiry_id ? [item.inquiry_id] : []) } }, data: { customer_party_id: party.id, customer_name: party.display_name ?? party.legal_name ?? 'Customer' } });
        }
      }
      return updatedIdentity;
    }, { maxWait: 5_000, timeout: 20_000 });
    res.json({ id: mapping.id, customer_match_status: mapping.customer_match_status, party_id: mapping.party_id, customer_name: party.display_name ?? party.legal_name });
  } catch (error) { next(error); }
});

crmRouter.post('/csat/responses', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.tenantId || !req.user?.id) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const company = activeCompanyId(req);
    const orderId = String(req.body.sales_order_id ?? '').trim();
    const rating = Number(req.body.rating);
    const comments = typeof req.body.comments === 'string' ? req.body.comments.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw new ValidationError('Pilih Sales Order yang valid.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ValidationError('Rating harus bernilai 1 sampai 5.');
    if (comments.length > 2000) throw new ValidationError('Catatan CSAT maksimal 2.000 karakter.');

    const result = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM sales_order
        WHERE id = ${orderId} AND company_id = ${company} AND UPPER(status) = 'FULFILLED'
        FOR UPDATE
      `;
      if (!locked.length) throw new ValidationError('CSAT hanya dapat dicatat untuk Sales Order berstatus FULFILLED.');
      const order = await tx.sales_order.findFirst({ where: { id: orderId, company_id: company, status: 'FULFILLED' } });
      if (!order) throw new ValidationError('Sales Order tidak tersedia untuk company aktif.');

      const surveyCode = `CSAT_ORDER_${company.replace(/[^a-z0-9]/gi, '').toUpperCase()}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${surveyCode}))`;
      let survey = await tx.crm_survey.findFirst({ where: { company_id: company, survey_code: surveyCode } });
      if (!survey) {
        survey = await tx.crm_survey.create({ data: {
          id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user!.id,
          survey_code: surveyCode, survey_name: 'CSAT Pasca Transaksi', survey_type: 'CSAT',
          active_from: new Date(), active_to: null, status: 'ACTIVE',
        } });
      }
      let ratingQuestion = await tx.crm_survey_question.findFirst({ where: { survey_id: survey.id, position_order: 1 } });
      if (!ratingQuestion) ratingQuestion = await tx.crm_survey_question.create({ data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user!.id,
        survey_id: survey.id, question_text: 'Seberapa puas Anda terhadap transaksi ini?',
        answer_type: 'RATING_1_5', required: true, position_order: 1, option_json: { min: 1, max: 5 },
      } });
      let commentQuestion = await tx.crm_survey_question.findFirst({ where: { survey_id: survey.id, position_order: 2 } });
      if (!commentQuestion) commentQuestion = await tx.crm_survey_question.create({ data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user!.id,
        survey_id: survey.id, question_text: 'Apa masukan Anda untuk kami?',
        answer_type: 'TEXT', required: false, position_order: 2, option_json: {},
      } });

      const existing = await tx.crm_survey_response.findFirst({ where: { company_id: company, survey_id: survey.id, sales_order_id: order.id, response_status: 'SUBMITTED' }, select: { id: true } });
      if (existing) throw new ConflictError('CSAT untuk Sales Order ini sudah pernah dicatat.');

      let originDomain: string | null = null;
      if (order.quotation_id) {
        const quotation = await tx.sales_quotation.findFirst({ where: { id: order.quotation_id, company_id: company }, select: { opportunity_id: true } });
        if (quotation?.opportunity_id) {
          const opportunity = await tx.crm_opportunity.findFirst({ where: { id: quotation.opportunity_id, company_id: company }, select: { source_inquiry_id: true } });
          if (opportunity?.source_inquiry_id) {
            const inquiry = await tx.crm_customer_inquiry.findFirst({ where: { id: opportunity.source_inquiry_id, company_id: company }, select: { origin_domain: true } });
            originDomain = inquiry?.origin_domain ?? null;
          }
        }
      }
      const now = new Date();
      const response = await tx.crm_survey_response.create({ data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user!.id,
        survey_id: survey.id, customer_party_id: order.customer_party_id, sales_order_id: order.id,
        started_at: now, submitted_at: now, response_status: 'SUBMITTED', origin_domain: originDomain,
      } });
      await tx.crm_survey_answer.create({ data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user!.id,
        response_id: response.id, question_id: ratingQuestion.id, numeric_answer: rating, text_answer: '', option_answer: {},
      } });
      if (comments) await tx.crm_survey_answer.create({ data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user!.id,
        response_id: response.id, question_id: commentQuestion.id, numeric_answer: null, text_answer: comments, option_answer: {},
      } });
      return { response, survey_name: survey.survey_name, rating, comments };
    }, { maxWait: 10_000, timeout: 30_000, isolationLevel: 'Serializable' });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

crmRouter.post('/conversations/:id/assign', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_conversation', String(req.params.id));
    const company = activeCompanyId(req);
    const existingConversation = await prisma.crm_conversation.findFirst({
      where: { id: req.params.id, company_id: company },
      select: { id: true },
    });
    if (!existingConversation) throw new NotFoundError('Conversation');
    const assignedUserId = String(req.body.assigned_user_id ?? '').trim();
    if (!assignedUserId) throw new ValidationError('assigned_user_id wajib diisi.');
    const user = await prisma.iam_user.findFirst({
      where: { id: assignedUserId, tenant_id: req.tenantId ?? undefined, status: 'ACTIVE', is_active: true },
      select: { id: true },
    });
    if (!user) throw new ValidationError('PIC CRM tidak ditemukan atau tidak aktif dalam tenant ini.');
    const assignments = await prisma.iam_user_role.findMany({
      where: { user_id: user.id, tenant_id: req.tenantId ?? undefined, company_id: company },
      select: { role_id: true },
    });
    const roleIds = assignments.flatMap((assignment) => assignment.role_id ? [assignment.role_id] : []);
    const eligible = roleIds.length ? await prisma.iam_role.count({
      where: { id: { in: roleIds }, role_code: { in: [RoleCode.CRM_LEAD, RoleCode.SALES, RoleCode.PROJECT_MANAGER] } },
    }) : 0;
    if (!eligible) throw new ValidationError('PIC harus memiliki role CRM Lead, Sales, atau Project Manager pada company aktif.');
    const update = await prisma.crm_conversation.updateMany({
      where: { id: req.params.id, company_id: company },
      data: { assigned_user_id: user.id },
    });
    if (!update.count) throw new NotFoundError('Conversation');
    res.json({ id: req.params.id, assigned_user_id: user.id });
  } catch (error) { next(error); }
});

crmRouter.post('/conversations/:id/decision', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_conversation', String(req.params.id));
    const company = activeCompanyId(req);
    const decision = String(req.body.decision ?? '').trim().toUpperCase();
    if (!['IGNORE', 'REOPEN'].includes(decision)) throw new ValidationError('decision harus IGNORE atau REOPEN.');
    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM crm_conversation WHERE id = ${req.params.id} AND company_id = ${company} FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundError('Conversation');
      const conversation = await tx.crm_conversation.findFirst({ where: { id: req.params.id, company_id: company } });
      if (!conversation) throw new NotFoundError('Conversation');
      if (decision === 'IGNORE' && conversation.inquiry_id) throw new ConflictError('Conversation yang sudah dieskalasi menjadi Inquiry tidak dapat diabaikan.');
      if (decision === 'REOPEN' && conversation.status !== 'IGNORED') throw new ConflictError('Hanya conversation berstatus IGNORED yang dapat dipulihkan.');
      await tx.crm_conversation.update({
        where: { id: conversation.id },
        data: { status: decision === 'IGNORE' ? 'IGNORED' : 'OPEN', closed_at: decision === 'IGNORE' ? new Date() : null },
      });
    }, { maxWait: 5_000, timeout: 15_000 });
    res.json({ id: req.params.id, status: decision === 'IGNORE' ? 'IGNORED' : 'OPEN' });
  } catch (error) { next(error); }
});

crmRouter.post('/conversations/:id/create-inquiry', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_conversation', String(req.params.id));
    const company = activeCompanyId(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM crm_conversation WHERE id = ${req.params.id} AND company_id = ${company} FOR UPDATE
      `;
      const conversation = await tx.crm_conversation.findFirst({ where: { id: req.params.id, company_id: company } });
      if (!conversation) throw new NotFoundError('Conversation');
      if (conversation.inquiry_id) {
        const inquiry = await tx.crm_customer_inquiry.findFirst({ where: { id: conversation.inquiry_id, company_id: company } });
        if (inquiry) return { inquiry, created: false };
      }
      const confirmedCustomer = conversation.customer_party_id
        ? await tx.master_party.findFirst({ where: { id: conversation.customer_party_id, company_id: company, party_type: 'CUSTOMER', status: 'ACTIVE' }, select: { id: true, display_name: true, legal_name: true } })
        : null;
      const confirmedContact = confirmedCustomer ? await tx.master_contact.findFirst({
        where: { company_id: company, party_id: confirmedCustomer.id },
        orderBy: [{ primary_contact: 'desc' }, { created_at: 'asc' }],
        select: { id: true, email: true },
      }) : null;
      const messages = await tx.crm_message.findMany({
        where: { conversation_id: conversation.id, company_id: company },
        orderBy: [{ received_at: 'desc' }, { sent_at: 'desc' }],
        take: 20,
      });
      const description = messages.reverse().map((message) => `${message.direction === 'INBOUND' ? 'Customer' : 'CS'}: ${message.message_text}`).join('\n');
      const now = new Date();
      const inquiry = await tx.crm_customer_inquiry.create({
        data: {
          id: crypto.randomUUID(),
          tenant_id: conversation.tenant_id ?? req.tenantId,
          company_id: company,
          created_by_id: req.user?.id,
          customer_party_id: confirmedCustomer?.id ?? null,
          contact_id: confirmedContact?.id ?? null,
          owner_user_id: conversation.assigned_user_id ?? req.user?.id,
          inquiry_number: `INQ-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          source_channel: 'INTERNAL_PIPELINE',
          subject: conversation.subject || 'Inquiry dari Customer Inbox',
          description: description || `Dibuat dari conversation ${conversation.id}.`,
          customer_name: confirmedCustomer?.display_name || confirmedCustomer?.legal_name || conversation.subject || 'Belum teridentifikasi',
          customer_email: confirmedContact?.email ?? '',
          origin_domain: conversation.origin_domain ?? null,
          status: 'NEW',
          created_at: now,
          updated_at: now,
        },
      });
      await tx.crm_conversation.update({ where: { id: conversation.id }, data: { inquiry_id: inquiry.id, status: 'ESCALATED', closed_at: null } });
      return { inquiry, created: true };
    }, { maxWait: 5_000, timeout: 20_000, isolationLevel: 'Serializable' });
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) { next(error); }
});

// =============================================================================
// DELEGASI / ASSIGN LEAD & OPPORTUNITY (SPV / GM / ADMIN / CRM LEAD)
// =============================================================================

async function handleAssignCrmRecord(
  req: Request,
  res: Response,
  next: NextFunction,
  recordType: 'INQUIRY' | 'OPPORTUNITY',
) {
  try {
    const companyId = activeCompanyId(req);
    const roleLevel = String(req.user?.role_level ?? 'STAFF').toUpperCase();
    const userRoles = (req.user?.roles ?? []).map((r) => String(r).toUpperCase());
    const canDelegate =
      roleLevel === 'GM' ||
      roleLevel === 'SPV' ||
      isSuperAdmin(req.user?.roles ?? []) ||
      userRoles.some((r) => ['COMPANY_ADMIN', 'DIRECTOR', 'CRM_LEAD', 'OPERATIONAL_MANAGER', 'PROJECT_MANAGER'].includes(r));

    if (!canDelegate) {
      throw new ForbiddenError('Hanya Supervisor (SPV), General Manager (GM), atau CRM Lead yang dapat mendelegasikan PIC Sales.');
    }

    const ownerUserId = req.body.owner_user_id ? String(req.body.owner_user_id).trim() : null;
    const departmentId = req.body.department_id !== undefined
      ? (req.body.department_id ? String(req.body.department_id).trim() : null)
      : undefined;

    if (!ownerUserId && departmentId === undefined) {
      throw new ValidationError('Pilih PIC Sales (owner_user_id) atau Departemen tujuan delegasi.');
    }

    let resolvedDeptId = departmentId;
    if (ownerUserId) {
      const targetUser = await prisma.iam_user.findFirst({
        where: {
          id: ownerUserId,
          is_active: true,
          ...(req.tenantId ? { tenant_id: req.tenantId } : {}),
        },
        select: { id: true, full_name: true, email: true, department_id: true },
      });
      const targetCompanyRole = targetUser
        ? await prisma.iam_user_role.findFirst({
            where: { user_id: targetUser.id, company_id: companyId },
            select: { id: true },
          })
        : null;
      if (!targetUser || !targetCompanyRole) {
        throw new ValidationError('User PIC Sales tidak ditemukan atau tidak terdaftar pada company aktif.');
      }
      if (resolvedDeptId === undefined && targetUser.department_id) {
        resolvedDeptId = targetUser.department_id;
      }
    }

    if (recordType === 'INQUIRY') {
      const existing = await prisma.crm_customer_inquiry.findFirst({
        where: { id: req.params.id, company_id: companyId },
      });
      if (!existing) throw new NotFoundError('Customer Inquiry / Lead');

      const updated = await prisma.crm_customer_inquiry.update({
        where: { id: existing.id },
        data: {
          ...(ownerUserId ? { owner_user_id: ownerUserId } : {}),
          ...(resolvedDeptId !== undefined ? { department_id: resolvedDeptId } : {}),
        },
      });
      res.json({ success: true, data: updated, ...updated });
      return;
    }

    const existingOpp = await prisma.crm_opportunity.findFirst({
      where: { id: req.params.id, company_id: companyId },
    });
    if (!existingOpp) throw new NotFoundError('Sales Opportunity');

    const updatedOpp = await prisma.crm_opportunity.update({
      where: { id: existingOpp.id },
      data: {
        ...(ownerUserId ? { owner_user_id: ownerUserId } : {}),
        ...(resolvedDeptId !== undefined ? { department_id: resolvedDeptId } : {}),
      },
    });
    res.json({ success: true, data: updatedOpp, ...updatedOpp });
  } catch (error) {
    next(error);
  }
}

crmRouter.post('/customer-inquiries/:id/assign', (req, res, next) => handleAssignCrmRecord(req, res, next, 'INQUIRY'));
crmRouter.patch('/customer-inquiries/:id/assign', (req, res, next) => handleAssignCrmRecord(req, res, next, 'INQUIRY'));
crmRouter.post('/opportunities/:id/assign', (req, res, next) => handleAssignCrmRecord(req, res, next, 'OPPORTUNITY'));
crmRouter.patch('/opportunities/:id/assign', (req, res, next) => handleAssignCrmRecord(req, res, next, 'OPPORTUNITY'));

// =============================================================================
// CRUD VIEWSETS
// =============================================================================

/**
 * Deletes a CRM lead only when it is not part of a converted sales opportunity.
 * Customer master data and conversation history are shared records, so they
 * are retained and detached; inquiry-only requirements and unused estimates
 * are removed atomically with the lead.
 */
crmRouter.delete('/customer-inquiries/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const roles = req.user?.roles ?? [];
    const activeRoleCode = String(req.user?.active_role_code ?? '').trim().toUpperCase().replace(/^ROLE-/, '');
    const hasAssignedGlobalDelete = (req.user?.module_assignments ?? []).some((assignment: any) =>
      isUsableModuleAssignment(assignment, 'CRM')
      && (
        Number(assignment.tier_level) === 1
        || (String(assignment.data_scope || '').trim().toUpperCase() === 'ALL' && hasModuleAssignmentCapability(assignment, 'DELETE'))
      ),
    );
    const canDeleteAnyLead = isCompanyAdmin(roles) || isSuperAdmin(roles)
      || activeRoleCode === RoleCode.CRM_LEAD || hasAssignedGlobalDelete;
    if (!canDeleteAnyLead && activeRoleCode !== RoleCode.SALES && !isActiveSales(req)) {
      throw new ForbiddenError('Lead hanya dapat dihapus oleh pembuatnya, CRM Lead, atau Company Admin.');
    }

    const companyId = activeCompanyId(req);
    const inquiryId = String(req.params.id);
    await prisma.$transaction(async (tx) => {
      const inquiry = await tx.crm_customer_inquiry.findFirst({
        where: { id: inquiryId, company_id: companyId },
      });
      if (!inquiry) throw new NotFoundError('Lead / Inquiry');
      if (!canDeleteAnyLead) assertSalesOwnsRecord(req, inquiry);

      const opportunityConditions: Array<Record<string, string>> = [
        { source_inquiry_id: inquiry.id },
      ];
      if (inquiry.opportunity_id) opportunityConditions.push({ id: inquiry.opportunity_id });
      const linkedOpportunity = await tx.crm_opportunity.findFirst({
        where: { company_id: companyId, OR: opportunityConditions },
        select: { id: true, opportunity_name: true },
      });
      if (linkedOpportunity) {
        throw new ConflictError(`Lead tidak dapat dihapus karena sudah terhubung ke Opportunity "${linkedOpportunity.opportunity_name}". Hapus atau tutup relasi Opportunity melalui alur Sales terlebih dahulu.`);
      }

      const estimates = await tx.crm_cost_estimate.findMany({
        where: { company_id: companyId, inquiry_id: inquiry.id },
        select: { id: true, status: true },
      });
      const estimateIds = estimates.map((estimate) => estimate.id);
      if (estimates.some((estimate) => String(estimate.status).toUpperCase() === 'QUOTED')) {
        throw new ConflictError('Lead tidak dapat dihapus karena estimasinya sudah menjadi penawaran. Riwayat penawaran harus tetap terjaga.');
      }
      if (estimateIds.length) {
        const quotationVersion = await tx.crm_quotation_version.findFirst({
          where: { company_id: companyId, estimate_id: { in: estimateIds } },
          select: { id: true },
        });
        if (quotationVersion) {
          throw new ConflictError('Lead tidak dapat dihapus karena estimasinya sudah memiliki versi quotation. Riwayat penawaran harus tetap terjaga.');
        }
        await tx.crm_cost_estimate_line.deleteMany({
          where: { company_id: companyId, estimate_id: { in: estimateIds } },
        });
        await tx.crm_cost_estimate.deleteMany({
          where: { company_id: companyId, id: { in: estimateIds } },
        });
      }

      await tx.crm_inquiry_requirement.deleteMany({
        where: { company_id: companyId, inquiry_id: inquiry.id },
      });
      // Preserve message and audit history, but remove the reference to the deleted lead.
      await tx.crm_conversation.updateMany({
        where: { company_id: companyId, inquiry_id: inquiry.id },
        data: { inquiry_id: null },
      });
      await tx.crm_workflow_event.updateMany({
        where: { company_id: companyId, inquiry_id: inquiry.id },
        data: { inquiry_id: null },
      });
      await tx.crm_customer_inquiry.delete({ where: { id: inquiry.id } });
    }, { maxWait: 5_000, timeout: 20_000, isolationLevel: 'Serializable' });

    res.json({
      success: true,
      detail: 'Lead dihapus. Data customer dan riwayat percakapan dipertahankan; spesifikasi dan estimasi yang belum menjadi penawaran ikut dibersihkan.',
    });
  } catch (error) { next(error); }
});

crmRouter.use('/customer-inquiries', createCrmCrudRouter({
  modelName: 'crm_customer_inquiry', searchFields: ['inquiry_number', 'subject', 'customer_name'],
  beforeCreate: async (req, data) => ({
    ...data,
    department_id: data.department_id ?? req.user?.department_id ?? null,
    owner_user_id: data.owner_user_id ?? req.user?.id ?? null,
  }),
  beforeUpdate: async (_req, data, existing) => {
    if (data.status && String(data.status).toUpperCase() !== String(existing.status || '').toUpperCase()) {
      throw new ValidationError('Gunakan aksi status Lead untuk memperbarui tahapan kontak.');
    }
    if (data.customer_party_id !== undefined || data.contact_id !== undefined) {
      throw new ValidationError('Gunakan aksi Hubungkan Customer agar relasi customer dan PIC divalidasi bersama.');
    }
    return data;
  },
}));
crmRouter.use('/inquiry-requirements', createCrmCrudRouter({ modelName: 'crm_inquiry_requirement', searchFields: ['description'] }));
crmRouter.use('/cost-estimates', createCrmCrudRouter({
  modelName: 'crm_cost_estimate',
  searchFields: ['estimate_number'],
  beforeUpdate: async (req, data, existing) => {
    if (!isCrmTier1(req) && String(existing.status || '').toUpperCase() === 'QUOTED') {
      throw new ConflictError('Estimate yang sudah menjadi quotation tidak dapat diubah. Buat revisi baru.');
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    const version = await prisma.crm_quotation_version.findFirst({ where: { estimate_id: existing.id, company_id: existing.company_id }, select: { id: true } });
    if (version && !isCrmTier1(req)) {
      throw new ConflictError('Estimasi biaya ini sudah digunakan pada quotation, jadi tidak dapat dihapus. Jika nilainya perlu diubah, buat revisi estimasi baru agar riwayat penawaran tetap tercatat.');
    }
    if (version) {
      await prisma.crm_quotation_version.deleteMany({ where: { estimate_id: existing.id, company_id: existing.company_id } });
    }
    await prisma.crm_cost_estimate_line.deleteMany({ where: { estimate_id: existing.id, company_id: existing.company_id } });
  },
}));
crmRouter.use('/cost-estimate-lines', createCrmCrudRouter({
  modelName: 'crm_cost_estimate_line',
  searchFields: ['description', 'cost_element'],
  beforeCreate: async (req, data) => {
    const companyId = activeCompanyId(req);
    const estimate = await prisma.crm_cost_estimate.findFirst({ where: { id: data.estimate_id, company_id: companyId } });
    if (!estimate) throw new NotFoundError('CostEstimate');
    if (String(estimate.status || '').toUpperCase() !== 'DRAFT') throw new ConflictError('Baris biaya hanya dapat diubah saat estimate berstatus DRAFT.');
    const quantity = Number(data.quantity);
    const unitCost = Number(data.unit_cost);
    const amount = Number(data.amount);
    if (![quantity, unitCost, amount].every(Number.isFinite) || quantity <= 0 || unitCost < 0 || amount < 0) throw new ValidationError('Quantity harus lebih dari nol; biaya dan amount tidak boleh negatif.');
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    const estimate = await prisma.crm_cost_estimate.findFirst({ where: { id: existing.estimate_id, company_id: activeCompanyId(req) } });
    if (!estimate) throw new NotFoundError('CostEstimate');
    if (String(estimate.status || '').toUpperCase() !== 'DRAFT') throw new ConflictError('Baris biaya hanya dapat diubah saat estimate berstatus DRAFT.');
    if (data.estimate_id && data.estimate_id !== existing.estimate_id) throw new ValidationError('Baris biaya tidak dapat dipindahkan ke estimate lain.');
    const quantity = Number(data.quantity ?? existing.quantity);
    const unitCost = Number(data.unit_cost ?? existing.unit_cost);
    const amount = Number(data.amount ?? existing.amount);
    if (![quantity, unitCost, amount].every(Number.isFinite) || quantity <= 0 || unitCost < 0 || amount < 0) throw new ValidationError('Quantity harus lebih dari nol; biaya dan amount tidak boleh negatif.');
    return data;
  },
  beforeDelete: async (req, existing) => {
    const estimate = await prisma.crm_cost_estimate.findFirst({ where: { id: existing.estimate_id, company_id: activeCompanyId(req) } });
    if (!estimate) throw new NotFoundError('CostEstimate');
    if (String(estimate.status || '').toUpperCase() !== 'DRAFT') throw new ConflictError('Baris biaya hanya dapat dihapus saat estimate berstatus DRAFT.');
  },
}));
crmRouter.post('/opportunities/:id/stage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_opportunity', String(req.params.id));
    const companyId = activeCompanyId(req);
    const existingOpportunity = await prisma.crm_opportunity.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!existingOpportunity) throw new NotFoundError('Opportunity');
    const stage = normalizeCrmStage(req.body.stage);
    if (!CRM_OPEN_STAGES.includes(stage as any)) throw new ValidationError('Gunakan tindakan Menang/Kalah untuk menutup Opportunity.');
    const nextFollowUpAt = req.body.next_follow_up_at ? new Date(req.body.next_follow_up_at) : null;
    if (stage === 'FOLLOW_UP' && (!nextFollowUpAt || Number.isNaN(nextFollowUpAt.getTime()))) {
      throw new ValidationError('Pilih tanggal tindak lanjut yang valid.');
    }
    const reason = String(req.body.reason ?? '').trim();
    if (reason.length > 5000 || (stage === 'FOLLOW_UP' && !reason)) throw new ValidationError('Isi alasan tindak lanjut maksimal 5.000 karakter.');
    const sourceStage = req.body.source_stage != null ? String(req.body.source_stage) : null;
    const rawPosition = req.body.position !== undefined && req.body.position !== null ? Number(req.body.position) : null;
    const position = rawPosition !== null && Number.isFinite(rawPosition) && rawPosition >= 0 ? Math.floor(rawPosition) : null;
    const expectedUpdatedAt = req.body.expected_updated_at != null ? String(req.body.expected_updated_at) : null;
    const result = await prisma.$transaction((tx) => moveOpportunityStage(tx, {
      opportunityId: req.params.id, companyId: activeCompanyId(req), stage: stage as any,
      actorId: req.user?.id, reason, nextFollowUpAt, sourceStage, position, expectedUpdatedAt,
    }));
    res.json(result);
  } catch (error) { next(error); }
});

crmRouter.patch('/opportunities/:id/stage-details', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_opportunity', String(req.params.id));
    const companyId = activeCompanyId(req);
    const opportunity = await prisma.crm_opportunity.findFirst({
      where: { id: String(req.params.id), company_id: companyId },
    });
    if (!opportunity) throw new NotFoundError('Opportunity');

    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      if (opportunity.customer_party_id && (req.body.company_name !== undefined || req.body.industry !== undefined || req.body.website !== undefined || req.body.address !== undefined)) {
        const nextCompName = String(req.body.company_name ?? '').trim();
        await tx.master_party.updateMany({
          where: { id: opportunity.customer_party_id, company_id: companyId },
          data: {
            ...(nextCompName ? { display_name: nextCompName, legal_name: nextCompName } : {}),
            ...(req.body.industry !== undefined ? { industry: String(req.body.industry ?? '').trim() || null } : {}),
            ...(req.body.website !== undefined ? { website: String(req.body.website ?? '').trim() || null } : {}),
            ...(req.body.address !== undefined ? { city: String(req.body.address ?? '').trim() || null } : {}),
            updated_at: now,
          },
        });
      }

      if (req.body.contact_id && (req.body.contact_name !== undefined || req.body.job_title !== undefined || req.body.contact_phone !== undefined || req.body.contact_email !== undefined)) {
        await tx.master_contact.updateMany({
          where: { id: String(req.body.contact_id), company_id: companyId },
          data: {
            ...(req.body.contact_name !== undefined && String(req.body.contact_name ?? '').trim() ? { contact_name: String(req.body.contact_name).trim() } : {}),
            ...(req.body.job_title !== undefined ? { job_title: String(req.body.job_title ?? '').trim() } : {}),
            ...(req.body.contact_phone !== undefined ? { phone: String(req.body.contact_phone ?? '').trim() } : {}),
            ...(req.body.contact_email !== undefined ? { email: String(req.body.contact_email ?? '').trim().toLowerCase() } : {}),
            updated_at: now,
          },
        });
      }

      if (opportunity.source_inquiry_id && (req.body.project_type !== undefined || req.body.interested_service !== undefined || req.body.lead_source !== undefined)) {
        await tx.crm_customer_inquiry.updateMany({
          where: { id: opportunity.source_inquiry_id, company_id: companyId },
          data: {
            ...(req.body.project_type !== undefined && String(req.body.project_type ?? '').trim() ? { subject: String(req.body.project_type).trim() } : {}),
            ...(req.body.interested_service !== undefined ? { interested_service: String(req.body.interested_service ?? '').trim() || null } : {}),
            ...(req.body.lead_source !== undefined ? { lead_source: String(req.body.lead_source ?? '').trim() || null } : {}),
            updated_at: now,
          },
        });
      }

      const oppName = req.body.opportunity_name !== undefined && String(req.body.opportunity_name ?? '').trim()
        ? String(req.body.opportunity_name).trim()
        : opportunity.opportunity_name;
      const expectedAmount = req.body.expected_amount !== undefined && req.body.expected_amount !== null && req.body.expected_amount !== ''
        ? Number(req.body.expected_amount)
        : opportunity.expected_amount;
      const expectedCloseDate = req.body.expected_close_date !== undefined
        ? (req.body.expected_close_date ? new Date(req.body.expected_close_date) : null)
        : opportunity.expected_close_date;
      const nextFollowUpAt = req.body.next_follow_up_at !== undefined
        ? (req.body.next_follow_up_at ? new Date(req.body.next_follow_up_at) : null)
        : opportunity.next_follow_up_at;
      const followUpReason = req.body.follow_up_reason !== undefined
        ? String(req.body.follow_up_reason ?? '')
        : opportunity.follow_up_reason;
      const lostReason = req.body.lost_reason !== undefined
        ? String(req.body.lost_reason ?? '')
        : opportunity.lost_reason;
      const lostReasonDetail = req.body.lost_reason_detail !== undefined
        ? String(req.body.lost_reason_detail ?? '')
        : opportunity.lost_reason_detail;
      const brandId = req.body.brand_id !== undefined
        ? (String(req.body.brand_id ?? '').trim() || null)
        : (opportunity as any).brand_id;

      return tx.crm_opportunity.update({
        where: { id: opportunity.id },
        data: {
          opportunity_name: oppName,
          expected_amount: expectedAmount,
          expected_close_date: expectedCloseDate && Number.isFinite(expectedCloseDate.getTime()) ? expectedCloseDate : null,
          next_follow_up_at: nextFollowUpAt && Number.isFinite(nextFollowUpAt.getTime()) ? nextFollowUpAt : null,
          follow_up_reason: followUpReason,
          lost_reason: lostReason,
          lost_reason_detail: lostReasonDetail,
          brand_id: brandId,
          updated_at: now,
        },
      });
    });

    res.json({ success: true, data: updated });
  } catch (error) { next(error); }
});

crmRouter.post('/opportunities/:id/mark-lost', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'crm_opportunity', String(req.params.id));
    const companyId = activeCompanyId(req);
    const existingOpportunity = await prisma.crm_opportunity.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!existingOpportunity) throw new NotFoundError('Opportunity');
    const reason = String(req.body.lost_reason ?? '').trim().toUpperCase();
    const allowed = ['PRICE_TOO_HIGH', 'LOST_FEATURES', 'BUDGET_CANCELLED', 'COMPETITOR', 'NO_RESPONSE', 'OTHER'];
    if (!allowed.includes(reason)) throw new ValidationError('Pilih alasan deal kalah yang tersedia.');
    const detail = String(req.body.lost_reason_detail ?? '').trim();
    if (detail.length > 2000) throw new ValidationError('Catatan alasan kalah maksimal 2.000 karakter.');
    if (reason === 'OTHER' && !detail) throw new ValidationError('Jelaskan alasan lain untuk deal kalah.');
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_opportunity WHERE id = ${req.params.id} AND company_id = ${companyId} FOR UPDATE`;
      const opportunity = await tx.crm_opportunity.findFirst({ where: { id: req.params.id, company_id: companyId } });
      if (!opportunity) throw new NotFoundError('Opportunity');
      const status = String(opportunity.status || '').toUpperCase();
      const stage = String(opportunity.pipeline_stage || '').toUpperCase();
      if (['WON', 'CLOSED_WON'].includes(status) || ['WON', 'CLOSED_WON'].includes(stage)) {
        throw new ConflictError('Opportunity yang sudah menang tidak dapat ditandai kalah.');
      }
      if (['LOST', 'CLOSED_LOST', 'CANCELLED', 'CANCEL', 'BATAL'].includes(status) || ['LOST', 'CLOSED_LOST', 'CANCELLED', 'CANCEL', 'BATAL'].includes(stage)) {
        throw new ConflictError('Opportunity ini sudah ditutup.');
      }

      const quotations = await tx.sales_quotation.findMany({
        where: { opportunity_id: opportunity.id, company_id: companyId },
        select: { id: true, status: true },
      });
      const orders = quotations.length
        ? await tx.sales_order.findMany({ where: { quotation_id: { in: quotations.map((quotation) => quotation.id) }, company_id: companyId }, select: { id: true } })
        : [];
      if (orders.length) throw new ConflictError('Opportunity sudah memiliki Sales Order dan tidak dapat ditandai kalah.');

      const hasConvertedQuotation = quotations.some(
        (quotation) => String(quotation.status || '').toUpperCase() === 'CONVERTED',
      );
      if (hasConvertedQuotation) {
        throw new ConflictError('Opportunity memiliki quotation yang sudah dikonversi dan tidak dapat ditandai kalah.');
      }

      const cancellableQuotationIds = quotations
        .filter((quotation) => ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED'].includes(String(quotation.status || '').toUpperCase()))
        .map((quotation) => quotation.id);
      if (cancellableQuotationIds.length) {
        await tx.sales_quotation.updateMany({
          where: { id: { in: cancellableQuotationIds }, company_id: companyId },
          data: { status: 'CANCELLED' },
        });
      }

      const now = new Date();
      const [fromStage, toStage] = await Promise.all([
        opportunity.stage_id ? tx.crm_pipeline_stage.findFirst({ where: { id: opportunity.stage_id, company_id: companyId }, select: { id: true } }) : null,
        tx.crm_pipeline_stage.findFirst({ where: { stage_code: 'LOST', company_id: companyId }, select: { id: true } }),
      ]);
      const result = await tx.crm_opportunity.update({
        where: { id: opportunity.id },
        data: {
          lost_reason: reason,
          lost_reason_detail: detail,
          status: 'LOST',
          pipeline_stage: 'LOST',
          ...(toStage?.id ? { stage_id: toStage.id } : {}),
          probability_percent: 0,
          closed_at: now,
        },
      });
      await tx.crm_opportunity_stage_history.create({
        data: {
          id: crypto.randomUUID(),
          tenant_id: opportunity.tenant_id,
          company_id: companyId,
          opportunity_id: opportunity.id,
          from_stage_id: fromStage?.id ?? null,
          to_stage_id: toStage?.id ?? null,
          changed_by: req.user?.id ?? null,
          changed_at: now,
          change_reason: detail ? `${reason}: ${detail}` : reason,
        },
      });
      return result;
    });
    res.json(updated);
  } catch (error) { next(error); }
});
crmRouter.use('/opportunities', createCrmCrudRouter({
  modelName: 'crm_opportunity',
  searchFields: ['opportunity_name', 'pipeline_stage'],
  beforeCreate: async (req, data) => {
    const validated = await validateOpportunityCustomer(req, data);
    const parsedCloseDate = validated.expected_close_date ? new Date(validated.expected_close_date) : null;
    const parsedFollowUp = validated.next_follow_up_at ? new Date(validated.next_follow_up_at) : null;
    return {
      ...validated,
      department_id: validated.department_id || req.user?.department_id || null,
      owner_user_id: validated.owner_user_id || req.user?.id || null,
      expected_close_date: parsedCloseDate && Number.isFinite(parsedCloseDate.getTime()) ? parsedCloseDate : null,
      next_follow_up_at: parsedFollowUp && Number.isFinite(parsedFollowUp.getTime()) ? parsedFollowUp : null,
      follow_up_reason: typeof validated.follow_up_reason === 'string' ? validated.follow_up_reason : '',
    };
  },
  beforeUpdate: async (req, data, existing) => {
    if (data.pipeline_stage && String(data.pipeline_stage).toUpperCase() !== String(existing.pipeline_stage || '').toUpperCase()) {
      throw new ValidationError('Gunakan aksi tahap Opportunity untuk menjaga riwayat pipeline.');
    }
    if (data.status && String(data.status).toUpperCase() !== String(existing.status || '').toUpperCase()) {
      throw new ValidationError('Status terminal Opportunity hanya dapat diubah melalui aksi workflow.');
    }
    return validateOpportunityCustomer(req, data, existing);
  },
  beforeDelete: async (req, existing) => {
    const isClosed = ['WON', 'CLOSED_WON', 'LOST', 'CLOSED_LOST'].includes(String(existing.status || '').toUpperCase())
      || ['WON', 'CLOSED_WON', 'LOST', 'CLOSED_LOST'].includes(String(existing.pipeline_stage || '').toUpperCase());
    if (isClosed && !isCrmTier1(req)) {
      throw new ConflictError('Opportunity yang sudah ditutup tidak dapat dihapus.');
    }
    const linkedContract = await prisma.sales_contract.findFirst({ where: { opportunity_id: existing.id, company_id: existing.company_id }, select: { id: true } });
    if (linkedContract) {
      throw new ConflictError('Opportunity tidak dapat dihapus karena sudah terhubung ke Contract.');
    }
    const oppQuotations = await prisma.sales_quotation.findMany({ where: { opportunity_id: existing.id, company_id: existing.company_id }, select: { id: true } });
    const oppQuotationIds = oppQuotations.map((q) => q.id);
    if (oppQuotationIds.length) {
      const linkedOrder = await prisma.sales_order.findFirst({ where: { quotation_id: { in: oppQuotationIds }, company_id: existing.company_id }, select: { id: true } });
      if (linkedOrder) {
        throw new ConflictError('Opportunity tidak dapat dihapus karena quotation-nya sudah terhubung ke Sales Order.');
      }
    }
    await prisma.crm_activity.deleteMany({ where: { opportunity_id: existing.id, company_id: existing.company_id } });
    await prisma.crm_opportunity_product.deleteMany({ where: { opportunity_id: existing.id, company_id: existing.company_id } });
    await prisma.crm_opportunity_stage_history.deleteMany({ where: { opportunity_id: existing.id, company_id: existing.company_id } });
    await prisma.crm_executive_approval.deleteMany({ where: { opportunity_id: existing.id, company_id: existing.company_id } });
    await prisma.crm_customer_inquiry.updateMany({ where: { opportunity_id: existing.id, company_id: existing.company_id }, data: { opportunity_id: null } });
    await prisma.crm_cost_estimate.updateMany({ where: { opportunity_id: existing.id, company_id: existing.company_id }, data: { opportunity_id: null } });
    await prisma.sales_quotation.updateMany({ where: { opportunity_id: existing.id, company_id: existing.company_id }, data: { opportunity_id: null } });
  },
}));
crmRouter.use('/opportunity-products', createCrmCrudRouter({
  modelName: 'crm_opportunity_product',
  beforeCreate: async (req, data) => {
    const oppId = String(data?.opportunity_id || '').trim();
    if (!oppId) throw new ValidationError('opportunity_id wajib diisi.');
    const opp = await prisma.crm_opportunity.findFirst({
      where: { id: oppId, company_id: activeCompanyId(req) },
      select: { id: true },
    });
    if (!opp) throw new NotFoundError('Opportunity');
    await assertSalesOwnsModelRecord(req, 'crm_opportunity', oppId);
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    const oppId = String(existing?.opportunity_id || '').trim();
    if (oppId) {
      const opp = await prisma.crm_opportunity.findFirst({
        where: { id: oppId, company_id: activeCompanyId(req) },
        select: { id: true },
      });
      if (!opp) throw new NotFoundError('Opportunity');
      await assertSalesOwnsModelRecord(req, 'crm_opportunity', oppId);
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    const oppId = String(existing?.opportunity_id || '').trim();
    if (oppId) {
      const opp = await prisma.crm_opportunity.findFirst({
        where: { id: oppId, company_id: activeCompanyId(req) },
        select: { id: true },
      });
      if (!opp) throw new NotFoundError('Opportunity');
      await assertSalesOwnsModelRecord(req, 'crm_opportunity', oppId);
    }
  },
}));
crmRouter.use('/activities', createCrmCrudRouter({ modelName: 'crm_activity', searchFields: ['subject', 'activity_type'],
  beforeCreate: async (req, data) => {
    if (data.meeting_minutes_id) {
      const minutes = await prisma.request_meeting_minutes.findFirst({ where: { id: String(data.meeting_minutes_id), company_id: activeCompanyId(req) }, select: { id: true } });
      if (!minutes) throw new ValidationError('Notulensi tidak ditemukan pada company aktif.');
    }
    return data;
  },
  beforeUpdate: async (req, data) => {
    if (data.meeting_minutes_id) {
      const minutes = await prisma.request_meeting_minutes.findFirst({ where: { id: String(data.meeting_minutes_id), company_id: activeCompanyId(req) }, select: { id: true } });
      if (!minutes) throw new ValidationError('Notulensi tidak ditemukan pada company aktif.');
    }
    return data;
  },
}));
const requireCrmPipelineConfigWrite = (req: Request, res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) return next();
  return requireActiveRole(RoleCode.DIRECTOR, RoleCode.CRM_LEAD, RoleCode.COMPANY_ADMIN)(req, res, next);
};

crmRouter.use('/pipelines', requireCrmPipelineConfigWrite, createCrmCrudRouter({ modelName: 'crm_pipeline', searchFields: ['pipeline_name', 'pipeline_code'] }));
crmRouter.use('/pipeline-stages', requireCrmPipelineConfigWrite, createCrmCrudRouter({ modelName: 'crm_pipeline_stage', searchFields: ['stage_name', 'stage_code'] }));
crmRouter.use('/opportunity-stage-histories', createCrmCrudRouter({ modelName: 'crm_opportunity_stage_history', readOnly: true }));
// Decisions must go through the Director-only commands above. Data Explorer
// may inspect approval rows but must not mutate them through generic CRUD.
crmRouter.use('/executive-approvals', createCrmCrudRouter({ modelName: 'crm_executive_approval', readOnly: true }));
crmRouter.use('/credit-status-snapshots', createCrmCrudRouter({ modelName: 'crm_credit_status_snapshot', readOnly: true }));
crmRouter.use('/channel-accounts', createCrmCrudRouter({ modelName: 'crm_channel_account' }));
crmRouter.use('/conversations', createCrmCrudRouter({ modelName: 'crm_conversation' }));
crmRouter.use('/conversation-participants', createCrmCrudRouter({ modelName: 'crm_conversation_participant' }));
crmRouter.use('/messages', createCrmCrudRouter({ modelName: 'crm_message' }));
crmRouter.use('/message-attachments', createCrmCrudRouter({ modelName: 'crm_message_attachment' }));
crmRouter.use('/message-delivery-statuses', createCrmCrudRouter({ modelName: 'crm_message_delivery_status' }));
crmRouter.post('/feedbacks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.tenantId || !req.user?.id) throw new ForbiddenError('Tenant dan user context wajib tersedia.');
    const company = activeCompanyId(req);
    const partyId = String(req.body.customer_party_id ?? req.body.customer_party ?? '').trim();
    const rating = Number(req.body.rating_value ?? req.body.rating_score);
    const feedbackText = typeof req.body.feedback_text === 'string' ? req.body.feedback_text.trim() : '';
    const feedbackType = typeof req.body.feedback_type === 'string' ? req.body.feedback_type.trim() : 'CUSTOMER_REVIEW';
    if (!/^[0-9a-f-]{36}$/i.test(partyId)) throw new ValidationError('Pilih customer yang valid.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ValidationError('Rating harus bernilai 1 sampai 5.');
    if (!feedbackText || feedbackText.length > 2000) throw new ValidationError('Catatan feedback wajib diisi dan maksimal 2.000 karakter.');
    if (!feedbackType || feedbackType.length > 60) throw new ValidationError('Tipe feedback tidak valid.');
    const party = await prisma.master_party.findFirst({
      where: { id: partyId, tenant_id: req.tenantId, company_id: company, party_type: 'CUSTOMER', status: 'ACTIVE' },
      select: { id: true },
    });
    if (!party) throw new ValidationError('Customer harus aktif dan terdaftar pada company yang dipilih.');
    const originDomain = typeof req.body.origin_domain === 'string' && req.body.origin_domain.trim() ? req.body.origin_domain.trim() : null;
    const feedback = await prisma.crm_feedback.create({
      data: {
        id: crypto.randomUUID(), tenant_id: req.tenantId, company_id: company, created_by_id: req.user.id,
        customer_party_id: party.id, feedback_type: feedbackType, rating_value: rating,
        feedback_text: feedbackText, submitted_at: new Date(), status: 'SUBMITTED', origin_domain: originDomain,
      },
    });
    res.status(201).json(feedback);
  } catch (error) { next(error); }
});
crmRouter.use('/feedbacks', createCrmCrudRouter({ modelName: 'crm_feedback', searchFields: ['subject', 'feedback_text'] }));
crmRouter.use('/surveys', createCrmCrudRouter({ modelName: 'crm_survey', searchFields: ['title'] }));
crmRouter.use('/survey-questions', createCrmCrudRouter({ modelName: 'crm_survey_question' }));
crmRouter.use('/survey-responses', createCrmCrudRouter({ modelName: 'crm_survey_response' }));
crmRouter.use('/survey-answers', createCrmCrudRouter({ modelName: 'crm_survey_answer' }));
crmRouter.use('/quotation-versions', createCrmCrudRouter({ modelName: 'crm_quotation_version' }));
crmRouter.use('/quotation-deliveries', createCrmCrudRouter({ modelName: 'crm_quotation_delivery' }));
crmRouter.use('/workflow-events', createCrmCrudRouter({ modelName: 'crm_workflow_event' }));
crmRouter.use('/customer-feedbacks', createCrmCrudRouter({ modelName: 'crm_customer_feedback' }));
