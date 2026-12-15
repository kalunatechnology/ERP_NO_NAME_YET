/**
 * File: backend-express/src/modules/sales/sales.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the sales domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { createCrudRouter } from '../../utils/crud-factory';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { queueWebhookEvent } from '../crm/crm-outbound-webhook.service';
import { moveOpportunityStage } from '../crm/crm-pipeline.service';
import { isCompanyAdmin, isSuperAdmin, RoleCode } from '../../types/roles';
import { isUsableModuleAssignment } from '../../utils/module-assignments';
import { requireModulePermission, requireModuleTier } from '../../middlewares/rbac.middleware';
import { enforceSoD } from '../../middleware/sod.middleware';
import { isCompanyModuleEnabled } from '../../utils/module-entitlement';

export const salesRouter = Router();

function activeCompanyId(req: Request): string {
  if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses data sales.');
  return req.companyId;
}

const activeSalesRole = (req: Request) => String(req.user?.active_role_code ?? '').trim().toUpperCase().replace(/^ROLE-/, '');
const isCrmTier1 = (req: Request) =>
  isSuperAdmin(req.user?.roles ?? [])
  || isCompanyAdmin(req.user?.roles ?? [])
  || activeSalesRole(req) === RoleCode.CRM_LEAD
  || activeSalesRole(req) === RoleCode.DIRECTOR
  || (req.user?.module_assignments ?? []).some((assignment: any) =>
    ['SALES', 'CRM'].includes(String(assignment.module_code || '').trim().toUpperCase())
    && isUsableModuleAssignment(assignment)
    && Number(assignment.tier_level) === 1,
  );
const isActiveSales = (req: Request) => activeSalesRole(req) === RoleCode.SALES
  || (req.user?.module_assignments ?? []).some((assignment: any) =>
    ['SALES', 'CRM'].includes(String(assignment.module_code || '').trim().toUpperCase())
    && isUsableModuleAssignment(assignment)
    && String(assignment.data_scope || '').trim().toUpperCase() === 'OWN',
  );
const assertSalesOwnsRecord = (req: Request, record: { created_by_id?: string | null } | null | undefined) => {
  if (isActiveSales(req) && record?.created_by_id !== req.user?.id) {
    throw new ForbiddenError('Sales hanya dapat mengubah data yang dibuat sendiri. CRM Lead dapat mengubah seluruh data Sales.');
  }
};
const assertSalesOwnsModelRecord = async (req: Request, modelName: string, id: string) => {
  if (!isActiveSales(req)) return;
  const model = (prisma as any)[modelName];
  const record = await model.findFirst({ where: { id: String(id), company_id: activeCompanyId(req) }, select: { id: true, created_by_id: true } });
  if (!record) throw new NotFoundError(modelName);
  assertSalesOwnsRecord(req, record);
};
const createSalesCrudRouter = (options: Parameters<typeof createCrudRouter>[0]) => createCrudRouter({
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
    const ownerScope = { created_by_id: req.user?.id ?? '__NO_AUTHENTICATED_CREATOR__' };
    return Object.keys(configuredScope).length ? { AND: [configuredScope, ownerScope] } : ownerScope;
  },
});

salesRouter.get('/quotations/with-codes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const quotations = await prisma.sales_quotation.findMany({
      where: { company_id: companyId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    const documentIds = [...new Set(quotations.flatMap((row) => row.document_id ? [row.document_id] : []))];
    const documents = documentIds.length ? await prisma.core_business_document.findMany({
      where: { id: { in: documentIds }, company_id: companyId, document_type: 'SALES_QUOTATION' },
      select: { id: true, document_number: true },
    }) : [];
    const codeByDocumentId = new Map(documents.map((document) => [document.id, document.document_number]));
    res.json(quotations.map((quotation) => ({
      ...quotation,
      quotation_code: quotation.document_id ? codeByDocumentId.get(quotation.document_id) ?? null : null,
      quotation_number: quotation.document_id ? codeByDocumentId.get(quotation.document_id) ?? null : null,
    })));
  } catch (error) { next(error); }
});

// =============================================================================
// QUOTATION ACTIONS
// =============================================================================

/**
 * POST route handler: `/quotations/:id/submit-approval`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_quotation` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post('/quotations/:id/submit-approval', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_quotation', String(req.params.id));
    const companyId = activeCompanyId(req);
    const bypassDirectorApproval = isCrmTier1(req);
    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_quotation WHERE id = ${req.params.id} AND company_id = ${companyId} FOR UPDATE`;
      const quotation = await tx.sales_quotation.findFirst({ where: { id: req.params.id, company_id: companyId } });
      if (!quotation) throw new NotFoundError('Quotation');

      if (!['DRAFT', 'PENDING_APPROVAL'].includes(quotation.status)) {
        throw new ValidationError('Hanya quotation DRAFT yang dapat diajukan untuk approval.');
      }

      const existingApproval = await tx.crm_executive_approval.findFirst({
        where: { quotation_id: quotation.id, company_id: companyId, decision: 'PENDING' },
      });

      const isSelfCreated = Boolean(quotation.created_by_id && req.user?.id && quotation.created_by_id === req.user.id);
      if (bypassDirectorApproval && !isSelfCreated) {
        const approvalRemarks = activeSalesRole(req) === RoleCode.DIRECTOR
          ? 'Disetujui langsung oleh Direktur'
          : 'Disetujui langsung oleh CRM Lead (Tier 1)';
        if (existingApproval) {
          await tx.crm_executive_approval.update({
            where: { id: existingApproval.id },
            data: {
              decision: 'APPROVED',
              approver_user_id: req.user?.id ?? null,
              remarks: approvalRemarks,
              decided_at: now,
            },
          });
        } else {
          await tx.crm_executive_approval.create({
            data: {
              tenant_id: quotation.tenant_id,
              company_id: companyId,
              quotation_id: quotation.id,
              opportunity_id: quotation.opportunity_id,
              requested_by: req.user?.id ?? null,
              approver_user_id: req.user?.id ?? null,
              approval_type: 'SALES_QUOTATION',
              requested_amount: quotation.total_amount,
              decision: 'APPROVED',
              remarks: approvalRemarks,
              requested_at: now,
              decided_at: now,
            },
          });
        }

        const approvedQuotation = await tx.sales_quotation.update({
          where: { id: quotation.id },
          data: { status: 'APPROVED' },
        });
        return { ...approvedQuotation, auto_approved: true };
      }

      if (!existingApproval) {
        await tx.crm_executive_approval.create({
          data: {
            tenant_id: quotation.tenant_id,
            company_id: companyId,
            quotation_id: quotation.id,
            opportunity_id: quotation.opportunity_id,
            requested_by: req.user?.id ?? null,
            approval_type: 'SALES_QUOTATION',
            requested_amount: quotation.total_amount,
            decision: 'PENDING',
            remarks: '',
            requested_at: now,
          },
        });
      }

      if (quotation.status === 'PENDING_APPROVAL') return quotation;
      return tx.sales_quotation.update({
        where: { id: quotation.id },
        data: { status: 'PENDING_APPROVAL' },
      });
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/quotations/:id/send`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_quotation` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post('/quotations/:id/send', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_quotation', String(req.params.id));
    const companyId = activeCompanyId(req);
    const quotation = await prisma.sales_quotation.findFirst({ where: { id: req.params.id, company_id: companyId } });
    if (!quotation) throw new NotFoundError('Quotation');
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_quotation WHERE id = ${quotation.id} AND company_id = ${companyId} FOR UPDATE`;
      const current = await tx.sales_quotation.findFirst({ where: { id: quotation.id, company_id: companyId } });
      if (!current) throw new NotFoundError('Quotation');
      if (!current.opportunity_id) throw new ValidationError('Hubungkan quotation ke opportunity sebelum mengirim penawaran.');
      const opportunity = await tx.crm_opportunity.findFirst({
        where: { id: current.opportunity_id, company_id: companyId },
        select: { id: true, customer_party_id: true, status: true, pipeline_stage: true },
      });
      if (!opportunity?.customer_party_id) throw new ValidationError('Opportunity harus memiliki customer party sebelum quotation dikirim.');
      if (['LOST', 'CLOSED_LOST', 'CANCELLED', 'CANCEL', 'BATAL'].includes(String(opportunity.status || '').toUpperCase())
        || ['LOST', 'CLOSED_LOST', 'CANCELLED', 'CANCEL', 'BATAL'].includes(String(opportunity.pipeline_stage || '').toUpperCase())) {
        throw new ConflictError('Quotation dari Opportunity yang sudah ditutup tidak dapat dikirim.');
      }
      const customer = await tx.master_party.findFirst({
        where: { id: opportunity.customer_party_id, company_id: companyId, party_type: 'CUSTOMER', status: 'ACTIVE' },
        select: { id: true },
      });
      if (!customer) throw new ValidationError('Customer pada opportunity tidak aktif atau bukan milik company ini.');
      const row = current.status === 'SENT' ? current : await tx.sales_quotation.update({
        where: { id: quotation.id }, data: { status: 'SENT' },
      });
      const document = row.document_id ? await tx.core_business_document.findFirst({
        where: { id: row.document_id, company_id: companyId, document_type: 'SALES_QUOTATION' },
        select: { document_number: true },
      }) : null;
      if (current.status !== 'SENT') await queueWebhookEvent(tx, companyId, 'quotation.ready', {
        quotation_id: row.id, quotation_code: document?.document_number ?? null, opportunity_id: row.opportunity_id,
        status: row.status, total_amount: row.total_amount?.toString() ?? null,
        currency_id: row.currency_id, valid_until: row.valid_until?.toISOString() ?? null,
      });
      if (String(opportunity.pipeline_stage || '').toUpperCase() !== 'NEGOTIATION') {
        await moveOpportunityStage(tx, { opportunityId: opportunity.id, companyId, stage: 'PROPOSAL_SENT', actorId: req.user?.id, reason: 'Quotation dikirim ke customer' });
      }
      return row;
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/quotations/:id/customer-decision`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_quotation` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post('/quotations/:id/customer-decision', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_quotation', String(req.params.id));
    const decision = String(req.body.decision ?? '').toUpperCase();
    if (!['ACCEPTED', 'REJECTED'].includes(decision)) {
      throw new ValidationError('Decision must be ACCEPTED or REJECTED.');
    }
    const companyId = activeCompanyId(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_quotation WHERE id = ${req.params.id} AND company_id = ${companyId} FOR UPDATE`;
      const quotation = await tx.sales_quotation.findFirst({
        where: { id: req.params.id, company_id: companyId },
        select: { id: true, status: true, opportunity_id: true },
      });
      if (!quotation) throw new NotFoundError('Quotation');
      if (quotation.status !== 'SENT') throw new ConflictError(`Quotation harus berstatus SENT sebelum diberi keputusan (status saat ini: ${quotation.status}).`);

      if (decision === 'ACCEPTED') {
        if (!quotation.opportunity_id) throw new ValidationError('Quotation harus terhubung ke opportunity sebelum diterima.');
        const opportunity = await tx.crm_opportunity.findFirst({
          where: { id: quotation.opportunity_id, company_id: companyId },
          select: { customer_party_id: true, status: true, pipeline_stage: true },
        });
        if (!opportunity?.customer_party_id) throw new ValidationError('Opportunity harus memiliki customer party sebelum quotation diterima.');
        if (['LOST', 'CLOSED_LOST', 'CANCELLED', 'CANCEL', 'BATAL'].includes(String(opportunity.status || '').toUpperCase())
          || ['LOST', 'CLOSED_LOST', 'CANCELLED', 'CANCEL', 'BATAL'].includes(String(opportunity.pipeline_stage || '').toUpperCase())) {
          throw new ConflictError('Quotation dari Opportunity yang sudah ditutup tidak dapat diterima.');
        }
        const customer = await tx.master_party.findFirst({
          where: { id: opportunity.customer_party_id, company_id: companyId, party_type: 'CUSTOMER', status: 'ACTIVE' },
          select: { id: true },
        });
        if (!customer) throw new ValidationError('Customer pada opportunity tidak aktif atau bukan milik company ini.');
      }

      const updated = await tx.sales_quotation.update({ where: { id: quotation.id }, data: { status: decision } });
      if (quotation.opportunity_id) {
        await moveOpportunityStage(tx, {
          opportunityId: quotation.opportunity_id, companyId, stage: 'NEGOTIATION', actorId: req.user?.id,
          reason: decision === 'ACCEPTED' ? 'Customer menerima quotation; menunggu konfirmasi Deal Won' : 'Customer meminta perubahan atau menolak quotation',
        });
      }
      return updated;
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// ORDER ACTIONS
// =============================================================================

/**
 * POST route handler: `/orders/:id/confirm`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_order` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post(
  '/orders/:id/confirm',
  requireModulePermission('SALES', 'approve'),
  requireModuleTier('SALES', 2),
  enforceSoD({
    getCreatorId: async (req) => {
      const order = await prisma.sales_order.findFirst({
        where: { id: req.params.id, company_id: activeCompanyId(req) },
        select: { created_by_id: true },
      });
      return order?.created_by_id ?? null;
    },
    action: 'confirm_order',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_order', String(req.params.id));
    const order = await prisma.sales_order.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) }, select: { id: true } });
    if (!order) throw new NotFoundError('Order');
    const updated = await prisma.sales_order.update({
      where: { id: order.id },
      data: { status: 'CONFIRMED' },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/orders/:id/allocate`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_order` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post('/orders/:id/allocate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_order', String(req.params.id));
    const order = await prisma.sales_order.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) }, select: { id: true } });
    if (!order) throw new NotFoundError('Order');
    const updated = await prisma.sales_order.update({
      where: { id: order.id },
      data: { status: 'ALLOCATED' },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/orders/:id/convert-to-project`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_order`, `iam_user`, `project_project` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post('/orders/:id/convert-to-project', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_order', String(req.params.id));
    const companyId = activeCompanyId(req);
    const projectsEnabled = await isCompanyModuleEnabled(companyId, 'PROJECTS');
    if (!projectsEnabled) {
      throw new ValidationError('Modul Projects belum diaktifkan untuk company ini.');
    }
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM sales_order WHERE id = ${req.params.id} AND company_id = ${companyId} FOR UPDATE`;
      const order = await tx.sales_order.findFirst({ where: { id: req.params.id, company_id: companyId } });
      if (!order) throw new NotFoundError('Order');
      const existing = await tx.project_project.findFirst({ where: { sales_order_id: order.id, company_id: companyId } });
      if (existing) return { project: existing, created: false };
      if (!['CONFIRMED', 'ALLOCATED'].includes(String(order.status || '').toUpperCase())) {
        throw new ConflictError('Hanya Sales Order CONFIRMED atau ALLOCATED yang dapat ditransfer ke project.');
      }
      if (!order.tenant_id || !order.customer_party_id) throw new ValidationError('Sales Order harus memiliki tenant dan customer.');
      const customer = await tx.master_party.findFirst({
        where: { id: order.customer_party_id, company_id: companyId, party_type: 'CUSTOMER', status: 'ACTIVE' },
      });
      if (!customer) throw new ValidationError('Customer pada Sales Order tidak aktif atau bukan milik company ini.');

      let projectName = `Project Order ${order.id.slice(0, 8)}`;
      let projectDescription = '';
      if (order.quotation_id) {
        const quotation = await tx.sales_quotation.findFirst({ where: { id: order.quotation_id, company_id: companyId } });
        if (quotation?.opportunity_id) {
          const opportunity = await tx.crm_opportunity.findFirst({ where: { id: quotation.opportunity_id, company_id: companyId } });
          if (opportunity?.opportunity_name) projectName = opportunity.opportunity_name;
          if (opportunity?.source_inquiry_id) {
            const inquiry = await tx.crm_customer_inquiry.findFirst({ where: { id: opportunity.source_inquiry_id, company_id: companyId } });
            if (inquiry?.subject) projectName = inquiry.subject;
            if (inquiry?.description) projectDescription = inquiry.description;
          }
        }
      }

      const pmRoles = await tx.iam_role.findMany({ where: { tenant_id: order.tenant_id, company_id: companyId, role_code: RoleCode.PROJECT_MANAGER }, select: { id: true } });
      const pmAssignments = pmRoles.length ? await tx.iam_user_role.findMany({ where: { tenant_id: order.tenant_id, company_id: companyId, role_id: { in: pmRoles.map((role) => role.id) } }, select: { user_id: true } }) : [];
      const pmIds = [...new Set(pmAssignments.flatMap((assignment) => assignment.user_id ? [assignment.user_id] : []))];
      const pmUser = pmIds.length ? await tx.iam_user.findFirst({ where: { id: { in: pmIds }, tenant_id: order.tenant_id, status: 'ACTIVE', is_active: true }, orderBy: { date_joined: 'asc' } }) : null;
      const created = await tx.project_project.create({
        data: {
          id: crypto.randomUUID(), tenant_id: order.tenant_id, company_id: companyId,
          created_by_id: req.user?.id, customer_party_id: customer.id,
          customer_name: customer.display_name || customer.legal_name || '', description: projectDescription,
          sales_order_id: order.id, project_manager_id: pmUser?.id,
          manager_name: pmUser?.full_name ?? pmUser?.username ?? '',
          project_code: `PRJ-SO-${order.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`,
          project_name: projectName, budget_amount: order.total_amount ?? 0,
          contract_amount: order.total_amount ?? 0, status: 'PLANNED', lifecycle_status: 'INCOMING',
          stage_entered_at: new Date(), verified_at: null, verified_by: null,
          health_status: 'GOOD', source_type: 'SALES_ORDER',
        },
      });
      if (pmUser) await tx.project_member.create({
        data: {
          id: crypto.randomUUID(), tenant_id: order.tenant_id, company_id: companyId,
          created_by_id: req.user?.id, project_id: created.id, user_id: pmUser.id,
          project_role: 'PROJECT_MANAGER', status: 'ACTIVE', permissions_json: '{}',
        },
      });
      return { project: created, created: true };
    }, { maxWait: 5_000, timeout: 30_000 });

    res.status(result.created ? 201 : 200).json(result.project);
  } catch (err) {
    next(err);
  }
});

salesRouter.get('/orders/transferable', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const orders = await prisma.sales_order.findMany({
      where: { company_id: companyId, status: { in: ['CONFIRMED', 'ALLOCATED'] } },
      orderBy: [{ order_date: 'desc' }, { created_at: 'desc' }],
      take: 500,
    });
    const orderIds = orders.map((order) => order.id);
    const existingProjects = orderIds.length ? await prisma.project_project.findMany({
      where: { company_id: companyId, sales_order_id: { in: orderIds } },
      select: { sales_order_id: true },
    }) : [];
    const transferredIds = new Set(existingProjects.flatMap((project) => project.sales_order_id ? [project.sales_order_id] : []));
    res.json({ results: orders.filter((order) => !transferredIds.has(order.id)) });
  } catch (error) { next(error); }
});

// =============================================================================
// DELIVERY ACTIONS
// =============================================================================

/**
 * POST route handler: `/deliveries/:id/dispatch`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `sales_delivery` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
salesRouter.post('/deliveries/:id/dispatch', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertSalesOwnsModelRecord(req, 'sales_delivery', String(req.params.id));
    const delivery = await prisma.sales_delivery.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) }, select: { id: true } });
    if (!delivery) throw new NotFoundError('Delivery');
    const updated = await prisma.sales_delivery.update({
      where: { id: delivery.id },
      data: { delivery_status: 'DISPATCHED' },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// CRUD VIEWSETS
// =============================================================================

salesRouter.use('/quotations', createSalesCrudRouter({
  modelName: 'sales_quotation',
  searchFields: ['status'],
  beforeUpdate: async (req, data, existing) => {
    const subtotal = data.subtotal !== undefined ? Number(data.subtotal) : undefined;
    const taxAmount = data.tax_amount !== undefined ? Number(data.tax_amount) : undefined;
    const totalAmount = data.total_amount !== undefined ? Number(data.total_amount) : undefined;
    if ((subtotal !== undefined && (!Number.isFinite(subtotal) || subtotal < 0))
      || (taxAmount !== undefined && (!Number.isFinite(taxAmount) || taxAmount < 0))
      || (totalAmount !== undefined && (!Number.isFinite(totalAmount) || totalAmount < 0))) {
      throw new ValidationError('Nilai subtotal, pajak, dan total quotation tidak boleh negatif.');
    }
    if (data.status !== undefined && !isCrmTier1(req) && String(data.status).toUpperCase() !== String(existing.status || '').toUpperCase()) {
      throw new ForbiddenError('Hanya CRM Lead (Tier 1) atau Direktur yang dapat mengubah status quotation secara langsung.');
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    const companyId = activeCompanyId(req);
    const linkedOrder = await prisma.sales_order.findFirst({
      where: { quotation_id: existing.id, company_id: companyId },
      select: { id: true },
    });
    if (linkedOrder) {
      throw new ConflictError('Quotation tidak dapat dihapus karena sudah dikonversi menjadi Sales Order.');
    }
    const lines = await prisma.sales_quotation_line.findMany({
      where: { quotation_id: existing.id, company_id: companyId },
      select: { id: true },
    });
    const lineIds = lines.map((line) => line.id);
    if (lineIds.length) {
      await prisma.sales_quotation_cost.deleteMany({
        where: { quotation_line_id: { in: lineIds }, company_id: companyId },
      });
    }
    await prisma.sales_quotation_line.deleteMany({ where: { quotation_id: existing.id, company_id: companyId } });
    await prisma.crm_quotation_delivery.deleteMany({ where: { quotation_id: existing.id, company_id: companyId } });
    await prisma.crm_executive_approval.deleteMany({ where: { quotation_id: existing.id, company_id: companyId } });
    const versions = await prisma.crm_quotation_version.findMany({
      where: { quotation_id: existing.id, company_id: companyId },
      select: { id: true, estimate_id: true },
    });
    const estimateIds = [...new Set(versions.map((v) => v.estimate_id).filter((id): id is string => Boolean(id)))];
    await prisma.crm_quotation_version.deleteMany({ where: { quotation_id: existing.id, company_id: companyId } });
    for (const estimateId of estimateIds) {
      const remaining = await prisma.crm_quotation_version.findFirst({
        where: { estimate_id: estimateId, company_id: companyId },
        select: { id: true },
      });
      if (!remaining) {
        await prisma.crm_cost_estimate.updateMany({
          where: { id: estimateId, company_id: companyId, status: 'QUOTED' },
          data: { status: 'CALCULATED' },
        });
      }
    }
  },
}));
const assertDraftSalesQuotation = async (req: Request, quotationId: unknown) => {
  const id = String(quotationId || '').trim();
  if (!id) throw new ValidationError('quotation_id wajib diisi.');
  const quotation = await prisma.sales_quotation.findFirst({
    where: { id, company_id: activeCompanyId(req) },
    select: { status: true },
  });
  if (!quotation) throw new NotFoundError('Quotation');
  if (String(quotation.status || '').toUpperCase() !== 'DRAFT') {
    throw new ValidationError('Baris Quotation tidak dapat diubah karena status bukan DRAFT.');
  }
};

salesRouter.use('/quotation-lines', createSalesCrudRouter({
  modelName: 'sales_quotation_line',
  searchFields: ['description'],
  beforeCreate: async (req, data) => {
    await assertDraftSalesQuotation(req, data?.quotation_id);
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await assertDraftSalesQuotation(req, existing?.quotation_id);
    if (data?.quotation_id && data.quotation_id !== existing?.quotation_id) {
      throw new ValidationError('Baris tidak dapat dipindahkan ke Quotation lain.');
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    await assertDraftSalesQuotation(req, existing?.quotation_id);
  },
}));
salesRouter.use('/quotation-costs', createSalesCrudRouter({ modelName: 'sales_quotation_cost', searchFields: ['cost_element'] }));
const validateContractPayload = async (req: Request, data: Record<string, any>, existing?: Record<string, any>) => {
  const companyId = activeCompanyId(req);
  const customerPartyId = String(
    data.customer_party_id !== undefined ? (data.customer_party_id ?? '') : (existing?.customer_party_id ?? '')
  ).trim() || null;
  if (!customerPartyId) {
    throw new ValidationError('Customer / Company wajib dipilih pada Contract.');
  }
  const party = await prisma.master_party.findFirst({
    where: {
      id: customerPartyId,
      company_id: companyId,
      party_type: { in: ['CUSTOMER', 'PROSPECT'] },
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  if (!party) {
    throw new ValidationError('Customer / Company aktif tidak ditemukan pada company ini.');
  }

  const contactId = String(
    data.contact_id !== undefined ? (data.contact_id ?? '') : (existing?.contact_id ?? '')
  ).trim() || null;
  if (contactId) {
    const contact = await prisma.master_contact.findFirst({
      where: { id: contactId, company_id: companyId, party_id: customerPartyId },
      select: { id: true },
    });
    if (!contact) {
      throw new ValidationError('Contact Person yang dipilih tidak terdaftar pada Company tersebut.');
    }
  }

  const opportunityId = String(
    data.opportunity_id !== undefined ? (data.opportunity_id ?? '') : (existing?.opportunity_id ?? '')
  ).trim() || null;
  if (opportunityId) {
    const opp = await prisma.crm_opportunity.findFirst({
      where: { id: opportunityId, company_id: companyId, customer_party_id: customerPartyId },
      select: { id: true },
    });
    if (!opp) {
      throw new ValidationError('Opportunity yang dipilih tidak sesuai dengan Company pada Contract.');
    }
  }

  if (data.contract_amount !== undefined && data.contract_amount !== null && Number(data.contract_amount) < 0) {
    throw new ValidationError('Nilai kontrak tidak boleh bernilai negatif.');
  }

  const nextData: Record<string, any> = {
    ...data,
    customer_party_id: customerPartyId,
    contact_id: contactId,
    opportunity_id: opportunityId,
  };
  if (!existing && !String(nextData.contract_number ?? '').trim()) {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    nextData.contract_number = `CTR-${stamp}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  }
  return nextData;
};

salesRouter.use('/contracts', createSalesCrudRouter({
  modelName: 'sales_contract',
  searchFields: ['contract_number'],
  beforeCreate: async (req, data) => validateContractPayload(req, data),
  beforeUpdate: async (req, data, existing) => validateContractPayload(req, data, existing),
}));
salesRouter.use('/contract-lines', createSalesCrudRouter({ modelName: 'sales_contract_line', searchFields: ['description'] }));
const assertDraftSalesOrder = async (req: Request, orderId: unknown) => {
  const id = String(orderId || '').trim();
  if (!id) throw new ValidationError('order_id wajib diisi.');
  const order = await prisma.sales_order.findFirst({
    where: { id, company_id: activeCompanyId(req) },
    select: { status: true },
  });
  if (!order) throw new NotFoundError('Order');
  if (String(order.status || '').toUpperCase() !== 'DRAFT') {
    throw new ValidationError('Baris Sales Order tidak dapat diubah karena status bukan DRAFT.');
  }
};

salesRouter.use('/orders', createSalesCrudRouter({
  modelName: 'sales_order',
  searchFields: ['status'],
  beforeCreate: (_req, data) => {
    const { status: _s, ...rest } = data;
    return { ...rest, status: 'DRAFT' };
  },
  beforeUpdate: (_req, data, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (currentStatus !== 'DRAFT') {
      throw new ValidationError(`Sales Order berstatus ${currentStatus} tidak dapat diubah melalui CRUD generik.`);
    }
    const { status: _s, total_amount: _ta, subtotal: _st, ...rest } = data;
    return rest;
  },
  beforeDelete: (_req, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (currentStatus !== 'DRAFT') {
      throw new ValidationError(`Sales Order berstatus ${currentStatus} tidak dapat dihapus.`);
    }
  },
  afterUpdate: async (_req, order) => {
    if (order.total_amount === undefined) return;
    const projectsEnabled = await isCompanyModuleEnabled(order.company_id, 'PROJECTS');
    if (!projectsEnabled) return;
    await prisma.project_project.updateMany({
      where: {
        sales_order_id: order.id,
        company_id: order.company_id,
        source_type: { in: ['CRM', 'SALES_ORDER'] },
      },
      data: {
        budget_amount: order.total_amount ?? 0,
        contract_amount: order.total_amount ?? 0,
      },
    });
  },
}));
salesRouter.use('/order-lines', createSalesCrudRouter({
  modelName: 'sales_order_line',
  searchFields: ['description'],
  beforeCreate: async (req, data) => {
    await assertDraftSalesOrder(req, data?.order_id);
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await assertDraftSalesOrder(req, existing?.order_id);
    if (data?.order_id && data.order_id !== existing?.order_id) {
      throw new ValidationError('Baris tidak dapat dipindahkan ke Sales Order lain.');
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    await assertDraftSalesOrder(req, existing?.order_id);
  },
}));
salesRouter.use('/deliveries', createSalesCrudRouter({ modelName: 'sales_delivery', searchFields: ['delivery_status'] }));
salesRouter.use('/delivery-lines', createSalesCrudRouter({ modelName: 'sales_delivery_line', searchFields: ['description'] }));
salesRouter.use('/demand-supply-links', createSalesCrudRouter({ modelName: 'sales_demand_supply_link' }));
salesRouter.use('/order-change-requests', createSalesCrudRouter({ modelName: 'sales_order_change_request' }));
salesRouter.use('/recurring-order-rules', createSalesCrudRouter({ modelName: 'sales_recurring_order_rule' }));
salesRouter.use('/recurring-order-runs', createSalesCrudRouter({ modelName: 'sales_recurring_order_run' }));
