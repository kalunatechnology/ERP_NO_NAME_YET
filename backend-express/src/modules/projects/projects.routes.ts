
/**
 * File: backend-express/src/modules/projects/projects.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the projects domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { HrService } from '../hr/hr.service';
import {
  hasModuleOverride,
  hasModuleRoleOrLevel,
  hasUserModuleManagerWrite,
  hasUserModuleWrite,
  ModuleAccessLevel,
} from '../../utils/module-permissions';
import { ProjectsService } from './projects.service';
import { createCrudRouter } from '../../utils/crud-factory';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { isSuperAdmin, parseRoleCode, RoleCode } from '../../types/roles';
import {
  EmployeeProvisioningService,
} from '../master_data/employee-provisioning.service';
import { invalidateDashboardCache } from '../dashboard/dashboard.routes';
import { compareTaskOutput } from './output-comparison';
import { CustomerPartyService } from './customer-party.service';
import { weeklyPlanningPatch } from './weekly-planning';
import { weeklyPeriodCalendar, weeklyPeriodWhere, weeklyWorkPeriodForTimestamp } from '../../utils/weekly-period-calendar';

export const projectsRouter = Router();

type RelatedProjectPartySelection = { vendorSupplierIds: string[]; partnerIds: string[] };

function projectPartyIds(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${label} harus berupa daftar rekanan.`);
  return [...new Set(value.map((id) => String(id ?? '').trim()).filter(Boolean))];
}

async function validateRelatedProjectParties(
  db: any,
  companyId: string,
  selection: RelatedProjectPartySelection,
) {
  const allIds = [...selection.vendorSupplierIds, ...selection.partnerIds];
  if (!allIds.length) return;
  const rows = await db.master_party.findMany({
    where: { id: { in: allIds }, company_id: companyId, status: 'ACTIVE' },
    select: { id: true, party_type: true },
  });
  const types = new Map<string, string>(
    rows.map((row: any) => [String(row.id), String(row.party_type).toUpperCase()] as [string, string]),
  );
  if (selection.vendorSupplierIds.some((id) => !['SUPPLIER', 'VENDOR'].includes(types.get(id) ?? ''))) {
    throw new ValidationError('Pilih vendor/supplier aktif dari company yang sedang digunakan.');
  }
  if (selection.partnerIds.some((id) => (types.get(id) ?? '') !== 'PARTNER')) {
    throw new ValidationError('Pilih partner aktif dari company yang sedang digunakan.');
  }
}

const PROJECT_FUNDING_CATEGORIES = new Set([
  'OPERATIONAL',
  'MATERIAL',
  'LOGISTICS',
  'EQUIPMENT',
  'OTHER',
]);

export function validateProjectFundingRequest(body: Record<string, unknown>) {
  const amountValue = body.amount ?? body.requested_amount;
  const amount = Number(amountValue);
  if (amountValue === undefined || amountValue === null || amountValue === '' || !Number.isFinite(amount) || amount <= 0) {
    throw new ValidationError('Jumlah dana yang diajukan wajib lebih besar dari 0.');
  }

  const category = String(body.category ?? '').trim().toUpperCase();
  if (!PROJECT_FUNDING_CATEGORIES.has(category)) {
    throw new ValidationError('Kategori pengeluaran wajib dipilih dan harus valid.');
  }

  const description = String(body.description ?? body.purpose ?? '').trim();
  if (!description) {
    throw new ValidationError('Keterangan / alasan permintaan dana wajib diisi.');
  }

  return { amount, category, description };
}

export function validateMainTaskWeight(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    throw new ValidationError('Bobot kontribusi Main Task wajib diisi.');
  }
  const weight = Number(value);
  if (!Number.isFinite(weight) || weight < 1 || weight > 100) {
    throw new ValidationError('Bobot kontribusi Main Task harus berada antara 1 sampai 100.');
  }
  return weight;
}

export function validateWeeklyTaskFields(data: Record<string, unknown>) {
  const weekNumber = Number(data.week_number);
  if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 52) {
    throw new ValidationError('Nomor minggu harus berada antara 1 sampai 52.');
  }
  if (!data.start_date) throw new ValidationError('Tanggal mulai Target Mingguan wajib diisi.');
  if (!data.end_date) throw new ValidationError('Tanggal selesai Target Mingguan wajib diisi.');

  const startDate = new Date(data.start_date as string | Date);
  const endDate = new Date(data.end_date as string | Date);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new ValidationError('Tanggal Target Mingguan tidak valid.');
  }
  if (endDate < startDate) {
    throw new ValidationError('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  }
  return { weekNumber, startDate, endDate };
}

function activeCompanyId(req: Request): string {
  if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses data proyek.');
  return req.companyId;
}

/** Global portfolio listing is read-only and reserved for the platform administrator. */
export function portfolioReadCompanyId(req: Request): string {
  if (req.companyId) return req.companyId;
  if (req.method === 'GET' && req.user && isSuperAdmin(req.user.roles)) return '';
  return activeCompanyId(req);
}

function activeTenantId(req: Request): string {
  const tenantId = req.user?.tenant_id;

  if (!tenantId) {
    throw new ForbiddenError(
      'Tenant aktif tidak tersedia.',
    );
  }

  return tenantId;
}

function activeUserId(req: Request): string {
  const userId = req.user?.id;

  if (!userId) {
    throw new ForbiddenError(
      'User aktif tidak tersedia.',
    );
  }

  return userId;
}

function isStaff(req: Request): boolean {
  return (
    req.user?.active_role_code ===
    RoleCode.STAFF
  );
}

/**
 * Identity mapping:
 *
 * iam_user
 *     ↓
 * master_employee.user_id
 *     ↓
 * project_timesheet.employee_id
 */
/**
 * Resolve employee identity.
 *
 * Non-Super Admin:
 * - memakai employee yang sudah ada; atau
 * - membuat employee otomatis jika belum tersedia.
 *
 * Super Admin:
 * - tidak mempunyai master_employee.
 */
async function currentEmployee(
  req: Request,
) {
  const companyId =
    activeCompanyId(req);

  const tenantId =
    activeTenantId(req);

  const userId =
    activeUserId(req);

  const employee =
    await EmployeeProvisioningService.ensureForUser({
      userId,
      tenantId,
      companyId,
      actorId:
        userId,
    });

  if (!employee) {
    throw new ForbiddenError(
      'Super Admin tidak memiliki profil employee karena merupakan administrator platform.',
    );
  }

  return employee;
}

function canManageProjectHandoff(req: Request): boolean {
  if (!req.user) return false;
  if (isSuperAdmin(req.user.roles)) return true;
  const allowed = new Set<RoleCode>([
    RoleCode.PROJECT_MANAGER,
    RoleCode.OPERATIONAL_MANAGER,
    RoleCode.COMPANY_ADMIN,
    RoleCode.DIRECTOR,
  ]);
  const rawActive = String(req.user.active_role_code ?? '').trim();
  if (rawActive) {
    const parsedActive = parseRoleCode(rawActive);
    return Boolean(parsedActive && allowed.has(parsedActive));
  }
  return hasUserModuleManagerWrite(req.user, 'PROJECTS')
    || (hasUserModuleWrite(req.user, 'PROJECTS') && (req.user.roles || []).some((r: string) => {
      const parsed = parseRoleCode(String(r));
      return Boolean(parsed && allowed.has(parsed));
    }));
}

async function generateShortCrmProjectCode(tx: any, companyId: string, opportunityId: string): Promise<string> {
  const existingCount = await tx.project_project.count({
    where: { company_id: companyId, source_type: 'CRM' },
  });
  for (let offset = 1; offset <= 10; offset += 1) {
    const candidate = `PRJ-CRM-${String(existingCount + offset).padStart(3, '0')}`;
    const conflict = await tx.project_project.findFirst({
      where: { company_id: companyId, project_code: candidate },
      select: { id: true },
    });
    if (!conflict) return candidate;
  }
  return `PRJ-CRM-${opportunityId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

projectsRouter.get('/crm-handoffs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!canManageProjectHandoff(req)) {
      res.json({ results: [] });
      return;
    }
    const companyId = activeCompanyId(req);
    const handoffs = await prisma.crm_deal_handoff.findMany({
      where: { company_id: companyId, decision: 'PENDING_PM_APPROVAL', project_id: null },
      orderBy: { created_at: 'desc' },
    });
    if (!handoffs.length) {
      res.json({ results: [] });
      return;
    }
    const oppIds = [...new Set(handoffs.map((h) => h.opportunity_id).filter(Boolean))];
    const orderIds = [...new Set(handoffs.map((h) => h.sales_order_id).filter((id): id is string => Boolean(id)))];
    const brandIds = [...new Set(handoffs.map((h) => (h as any).brand_id).filter((id): id is string => Boolean(id)))];
    const creatorIds = [...new Set(handoffs.map((h) => h.created_by_id).filter((id): id is string => Boolean(id)))];

    const [opps, orders, brands, creators] = await Promise.all([
      oppIds.length ? prisma.crm_opportunity.findMany({ where: { id: { in: oppIds }, company_id: companyId } }) : [],
      orderIds.length ? prisma.sales_order.findMany({ where: { id: { in: orderIds }, company_id: companyId } }) : [],
      brandIds.length ? (prisma as any).master_brand.findMany({ where: { id: { in: brandIds }, company_id: companyId } }) : [],
      creatorIds.length ? prisma.iam_user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, full_name: true, email: true } }) : [],
    ]);
    const partyIds = [...new Set(opps.map((o) => o.customer_party_id).filter((id): id is string => Boolean(id)))];
    const parties = partyIds.length
      ? await prisma.master_party.findMany({ where: { id: { in: partyIds }, company_id: companyId }, select: { id: true, display_name: true, legal_name: true, party_code: true } })
      : [];

    const oppMap = new Map(opps.map((o) => [o.id, o]));
    const orderMap = new Map(orders.map((o) => [o.id, o]));
    const brandMap = new Map<string, any>(brands.map((b: any) => [b.id, b]));
    const creatorMap = new Map(creators.map((u) => [u.id, u]));
    const partyMap = new Map(parties.map((p) => [p.id, p]));

    const results = handoffs.map((h) => {
      const opp = oppMap.get(h.opportunity_id);
      const order = h.sales_order_id ? orderMap.get(h.sales_order_id) : null;
      const party = opp?.customer_party_id ? partyMap.get(opp.customer_party_id) : null;
      const brand = (h as any).brand_id ? brandMap.get((h as any).brand_id) : (opp as any)?.brand_id ? brandMap.get((opp as any).brand_id) : null;
      const creator = h.created_by_id ? creatorMap.get(h.created_by_id) : null;
      return {
        id: h.id,
        opportunity_id: h.opportunity_id,
        sales_order_id: h.sales_order_id,
        brand_id: (h as any).brand_id ?? (opp as any)?.brand_id ?? null,
        brand_name: brand ? `${brand.brand_code} · ${brand.brand_name}` : null,
        opportunity_name: opp?.opportunity_name || 'Proyek dari CRM',
        customer_name: party?.display_name || party?.legal_name || 'Pelanggan',
        customer_code: party?.party_code || '',
        deal_amount: Number(order?.total_amount ?? opp?.expected_amount ?? 0),
        requested_by_name: creator?.full_name || creator?.email || 'Tim CRM',
        created_at: h.created_at,
        decision: h.decision,
      };
    });
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

projectsRouter.post('/crm-handoffs/:id/approve', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.user?.id) throw new ForbiddenError('Autentikasi diperlukan.');
    if (!canManageProjectHandoff(req)) {
      throw new ForbiddenError('Hanya Project Manager yang dapat meng-ACC permintaan proyek dari CRM.');
    }
    const companyId = activeCompanyId(req);
    const handoffId = String(req.params.id);
    const pmUserId = req.user.id;
    const pmDisplayName = req.user.full_name || req.user.email || 'Project Manager';

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_deal_handoff WHERE id = ${handoffId} AND company_id = ${companyId} FOR UPDATE`;
      const handoff = await tx.crm_deal_handoff.findFirst({ where: { id: handoffId, company_id: companyId } });
      if (!handoff) throw new NotFoundError('CRM Deal Handoff');
      if (handoff.project_id) {
        const existingProject = await tx.project_project.findFirst({ where: { id: handoff.project_id, company_id: companyId } });
        return { project: existingProject, already_approved: true };
      }
      if (handoff.decision !== 'PENDING_PM_APPROVAL') {
        throw new ConflictError(`Permintaan proyek sudah berstatus ${handoff.decision}.`);
      }

      const opportunity = await tx.crm_opportunity.findFirst({ where: { id: handoff.opportunity_id, company_id: companyId } });
      if (!opportunity) throw new NotFoundError('Opportunity');
      const salesOrder = handoff.sales_order_id
        ? await tx.sales_order.findFirst({ where: { id: handoff.sales_order_id, company_id: companyId } })
        : null;
      const customerParty = opportunity.customer_party_id
        ? await tx.master_party.findFirst({ where: { id: opportunity.customer_party_id, company_id: companyId } })
        : null;

      const dealAmount = Number(salesOrder?.total_amount ?? opportunity.expected_amount ?? 0);
      const now = new Date();
      let project = salesOrder
        ? await tx.project_project.findFirst({ where: { sales_order_id: salesOrder.id, company_id: companyId } })
        : null;

      if (!project) {
        const projectCode = await generateShortCrmProjectCode(tx, companyId, opportunity.id);
        project = await tx.project_project.create({
          data: {
            id: crypto.randomUUID(),
            tenant_id: handoff.tenant_id,
            company_id: companyId,
            brand_id: (handoff as any).brand_id ?? (opportunity as any).brand_id ?? null,
            created_by_id: pmUserId,
            customer_party_id: opportunity.customer_party_id,
            customer_name: customerParty?.display_name ?? customerParty?.legal_name ?? opportunity.opportunity_name,
            description: opportunity.opportunity_name,
            sales_order_id: salesOrder?.id ?? null,
            project_manager_id: pmUserId,
            manager_name: pmDisplayName,
            project_code: projectCode,
            project_name: opportunity.opportunity_name ?? 'New Project from CRM',
            budget_amount: dealAmount,
            contract_amount: dealAmount,
            status: 'PLANNED',
            lifecycle_status: 'INCOMING',
            stage_entered_at: now,
            verified_at: now,
            verified_by: pmUserId,
            health_status: 'GOOD',
            source_type: 'CRM',
          },
        });
      }

      const existingMember = await tx.project_member.findFirst({
        where: { project_id: project.id, user_id: pmUserId, company_id: companyId },
        select: { id: true },
      });
      if (!existingMember) {
        await tx.project_member.create({
          data: {
            id: crypto.randomUUID(),
            tenant_id: handoff.tenant_id,
            company_id: companyId,
            created_by_id: pmUserId,
            project_id: project.id,
            user_id: pmUserId,
            project_role: 'PROJECT_MANAGER',
            status: 'ACTIVE',
            permissions_json: '{}',
          },
        });
      }

      await tx.crm_deal_handoff.update({
        where: { id: handoff.id },
        data: { decision: 'APPROVED_BY_PM', project_id: project.id },
      });

      await tx.core_app_notification.updateMany({
        where: { company_id: companyId, reference_type: 'CRM_DEAL_HANDOFF', reference_id: handoff.id, is_read: false },
        data: { is_read: true, read_at: now, updated_at: now },
      });

      const crmOwnerId = opportunity.owner_user_id || handoff.created_by_id;
      if (crmOwnerId && crmOwnerId !== pmUserId) {
        await tx.core_app_notification.create({
          data: {
            id: crypto.randomUUID(),
            tenant_id: handoff.tenant_id,
            company_id: companyId,
            created_by_id: pmUserId,
            recipient_id: crmOwnerId,
            actor_id: pmUserId,
            category: 'CRM_PROJECT_HANDOFF',
            title: 'Proyek CRM Disetujui PM',
            description: `Permintaan proyek "${project.project_name}" telah di-ACC oleh ${pmDisplayName}.`,
            target_url: `/projects?project=${encodeURIComponent(project.id)}`,
            is_read: false,
            read_at: null,
            reference_type: 'PROJECT',
            reference_id: project.id,
            created_at: now,
            updated_at: now,
          },
        });
      }

      return { project, already_approved: false };
    });

    await invalidateDashboardCache();
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

projectsRouter.post('/crm-handoffs/:id/reject', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.user?.id) throw new ForbiddenError('Autentikasi diperlukan.');
    if (!canManageProjectHandoff(req)) {
      throw new ForbiddenError('Hanya Project Manager yang dapat menolak permintaan proyek dari CRM.');
    }
    const companyId = activeCompanyId(req);
    const handoffId = String(req.params.id);
    const reason = String(req.body?.reason ?? '').trim() || 'Ditolak oleh Project Manager';
    const pmUserId = req.user.id;
    const pmDisplayName = req.user.full_name || req.user.email || 'Project Manager';

    await prisma.$transaction(async (tx) => {
      const handoff = await tx.crm_deal_handoff.findFirst({ where: { id: handoffId, company_id: companyId } });
      if (!handoff) throw new NotFoundError('CRM Deal Handoff');
      if (handoff.project_id || handoff.decision !== 'PENDING_PM_APPROVAL') {
        throw new ConflictError(`Permintaan proyek sudah diproses (${handoff.decision}).`);
      }
      const opportunity = await tx.crm_opportunity.findFirst({ where: { id: handoff.opportunity_id, company_id: companyId } });
      const now = new Date();
      await tx.crm_deal_handoff.update({
        where: { id: handoff.id },
        data: { decision: 'REJECTED_BY_PM' },
      });
      await tx.core_app_notification.updateMany({
        where: { company_id: companyId, reference_type: 'CRM_DEAL_HANDOFF', reference_id: handoff.id, is_read: false },
        data: { is_read: true, read_at: now, updated_at: now },
      });
      const crmOwnerId = opportunity?.owner_user_id || handoff.created_by_id;
      if (crmOwnerId && crmOwnerId !== pmUserId) {
        await tx.core_app_notification.create({
          data: {
            id: crypto.randomUUID(),
            tenant_id: handoff.tenant_id,
            company_id: companyId,
            created_by_id: pmUserId,
            recipient_id: crmOwnerId,
            actor_id: pmUserId,
            category: 'CRM_PROJECT_HANDOFF',
            title: 'Permintaan Proyek CRM Ditolak PM',
            description: `Permintaan proyek "${opportunity?.opportunity_name || 'CRM'}" ditolak oleh ${pmDisplayName}. Alasan: ${reason}`,
            target_url: '/crm?tab=pipeline',
            is_read: false,
            read_at: null,
            reference_type: 'CRM_DEAL_HANDOFF',
            reference_id: handoff.id,
            created_at: now,
            updated_at: now,
          },
        });
      }
    });

    res.json({ success: true, decision: 'REJECTED_BY_PM' });
  } catch (err) {
    next(err);
  }
});

projectsRouter.get(
  '/task-participants',
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const companyId =
        activeCompanyId(req);

      const tenantId =
        activeTenantId(req);

      const [
        dailyAccess,
        weeklyAccess,
        mainAccess,
      ] = await Promise.all([
        ProjectsService.dailyTaskAccessWhere(
          req.user,
          companyId,
        ),

        ProjectsService.weeklyTaskAccessWhere(
          req.user,
          companyId,
        ),

        ProjectsService.mainTaskAccessWhere(
          req.user,
          companyId,
        ),
      ]);

      const [
        dailyTasks,
        weeklyTasks,
        mainTasks,
      ] = await Promise.all([
        prisma.project_daily_task.findMany({
          where: {
            AND: [
              {
                tenant_id:
                  tenantId,

                company_id:
                  companyId,
              },

              dailyAccess,
            ],
          },

          select: {
            owner_id:
              true,
          },
        }),

        prisma.project_weekly_task.findMany({
          where: {
            AND: [
              {
                tenant_id:
                  tenantId,

                company_id:
                  companyId,
              },

              weeklyAccess,
            ],
          },

          select: {
            assignee_id:
              true,
          },
        }),

        prisma.project_main_task.findMany({
          where: {
            AND: [
              {
                tenant_id:
                  tenantId,

                company_id:
                  companyId,
              },

              mainAccess,
            ],
          },

          select: {
            id:
              true,
          },
        }),
      ]);

      const mainTaskIds =
        mainTasks.map(
          (task) =>
            task.id,
        );

      const assignments =
        mainTaskIds.length
          ? await prisma.project_task_assignment.findMany({
              where: {
                tenant_id:
                  tenantId,

                company_id:
                  companyId,

                main_task_id: {
                  in:
                    mainTaskIds,
                },
              },

              select: {
                assignee_id:
                  true,
              },
            })
          : [];

      const userIds =
        Array.from(
          new Set(
            [
              ...dailyTasks.map(
                (task) =>
                  task.owner_id,
              ),

              ...weeklyTasks.map(
                (task) =>
                  task.assignee_id,
              ),

              ...assignments.map(
                (assignment) =>
                  assignment.assignee_id,
              ),
            ].filter(
              (
                id,
              ): id is string =>
                Boolean(id),
            ),
          ),
        );

      const users =
        userIds.length
          ? await prisma.iam_user.findMany({
              where: {
                id: {
                  in:
                    userIds,
                },

                tenant_id:
                  tenantId,

                is_active:
                  true,
              },

              select: {
                id:
                  true,

                full_name:
                  true,

                username:
                  true,
              },

              orderBy: {
                full_name:
                  'asc',
              },
            })
          : [];

      res.json({
        count:
          users.length,

        results:
          users,
      });
    } catch (err) {
      next(err);
    }
  },
);

// =============================================================================
// 0. CUSTOMERS / CLIENTS LIST (Strict Company & Tenant Isolated)
// =============================================================================

/**
 * GET route handler: `/customers`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `project_project`, `master_party`, `crm_customer_inquiry` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/customers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const tenantId = req.user?.tenant_id;

    const [projectCustomers, parties, crmCustomers] = await Promise.all([
      prisma.project_project.findMany({
      where: {
        company_id: companyId,
        ...(tenantId ? { tenant_id: tenantId } : {}),
      },
      select: { customer_name: true },
      distinct: ['customer_name'],
      }),
      prisma.master_party.findMany({
      where: {
        ...(tenantId ? { tenant_id: tenantId } : {}),
        company_id: companyId,
        party_type: 'CUSTOMER',
        status: 'ACTIVE',
      },
      select: { display_name: true, legal_name: true },
      }),
      prisma.crm_customer_inquiry.findMany({
      where: {
        company_id: companyId,
        ...(tenantId ? { tenant_id: tenantId } : {}),
      },
      select: { customer_name: true },
      distinct: ['customer_name'],
      }),
    ]);

    const set = new Set<string>();
    projectCustomers.forEach(p => { if (p.customer_name?.trim()) set.add(p.customer_name.trim()); });
    parties.forEach(p => {
      if (p.display_name?.trim()) set.add(p.display_name.trim());
      if (p.legal_name?.trim()) set.add(p.legal_name.trim());
    });
    crmCustomers.forEach(c => { if (c.customer_name?.trim()) set.add(c.customer_name.trim()); });

    const results = Array.from(set).filter(Boolean).map(name => ({
      name,
      label: name,
      value: name,
    }));

    res.json(results);
  } catch (err) {
    next(err);
  }
});

// Endpoint untuk mendaftarkan klien / customer baru langsung ke database (Tenant & Company Scoped)
/**
 * POST route handler: `/customers`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/customers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, legal_name, tax_number } = req.body;
/**
 * clientName implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `master_party`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
    const clientName = (name || legal_name || '').trim();
    if (!clientName) {
      res.status(400).json({ message: 'Nama klien / customer wajib diisi.' });
      return;
    }

    const tenantId = req.user?.tenant_id;
    const companyId = activeCompanyId(req);
    if (!tenantId) throw new ForbiddenError('Tenant user tidak tersedia.');

    const existing = await prisma.master_party.findFirst({
      where: {
        tenant_id: tenantId,
        company_id: companyId,
        OR: [
          { display_name: { equals: clientName, mode: 'insensitive' } },
          { legal_name: { equals: clientName, mode: 'insensitive' } },
        ],
      },
    });

    if (existing) {
      res.status(200).json({
        id: existing.id,
        name: existing.display_name,
        label: existing.display_name,
        value: existing.display_name,
      });
      return;
    }

    const partyId = crypto.randomUUID();
    const cleanCode = clientName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();
    const newParty = await prisma.master_party.create({
      data: {
        id: partyId,
        tenant_id: tenantId,
        company_id: companyId,
        created_by_id: req.user?.id,
        party_code: `CUST-${cleanCode || Date.now().toString().slice(-4)}`,
        party_type: 'CUSTOMER',
        legal_name: clientName,
        display_name: clientName,
        tax_number: tax_number || '',
        status: 'ACTIVE',
      },
    });

    res.status(201).json({
      id: newParty.id,
      name: newParty.display_name,
      label: newParty.display_name,
      value: newParty.display_name,
    });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// 1. WBS 5-LEVEL HIERARCHY ENDPOINT
// =============================================================================

/**
 * handleHierarchy implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleHierarchy = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await ProjectsService.getProjectHierarchy(req.params.id, activeCompanyId(req));
    res.json(data);
  } catch (err) {
    next(err);
  }
};

const RESERVED_PROJECT_COLLECTION_SEGMENTS = new Set([
  'metadata',
  'summary',
  'party-options',
  'bulk-create',
  'bulk-update',
  'bulk-delete',
]);

const enforceProjectBoundary = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    if (RESERVED_PROJECT_COLLECTION_SEGMENTS.has(String(req.params.id || '').toLowerCase())) {
      return next();
    }
    const companyId = activeCompanyId(req);
    const activeRole = req.user?.active_role_code;
    const isOperationalUser = ([RoleCode.STAFF, RoleCode.SUPERVISOR] as RoleCode[])
      .includes(activeRole as RoleCode) && !req.moduleAccess?.delegated;
    const isAuthorityRead = ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
      && /\/(authority|supervisor)\/?$|\/resources(?:\/[^/]+\/download)?\/?$/.test(req.path);
    // Any project member with view access may add resource documents/links.
    const isResourceContribution = req.method === 'POST' && /\/resources\/?$/.test(req.path);
    if (isResourceContribution) {
      await ProjectsService.assertCanViewProject(req.user, req.params.id, companyId);
    } else if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || (isOperationalUser && !isAuthorityRead)) {
      // Personal task visibility is served through the staff projection. Full
      // project-detail endpoints are reserved for project managers; assigned
      // users may read resource links and authority metadata without receiving
      // project management rights.
      await ProjectsService.assertCanManageProject(req.user, req.params.id, companyId);
    } else {
      await ProjectsService.assertCanViewProject(req.user, req.params.id, companyId);
    }
    next();
  } catch (err) {
    next(err);
  }
};

async function resolveProjectDepartment(
  companyId: string,
  rawDepartmentId: unknown,
): Promise<{ id: string; code: string; name: string } | null> {
  const idOrCode = String(rawDepartmentId ?? '').trim();
  if (!idOrCode) return null;

  const coreDept = await (prisma as any).core_department?.findFirst({
    where: {
      company_id: companyId,
      OR: [{ id: idOrCode }, { code: idOrCode.toUpperCase() }],
    },
    select: { id: true, code: true, name: true },
  });
  if (coreDept) return coreDept;

  const masterCostCenter = await prisma.master_cost_center.findFirst({
    where: {
      company_id: companyId,
      OR: [{ id: idOrCode }, { cost_center_code: idOrCode.toUpperCase() }],
    },
    select: { id: true, cost_center_code: true, cost_center_name: true },
  });
  if (masterCostCenter) {
    return {
      id: masterCostCenter.id,
      code: masterCostCenter.cost_center_code,
      name: masterCostCenter.cost_center_name,
    };
  }

  const masterDept = await prisma.master_department.findFirst({
    where: {
      company_id: companyId,
      OR: [{ id: idOrCode }, { department_code: idOrCode.toUpperCase() }],
    },
    select: { id: true, department_code: true, department_name: true },
  });
  if (masterDept) {
    return {
      id: masterDept.id,
      code: masterDept.department_code,
      name: masterDept.department_name,
    };
  }

  const coreOrg = await prisma.core_organization.findFirst({
    where: {
      company_id: companyId,
      id: idOrCode,
    },
    select: { id: true, organization_code: true, organization_name: true },
  });
  if (coreOrg) {
    return {
      id: coreOrg.id,
      code: coreOrg.organization_code,
      name: coreOrg.organization_name,
    };
  }

  const company = await prisma.core_company.findUnique({
    where: { id: companyId },
    select: { tenant_id: true },
  });
  if (!company?.tenant_id) return null;
  const userWithDept = await prisma.iam_user.findFirst({
    where: {
      id: idOrCode,
      tenant_id: company.tenant_id,
    },
    select: {
      id: true,
      department_id: true,
      department: {
        select: { id: true, code: true, name: true },
      },
    },
  });
  if (userWithDept?.department) {
    const companyMembership = await prisma.iam_user_role.findFirst({
      where: { user_id: userWithDept.id, company_id: companyId },
      select: { id: true },
    });
    if (!companyMembership) return null;
    return {
      id: userWithDept.department.id,
      code: userWithDept.department.code,
      name: userWithDept.department.name,
    };
  }

  return null;
}

const handleAssignProjectDepartment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const projectId = req.params.id;
    const project = await prisma.project_project.findFirst({
      where: { id: projectId, company_id: companyId },
      select: { id: true, company_id: true, tenant_id: true, project_manager_id: true, created_by_id: true },
    });
    if (!project) throw new NotFoundError('Project');

    await ProjectsService.assertCanManageProject(req.user, projectId, companyId);

    const rawDeptId =
      req.body?.department_id !== undefined
        ? req.body.department_id
        : req.body?.cost_center_id;
    const resolved = await resolveProjectDepartment(companyId, rawDeptId);

    const updated = await prisma.project_project.update({
      where: { id: project.id },
      data: {
        cost_center_id: resolved ? resolved.id : null,
      },
    });
    invalidateDashboardCache();

    res.json({
      ...updated,
      department_id: updated.cost_center_id ?? null,
      department_code: resolved?.code ?? null,
      department_name: resolved?.name ?? null,
    });
  } catch (err) {
    next(err);
  }
};

projectsRouter.put('/projects/:id/department', handleAssignProjectDepartment);
projectsRouter.patch('/projects/:id/department', handleAssignProjectDepartment);

projectsRouter.use('/projects/:id', enforceProjectBoundary);

projectsRouter.get('/projects/:id/authority', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authority = await ProjectsService.getProjectAuthority(req.user, req.params.id, activeCompanyId(req));
    res.json(authority);
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/projects/:id/supervisor', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const supervisor = await ProjectsService.getProjectSupervisor(req.params.id, activeCompanyId(req));
    res.json(supervisor);
  } catch (err) {
    next(err);
  }
});

projectsRouter.put('/projects/:id/supervisor', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const supervisor = await ProjectsService.assignProjectSupervisor(
      req.params.id,
      String(req.body.user_id ?? ''),
      String(req.body.reason ?? ''),
      req.user,
      activeCompanyId(req),
    );
    invalidateDashboardCache();
    res.json(supervisor);
  } catch (err) {
    next(err);
  }
});

projectsRouter.delete('/projects/:id/supervisor', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await ProjectsService.revokeProjectSupervisor(
      req.params.id,
      String(req.body?.reason ?? ''),
      req.user,
      activeCompanyId(req),
    );
    invalidateDashboardCache();
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/hierarchy`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/hierarchy', handleHierarchy);
/**
 * GET route handler: `/:id/hierarchy`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/:id/hierarchy', enforceProjectBoundary, handleHierarchy);

// =============================================================================
// 2. PROJECT CUSTOM ACTIONS & METRICS
// =============================================================================

/**
 * POST route handler: `/projects/:id/recalculate_health`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/projects/:id/recalculate_health', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ProjectsService.assertCanManageProject(req.user, req.params.id, companyId);
    const result = await ProjectsService.calculateProjectEVM(req.params.id, new Date(), companyId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/health`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/health', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.calculateProjectEVM(req.params.id, new Date(), activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/evm-metrics`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/evm-metrics', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.calculateProjectEVM(req.params.id, new Date(), activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/evm`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/evm', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.calculateProjectEVM(req.params.id, new Date(), activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/projects/:id/advance_stage`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/projects/:id/advance_stage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.advanceStage({
      projectId: req.params.id,
      targetStage: req.body.stage ?? req.body.target_stage ?? req.body.target_status,
      companyId: activeCompanyId(req),
      userId: activeUserId(req),
      userRole: req.user?.active_role_code ?? req.user?.roles?.[0] ?? '',
      reason: req.body.reason ?? req.body.cancellation_reason,
      poContractNumber: req.body.poContractNumber ?? req.body.po_contract_number,
      notes: req.body.notes,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/projects/:id/advance-stage`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/projects/:id/advance-stage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.advanceStage({
      projectId: req.params.id,
      targetStage: req.body.stage ?? req.body.target_stage ?? req.body.target_status,
      companyId: activeCompanyId(req),
      userId: activeUserId(req),
      userRole: req.user?.active_role_code ?? req.user?.roles?.[0] ?? '',
      reason: req.body.reason ?? req.body.cancellation_reason,
      poContractNumber: req.body.poContractNumber ?? req.body.po_contract_number,
      notes: req.body.notes,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/financial-performance`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/financial-performance', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.calculateProjectEVM(req.params.id, new Date(), activeCompanyId(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/funding_requests`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_project_funding` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/funding_requests', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const [fundings, requests] = await Promise.all([
      prisma.fin_project_funding.findMany({ where: { project_id: req.params.id, company_id: companyId } }),
      prisma.request_ticket.findMany({ where: { project_id: req.params.id, company_id: companyId, request_type: 'FUND_REQUEST', cancelled_at: null }, orderBy: { created_at: 'desc' } }),
    ]);
    const requestIds = requests.map((request) => request.id);
    const workflowIds = requests.map((request) => request.workflow_instance_id);
    const [workflows, requestEvents] = await Promise.all([
      workflowIds.length ? prisma.core_workflow_instance.findMany({ where: { company_id: companyId, id: { in: workflowIds } }, select: { id: true, current_state: true } }) : Promise.resolve([]),
      requestIds.length ? prisma.core_audit_event.findMany({ where: { company_id: companyId, entity_name: 'core_internal_request', event_type: 'CREATE_REQUEST', entity_id: { in: requestIds } }, select: { entity_id: true, after_data: true } }) : Promise.resolve([]),
    ]);
    const workflowById = new Map(workflows.map((workflow) => [workflow.id, workflow.current_state]));
    const eventByRequestId = new Map(requestEvents.map((event) => [event.entity_id, event.after_data as Record<string, any> | null]));
    const fundingRequests = requests.map((request) => {
      const payload = eventByRequestId.get(request.id) ?? {};
      return {
        id: request.id,
        request_number: request.request_number,
        title: request.title,
        description: request.description,
        amount: Number(payload.amount ?? 0),
        category: payload.budget_category ?? 'OPERATIONAL',
        project_id: request.project_id,
        status: workflowById.get(request.workflow_instance_id) ?? request.status,
        created_at: request.created_at,
        source_type: 'REQUEST',
      };
    });
    res.json([...fundingRequests, ...fundings.map((funding) => ({ ...funding, amount: Number(funding.requested_amount ?? 0), category: funding.funding_type, source_type: 'PROJECT_FUNDING' }))]);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/projects/:id/funding_requests`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `project_project`, `fin_project_funding` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/projects/:id/funding_requests', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const project = await prisma.project_project.findFirst({ where: { id: req.params.id, company_id: companyId } });
    if (!project) throw new NotFoundError('Project');
    await ProjectsService.assertCanManageProject(req.user, project.id, companyId);
    const input = validateProjectFundingRequest(req.body ?? {});
    const funding = await prisma.fin_project_funding.create({
      data: {
        id: crypto.randomUUID(),
        tenant_id: project.tenant_id,
        company_id: project.company_id,
        created_by_id: req.user?.id,
        project_id: project.id,
        funding_type: input.category,
        requested_amount: input.amount,
        approved_limit: 0,
        status: 'SUBMITTED',
        purpose: input.description,
        requested_by_id: req.user?.id,
        submitted_at: new Date(),
        review_note: '',
      },
    });
    res.status(201).json(funding);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/projects/:id/update_financials`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `project_project` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/projects/:id/update_financials', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const { budget_amount, contract_amount, target_margin_percent } = req.body;
    const project = await prisma.project_project.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true, source_type: true, sales_order_id: true, budget_amount: true, contract_amount: true },
    });
    if (!project) throw new NotFoundError('Project');
    await ProjectsService.assertCanManageProject(req.user, project.id, companyId);

    const parseFinancialValue = (value: unknown, fieldName: string, maximum?: number): number | undefined => {
      if (value === undefined) return undefined;
      if (value === null || value === '') throw new ValidationError(`${fieldName} harus berupa angka.`);
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0 || (maximum !== undefined && parsed > maximum)) {
        const range = maximum !== undefined ? `0 sampai ${maximum}` : '0 atau lebih';
        throw new ValidationError(`${fieldName} harus berupa angka ${range}.`);
      }
      return parsed;
    };
    const validatedBudget = parseFinancialValue(budget_amount, 'budget_amount');
    const validatedContract = parseFinancialValue(contract_amount, 'contract_amount');
    const validatedMargin = parseFinancialValue(target_margin_percent, 'target_margin_percent', 100);
    const sourceManagedCommercialValues = ['CRM', 'SALES_ORDER'].includes(String(project.source_type ?? '').toUpperCase())
      || Boolean(project.sales_order_id);
    if (sourceManagedCommercialValues
      && ((validatedBudget !== undefined && validatedBudget !== Number(project.budget_amount ?? 0))
        || (validatedContract !== undefined && validatedContract !== Number(project.contract_amount ?? 0)))) {
      throw new ForbiddenError('Anggaran dan nilai kontrak proyek yang berasal dari CRM/Sales Order dikelola dari sumber transaksinya.');
    }
    const updated = await prisma.project_project.update({
      where: { id: project.id },
      data: {
        budget_amount: sourceManagedCommercialValues ? undefined : validatedBudget,
        contract_amount: sourceManagedCommercialValues ? undefined : validatedContract,
        target_margin_percent: validatedMargin,
      },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/costs`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_project_cost_entry`, `project_expense` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/costs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const project = await prisma.project_project.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!project) throw new NotFoundError('Project');
    const [entries, expenses] = await Promise.all([
      prisma.fin_project_cost_entry.findMany({ where: { project_id: project.id, company_id: companyId } }),
      prisma.project_expense.findMany({ where: { project_id: project.id, company_id: companyId } }),
    ]);
    res.json({ entries, expenses });
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/projects/:id/milestones`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `project_milestone` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.get('/projects/:id/milestones', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const milestones = await prisma.project_milestone.findMany({
      where: { project_id: req.params.id, company_id: activeCompanyId(req) },
    });
    res.json(milestones);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// 3. MAIN TASK ACTIONS
// =============================================================================

/**
 * handleAssignMembers implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `project_main_task`, `project_task_assignment`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleAssignMembers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const mainTaskId = req.params.id;
    const companyId = activeCompanyId(req);
    const mainTask = await prisma.project_main_task.findFirst({ where: { id: mainTaskId, company_id: companyId } });
    if (!mainTask) throw new NotFoundError('MainTask');
    await ProjectsService.assertCanManageProject(req.user, mainTask.project_id, companyId);

    const rawUsers = req.body.user_ids ?? req.body.assignee ?? [];
    const requestedUsers = Array.isArray(rawUsers) ? rawUsers : rawUsers == null ? [] : [rawUsers];
    const userIds: string[] = [...new Set(requestedUsers
      .filter((value) => value !== null && value !== undefined)
      .map((value) => String(value).trim())
      .filter(Boolean))];
    const memberships = userIds.length ? await prisma.iam_user_company_membership.findMany({
      where: { company_id: companyId, user_id: { in: userIds }, status: 'ACTIVE' },
      select: { user_id: true },
    }) : [];
    if (memberships.length !== userIds.length) throw new ForbiddenError('Satu atau lebih assignee berada di luar company aktif.');
    await Promise.all(userIds.map((userId) => ProjectsService.assertOperationalCompanyMember(userId, companyId)));

    await prisma.$transaction(async (tx) => {
      // Assignment is additive. Existing Main Task assignments are never
      // replaced by a partial/stale project-member selection. Removal has its
      // own explicit, guarded task-assignment DELETE action.
      const [existingAssignments, existingMembers] = await Promise.all([
        tx.project_task_assignment.findMany({
          where: { main_task_id: mainTaskId, company_id: companyId, assignee_id: { in: userIds } },
          select: { assignee_id: true },
        }),
        mainTask.project_id ? tx.project_member.findMany({
          where: { project_id: mainTask.project_id, company_id: companyId, user_id: { in: userIds } },
          select: { user_id: true },
        }) : Promise.resolve([]),
      ]);
      const assignedIds = new Set(existingAssignments.map((item) => item.assignee_id));
      const memberIds = new Set(existingMembers.map((item) => item.user_id).filter(Boolean));
      const newAssignments = userIds.filter((uid) => !assignedIds.has(uid)).map((uid) => ({
              id: crypto.randomUUID(),
              tenant_id: mainTask.tenant_id,
              company_id: companyId,
              created_by_id: req.user?.id,
              main_task_id: mainTaskId,
              assignee_id: uid,
              assigned_by_id: req.user?.id ?? null,
              assigned_at: new Date(),
      }));
      if (newAssignments.length) await tx.project_task_assignment.createMany({ data: newAssignments, skipDuplicates: true });
      if (mainTask.project_id) {
        const newMembers = userIds.filter((uid) => !memberIds.has(uid)).map((uid) => ({
                id: crypto.randomUUID(),
                tenant_id: mainTask.tenant_id,
                company_id: companyId,
                created_by_id: req.user?.id,
                project_id: mainTask.project_id,
                user_id: uid,
                project_role: 'MEMBER',
                status: 'ACTIVE',
                permissions_json: '{}',
                assigned_at: new Date(),
        }));
        if (newMembers.length) await tx.project_member.createMany({ data: newMembers });
      }
    });

    const updatedAssignments = await prisma.project_task_assignment.findMany({
      where: { main_task_id: mainTaskId, company_id: companyId },
    });
    res.json({ success: true, count: userIds.length, assignments: updatedAssignments });
  } catch (err) {
    next(err);
  }
};

/**
 * POST route handler: `/main-tasks/:id/assign_members`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/main-tasks/:id/assign_members', handleAssignMembers);
/**
 * POST route handler: `/main-tasks/:id/assign-members`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/main-tasks/:id/assign-members', handleAssignMembers);

projectsRouter.get('/assignable-users', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const projectId = typeof req.query.project_id === 'string' ? req.query.project_id : '';
    const isOperationalUser = ([RoleCode.STAFF, RoleCode.SUPERVISOR] as RoleCode[]).includes(req.user?.active_role_code as RoleCode);
    if (!projectId && isOperationalUser) {
      throw new ValidationError('project_id wajib diisi untuk Project Supervisor.');
    }
    if (projectId) {
      await ProjectsService.assertCanAssignProjectMembers(req.user, projectId, companyId);
    } else {
      const managedProjects = await ProjectsService.managedProjectIds(req.user, companyId);
      if (!managedProjects.length) throw new ForbiddenError('Anda tidak memiliki kewenangan assignment project.');
    }
    const memberships = await prisma.iam_user_company_membership.findMany({
      where: { company_id: companyId, status: 'ACTIVE' },
      select: { user_id: true },
    });
    const userIds = memberships.map((membership) => membership.user_id);
    const roleAssignments = userIds.length
      ? await prisma.iam_user_role.findMany({
          where: { company_id: companyId, user_id: { in: userIds } },
          select: { user_id: true, role_id: true },
        })
      : [];
    const roleIds = roleAssignments
      .map((assignment) => assignment.role_id)
      .filter((roleId): roleId is string => Boolean(roleId));
    const roles = roleIds.length
      ? await prisma.iam_role.findMany({
          where: {
            id: { in: roleIds },
            OR: [
              { company_id: companyId },
              { company_id: null },
            ],
            role_code: { in: [RoleCode.STAFF, RoleCode.SUPERVISOR] },
          },
          select: { id: true, role_code: true, role_name: true },
        })
      : [];
    const roleById = new Map(roles.map((role) => [role.id, role]));
    const operationalRoleByUser = new Map<string, (typeof roles)[number]>();
    roleAssignments.forEach((assignment) => {
      const role = assignment.role_id ? roleById.get(assignment.role_id) : undefined;
      if (assignment.user_id && role) operationalRoleByUser.set(assignment.user_id, role);
    });
    const users = userIds.length
      ? await prisma.iam_user.findMany({
          where: { id: { in: userIds }, is_active: true },
          select: {
            id: true,
            email: true,
            username: true,
            full_name: true,
            active_role_id: true,
            department_id: true,
            role_level: true,
            department: {
              select: {
                id: true,
                code: true,
                name: true,
                unit_type: true,
              },
            },
          },
          orderBy: { full_name: 'asc' },
        })
      : [];
    const results = users.flatMap((user) => {
      const role = (user.active_role_id ? roleById.get(user.active_role_id) : undefined)
        ?? operationalRoleByUser.get(user.id);
      const normalizedRoleLevel = String(user.role_level ?? '').toUpperCase();
      const isEligibleByRoleLevel = ['SPV', 'STAFF'].includes(normalizedRoleLevel);
      if (!role && !isEligibleByRoleLevel) return [];
      const fallbackRoleCode = normalizedRoleLevel === 'SPV' ? RoleCode.SUPERVISOR : RoleCode.STAFF;
      const fallbackRoleName = normalizedRoleLevel === 'SPV' ? 'Supervisor' : 'Staff';
      const effectiveRoleCode = role?.role_code ?? fallbackRoleCode;
      const effectiveRoleName =
        normalizedRoleLevel === 'SPV'
          ? 'Supervisor (SPV)'
          : role?.role_name ?? fallbackRoleName;
      return {
        id: user.id,
        email: user.email,
        username: user.username,
        full_name: user.full_name,
        active_role_id: user.active_role_id,
        role_code: effectiveRoleCode,
        role_name: effectiveRoleName,
        role_in_project: effectiveRoleName,
        role_level: normalizedRoleLevel || (effectiveRoleCode === RoleCode.SUPERVISOR ? 'SPV' : 'STAFF'),
        department_id: user.department_id ?? null,
        department_code: user.department?.code ?? null,
        department_name: user.department?.name ?? null,
        department_unit_type: user.department?.unit_type ?? null,
        department: user.department?.name ?? null,
      };
    });
    res.json({ count: results.length, results });
  } catch (err) {
    next(err);
  }
});

/**
 * handleMainTaskOverrideProgress implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleMainTaskOverrideProgress = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const task = await prisma.project_main_task.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!task) throw new NotFoundError('Main task');
    const updated = await ProjectsService.overrideProgress(
      'MAIN',
      req.params.id,
      Number(req.body.progress ?? 0),
      req.body.reason ?? '',
      req.user,
      companyId,
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
};

projectsRouter.post('/main-tasks/:id/override_progress', handleMainTaskOverrideProgress);
projectsRouter.post('/main-tasks/:id/override-progress', handleMainTaskOverrideProgress);

/**
 * POST route handler: `/main-tasks/:id/override_progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
/**
 * POST route handler: `/main-tasks/:id/override-progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */

// =============================================================================
// 4. WEEKLY TASK ACTIONS
// =============================================================================

/**
 * handleWeeklyTaskOverrideProgress implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleWeeklyTaskOverrideProgress = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const task = await prisma.project_weekly_task.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!task) throw new NotFoundError('Weekly task');
    const updated = await ProjectsService.overrideProgress(
      'WEEKLY',
      req.params.id,
      Number(req.body.progress ?? 0),
      req.body.reason ?? '',
      req.user,
      companyId,
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
};

projectsRouter.post('/weekly-tasks/:id/override_progress', handleWeeklyTaskOverrideProgress);
projectsRouter.post('/weekly-tasks/:id/override-progress', handleWeeklyTaskOverrideProgress);

/**
 * POST route handler: `/weekly-tasks/:id/override_progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
/**
 * POST route handler: `/weekly-tasks/:id/override-progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */

// =============================================================================
// 5. DAILY TASK ACTIONS
// =============================================================================

/**
 * handleUpdateDailyProgress implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleUpdateDailyProgress = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await ProjectsService.updateDailyTaskProgress(req.params.id, req.body, req.user, activeCompanyId(req));
    res.json(updated);
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH route handler: `/daily-tasks/:id/update_progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.patch('/daily-tasks/:id/update_progress', handleUpdateDailyProgress);
/**
 * PATCH route handler: `/daily-tasks/:id/update-progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.patch('/daily-tasks/:id/update-progress', handleUpdateDailyProgress);
/**
 * POST route handler: `/daily-tasks/:id/update_progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/update_progress', handleUpdateDailyProgress);
/**
 * POST route handler: `/daily-tasks/:id/update-progress`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/update-progress', handleUpdateDailyProgress);

/**
 * handleReportBlocked implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleReportBlocked = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const task = await prisma.project_daily_task.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!task) throw new NotFoundError('Daily task');
    const updated = await ProjectsService.reportBlocked(req.params.id, req.body.reason ?? '', req.user, companyId);
    res.json(updated);
  } catch (err) {
    next(err);
  }
};

/**
 * POST route handler: `/daily-tasks/:id/report_blocked`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/report_blocked', handleReportBlocked);
/**
 * POST route handler: `/daily-tasks/:id/report-blocked`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/report-blocked', handleReportBlocked);

/**
 * handleRequestTransfer implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleRequestTransfer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const task = await prisma.project_daily_task.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!task) throw new NotFoundError('Daily task');
    const targetUserId = req.body.target_user_id ?? req.body.target_user ?? req.body.to_user;
    const result = await ProjectsService.requestTaskTransfer(
      req.params.id,
      targetUserId,
      req.body.reason ?? '',
      req.user,
      companyId,
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
};

/**
 * POST route handler: `/daily-tasks/:id/request_transfer`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/request_transfer', handleRequestTransfer);
/**
 * POST route handler: `/daily-tasks/:id/request-transfer`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/request-transfer', handleRequestTransfer);

/**
 * handleDirectReassign implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleDirectReassign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const task = await prisma.project_daily_task.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!task) throw new NotFoundError('Daily task');
    const targetUserId = req.body.target_user_id ?? req.body.target_user ?? req.body.to_user;
    const result = await ProjectsService.directReassign(
      req.params.id,
      targetUserId,
      req.body.reason ?? '',
      req.user,
      companyId,
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
};

/**
 * POST route handler: `/daily-tasks/:id/direct_reassign`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/direct_reassign', handleDirectReassign);
/**
 * POST route handler: `/daily-tasks/:id/direct-reassign`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/daily-tasks/:id/direct-reassign', handleDirectReassign);

// =============================================================================
// 6. TASK TRANSFER REQUEST ACTIONS
// =============================================================================

/**
 * POST route handler: `/task-transfers/:id/approve`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/task-transfers/:id/approve', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.processTransferApproval(
      req.params.id,
      true,
      req.user,
      req.body.review_note ?? '',
      activeCompanyId(req),
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/task-transfers/:id/reject`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/task-transfers/:id/reject', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ProjectsService.processTransferApproval(
      req.params.id,
      false,
      req.user,
      req.body.review_note ?? '',
      activeCompanyId(req),
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/task-transfers/:id/cancel`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `project_task_transfer_request` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
projectsRouter.post('/task-transfers/:id/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const transfer = await prisma.project_task_transfer_request.findFirst({
      where: { id: req.params.id, company_id: companyId, requested_by_id: req.user?.id, status: 'PENDING' },
      select: { id: true },
    });
    if (!transfer) throw new NotFoundError('TaskTransferRequest');
    const result = await prisma.project_task_transfer_request.update({
      where: { id: transfer.id },
      data: { status: 'CANCELLED' },
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// 7. TASK CRUD ROUTERS (WITH BOTTOM-UP PROGRESS ROLLUP & KEY MAPPINGS)
// =============================================================================

// Helper to normalize Main Tasks
projectsRouter.use('/main-tasks', createCrudRouter({
  modelName: 'project_main_task',
  searchFields: ['name', 'description'],
  accessWhere: async (req) => ProjectsService.mainTaskAccessWhere(req.user, activeCompanyId(req)),
  beforeCreate: async (req, data) => {
    // Canonicalize the project relation before any validation or generic CRUD
    // normalization. New clients send project_id; legacy clients may still send
    // project. A conflicting pair is rejected instead of depending on field
    // ordering or a later alias-cleanup step.
    const canonicalProjectId = String(data.project_id ?? req.body.project_id ?? '').trim();
    const legacyProjectId = String(data.project ?? req.body.project ?? '').trim();
    if (canonicalProjectId && legacyProjectId && canonicalProjectId !== legacyProjectId) {
      throw new ValidationError('Project Main Task tidak konsisten.');
    }
    data.project_id = canonicalProjectId || legacyProjectId;
    delete data.project;
    if (data.title && !data.name) data.name = data.title;
    if (!String(data.name ?? '').trim()) throw new ValidationError('Nama Main Task wajib diisi.');
    data.name = String(data.name).trim();
    data.description = String(data.description ?? '').trim();
    // Preserve the established API contract used by older deployed frontend
    // bundles: omitted weight defaults to 10. Explicit values remain strict.
    data.weight = data.weight === undefined || data.weight === null || data.weight === ''
      ? 10
      : validateMainTaskWeight(data.weight);
    const priority = String(data.priority ?? 'MEDIUM').toUpperCase();
    if (!['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority)) {
      throw new ValidationError('Prioritas Main Task tidak valid.');
    }
    data.priority = priority;
    const projectId = String(data.project_id ?? '').trim();
    const project = projectId
      ? await prisma.project_project.findFirst({
          where: { id: projectId, company_id: activeCompanyId(req) },
          select: { id: true, tenant_id: true, company_id: true },
        })
      : null;
    if (!project) throw new ValidationError('Project induk tidak valid atau berada di luar company aktif.');
    const tenantId = activeTenantId(req);
    const companyId = activeCompanyId(req);
    if (project.tenant_id !== tenantId || project.company_id !== companyId) {
      throw new ValidationError('Scope tenant/company Project tidak sesuai dengan context aktif.');
    }
    data.tenant_id = project.tenant_id;
    data.company_id = project.company_id;
    await ProjectsService.assertCanManageProject(req.user, project.id, activeCompanyId(req));
    const costOwnerDivisionId = String(data.cost_owner_division_id ?? '').trim();
    if (costOwnerDivisionId) {
      const division = await prisma.core_organization.findFirst({
        where: {
          id: costOwnerDivisionId,
          tenant_id: project.tenant_id,
          company_id: project.company_id,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      if (division) {
        data.cost_owner_division_id = division.id;
      } else {
        const dept = await resolveProjectDepartment(project.company_id ?? companyId, costOwnerDivisionId);
        data.cost_owner_division_id = dept ? dept.id : null;
      }
    } else {
      data.cost_owner_division_id = null;
    }
    if (!data.created_by_id && req.user?.id) data.created_by_id = req.user.id;
    // Progress is derived from Weekly Tasks; API payloads cannot seed it.
    data.progress = 0;
    if (!data.status) data.status = 'PLANNED';
    // Manual progress overrides are no longer part of the public contract.
    // New Main Tasks must always participate in the automatic WBS roll-up.
    data.is_progress_overridden = false;
    data.override_reason = '';
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await ProjectsService.assertCanManageProject(req.user, existing.project_id, activeCompanyId(req));
    if (data.project && !data.project_id) data.project_id = data.project;
    delete data.project;
    delete data.project_id;
    if (data.title && !data.name) data.name = data.title;
    if (data.name !== undefined) {
      data.name = String(data.name).trim();
      if (!data.name) throw new ValidationError('Nama Main Task wajib diisi.');
    }
    if (data.weight !== undefined) data.weight = validateMainTaskWeight(data.weight);
    if (data.priority !== undefined) {
      const priority = String(data.priority).toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority)) {
        throw new ValidationError('Prioritas Main Task tidak valid.');
      }
      data.priority = priority;
    }
    if (data.cost_owner_division_id !== undefined) {
      const divisionId = String(data.cost_owner_division_id ?? '').trim();
      if (!divisionId) {
        data.cost_owner_division_id = null;
      } else {
        const division = await prisma.core_organization.findFirst({
          where: {
            id: divisionId,
            tenant_id: activeTenantId(req),
            company_id: activeCompanyId(req),
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (division) {
          data.cost_owner_division_id = division.id;
        } else {
          const dept = await resolveProjectDepartment(activeCompanyId(req), divisionId);
          data.cost_owner_division_id = dept ? dept.id : null;
        }
      }
    }
    delete data.progress;
    delete data.is_progress_overridden;
    delete data.override_reason;
    return data;
  },
  beforeDelete: async (req, existing) => {
    await ProjectsService.assertCanManageProject(req.user, existing.project_id, activeCompanyId(req));
    const companyId = activeCompanyId(req);
    const [weeklyTaskCount, assignmentCount] = await Promise.all([
      prisma.project_weekly_task.count({
        where: { main_task_id: existing.id, company_id: companyId },
      }),
      prisma.project_task_assignment.count({
        where: { main_task_id: existing.id, company_id: companyId },
      }),
    ]);
    if (weeklyTaskCount > 0 || assignmentCount > 0) {
      throw new ConflictError(
        `Main Task tidak dapat dihapus karena masih memiliki ${weeklyTaskCount} Weekly Task dan ${assignmentCount} assignment. Hapus child task dan assignment terlebih dahulu.`,
      );
    }
  },
  afterCreate: async (req, rec) => {
    await ProjectsService.recalculateTaskTree({ mainTaskId: rec.id, companyId: activeCompanyId(req) });
  },
  afterUpdate: async (req, rec) => {
    await ProjectsService.recalculateTaskTree({ mainTaskId: rec.id, companyId: activeCompanyId(req) });
  },
}));

// Helper to normalize Weekly Tasks
projectsRouter.get('/weekly-tasks/periods', (req, res, next) => {
  try { res.json(weeklyPeriodCalendar(req.query.month, req.query.today)); }
  catch (error) { next(error); }
});

projectsRouter.get('/weekly-tasks/review-workspace', async (req, res, next) => {
  try { res.json(await ProjectsService.weeklyReviewWorkspace(req.user, activeCompanyId(req))); }
  catch (error) { next(error); }
});

projectsRouter.post('/weekly-tasks/:id/review', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const task = await prisma.project_weekly_task.findFirst({
      where: { id: req.params.id, company_id: companyId },
      select: { id: true },
    });
    if (!task) throw new NotFoundError('Weekly task');
    const result = await ProjectsService.reviewWeeklyTask(req.params.id, req.body.decision, req.user, companyId);
    invalidateDashboardCache();
    res.json(result);
  } catch (error) { next(error); }
});

projectsRouter.use('/weekly-tasks', createCrudRouter({
  modelName: 'project_weekly_task',
  searchFields: ['target_description'],
  ignoredFilterFields: ['period_month', 'period_week'],
  accessWhere: async (req) => {
    const access = await ProjectsService.weeklyTaskAccessWhere(req.user, activeCompanyId(req));
    const period = req.method === 'GET' && req.path === '/'
      ? weeklyPeriodWhere(req.query.period_month, req.query.period_week) : {};
    return Object.keys(period).length ? { AND: [access, period] } : access;
  },
  beforeCreate: async (req, data) => {
    if (data.main_task && !data.main_task_id) data.main_task_id = data.main_task;
    if (req.body.main_task && !data.main_task_id) data.main_task_id = req.body.main_task;
    const mainTaskId = String(data.main_task_id ?? '');
    const mainTask = mainTaskId
      ? await prisma.project_main_task.findFirst({
          where: { id: mainTaskId, company_id: activeCompanyId(req) },
          select: { id: true, project_id: true, tenant_id: true, company_id: true },
        })
      : null;
    if (!mainTask) throw new ValidationError('Main Task tidak valid atau berada di luar company aktif.');
    const tenantId = activeTenantId(req);
    const companyId = activeCompanyId(req);
    if (mainTask.tenant_id !== tenantId || mainTask.company_id !== companyId) {
      throw new ValidationError('Scope Main Task tidak sesuai dengan tenant/company aktif.');
    }
    data.tenant_id = mainTask.tenant_id;
    data.company_id = mainTask.company_id;
    if (data.assignee && !data.assignee_id) data.assignee_id = data.assignee;
    // Personal submissions may omit the PIC; the existing policy still rejects
    // an explicit different user and keeps PM-created assignments unchanged.
    if (!data.assignee_id && !await ProjectsService.hasProjectManagementAuthority(req.user, mainTask.project_id, companyId)) {
      data.assignee_id = req.user!.id;
    }
    if (!data.assignee_id) throw new ValidationError('Assignee Weekly Task wajib dipilih dari assignment Main Task.');
    const creationStatus = await ProjectsService.weeklyCreationStatus(req.user, mainTask, companyId, String(data.assignee_id));
    await ProjectsService.assertOperationalCompanyMember(String(data.assignee_id), activeCompanyId(req));
    const assignment = await prisma.project_task_assignment.findFirst({
      where: {
        main_task_id: mainTaskId,
        assignee_id: String(data.assignee_id),
        company_id: activeCompanyId(req),
      },
      select: { id: true },
    });
    if (!assignment) {
      throw new ValidationError('Assignee Weekly Task harus sudah ditugaskan pada Main Task yang sama.');
    }
    if (!data.target_description && data.target_output) data.target_description = data.target_output;
    if (!String(data.target_description ?? '').trim()) throw new ValidationError('Target mingguan wajib diisi.');
    data.target_description = String(data.target_description).trim();
    // Creation time only supplies a default when callers do not provide an
    // execution window. Explicit dates from the editable form are authoritative.
    if (!data.start_date && !data.end_date) {
      const suggestedPeriod = weeklyWorkPeriodForTimestamp(new Date());
      data.start_date = suggestedPeriod.start;
      data.end_date = suggestedPeriod.end;
    }
    const schedule = validateWeeklyTaskFields(data);
    data.week_number = schedule.weekNumber;
    // Progress is derived from Daily Tasks; API payloads cannot seed it.
    data.progress = 0;
    data.status = creationStatus;
    data.created_by_id = req.user!.id;
    // Weekly progress is controlled by Daily Task completion only. Ignoring
    // caller-supplied override flags prevents a hidden manual-progress path.
    data.is_progress_overridden = false;
    data.override_reason = '';
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    const mainTask = await prisma.project_main_task.findFirst({
      where: { id: existing.main_task_id, company_id: activeCompanyId(req) },
      select: { id: true, project_id: true },
    });
    if (!mainTask) throw new ValidationError('Hierarchy Weekly Task tidak valid.');
    await ProjectsService.assertCanManageProject(req.user, mainTask.project_id, activeCompanyId(req));
    if (['PENDING_APPROVAL', 'REJECTED'].includes(existing.status) || ['PENDING_APPROVAL', 'REJECTED'].includes(String(data.status))) {
      throw new ValidationError('Gunakan aksi approval untuk Weekly Task yang menunggu review; target yang ditolak tidak dapat diedit.');
    }
    if (data.main_task && !data.main_task_id) data.main_task_id = data.main_task;
    if (data.assignee && !data.assignee_id) data.assignee_id = data.assignee;
    if (data.target_description !== undefined) {
      data.target_description = String(data.target_description).trim();
      if (!data.target_description) throw new ValidationError('Target mingguan wajib diisi.');
    }
    const schedule = validateWeeklyTaskFields({ ...existing, ...data });
    if (data.week_number !== undefined) data.week_number = schedule.weekNumber;
    delete data.main_task;
    delete data.main_task_id;
    delete data.assignee;
    delete data.assignee_id;
    delete data.progress;
    delete data.is_progress_overridden;
    delete data.override_reason;
    return weeklyPlanningPatch(data);
  },
  beforeDelete: async (req, existing) => {
    const mainTask = await prisma.project_main_task.findFirst({
      where: { id: existing.main_task_id, company_id: activeCompanyId(req) },
      select: { project_id: true },
    });
    await ProjectsService.assertCanManageProject(req.user, mainTask?.project_id, activeCompanyId(req));
    const dailyTaskCount = await prisma.project_daily_task.count({
      where: { weekly_task_id: existing.id, company_id: activeCompanyId(req) },
    });
    if (dailyTaskCount > 0) {
      throw new ConflictError(
        `Weekly Task tidak dapat dihapus karena masih memiliki ${dailyTaskCount} Daily Task. Hapus Daily Task terlebih dahulu.`,
      );
    }
  },
  afterCreateInTransaction: async (req, rec, tx) => {
    await ProjectsService.recalculateTaskTree({ weeklyTaskId: rec.id, companyId: activeCompanyId(req) }, tx);
    await ProjectsService.notifyWeeklyTarget(tx, rec, req.user, 'CREATED');
  },
  afterUpdate: async (req, rec) => {
    await ProjectsService.recalculateTaskTree({ weeklyTaskId: rec.id, companyId: activeCompanyId(req) });
  },
}));

// Helper to normalize Daily Tasks
// Reuse the owner-only domain command for ordinary edits as well. Generic CRUD
// previously ignored operational fields and skipped output comparison updates.
projectsRouter.put('/daily-tasks/:id', (req, res, next) =>
  req.params.id === 'bulk-update' ? next() : handleUpdateDailyProgress(req, res, next),
);
projectsRouter.patch('/daily-tasks/:id', (req, res, next) =>
  req.params.id === 'bulk-update' ? next() : handleUpdateDailyProgress(req, res, next),
);
projectsRouter.delete('/daily-tasks/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await ProjectsService.deleteDailyTask(req.params.id, req.user, activeCompanyId(req));
    invalidateDashboardCache();
    res.status(204).send();
  } catch (error) { next(error); }
});

projectsRouter.use('/daily-tasks', createCrudRouter({
  modelName: 'project_daily_task',
  searchFields: [
    'title',
    'description',
    'output_target',
    'notes',
    'output_result',
    'time_slot',
    'block_reason',
  ],
  accessWhere: async (req) => ProjectsService.dailyTaskAccessWhere(req.user, activeCompanyId(req)),
  beforeCreate: async (req, data) => {
    if (data.weekly_task && !data.weekly_task_id) data.weekly_task_id = data.weekly_task;
    if (req.body.weekly_task && !data.weekly_task_id) data.weekly_task_id = req.body.weekly_task;
    const companyId = activeCompanyId(req);
    const tenantId = activeTenantId(req);
    const weeklyTaskId = String(data.weekly_task_id ?? '');
    const weeklyTask = weeklyTaskId
      ? await prisma.project_weekly_task.findFirst({
          where: {
            id: weeklyTaskId,
            tenant_id: tenantId,
            company_id: companyId,
          },
        })
      : null;
    if (!weeklyTask) throw new ValidationError('Weekly Task tidak valid atau berada di luar company aktif.');
    ProjectsService.assertWeeklyTaskActive(weeklyTask.status);
    if (!weeklyTask.tenant_id || !weeklyTask.company_id) {
      throw new ValidationError('Weekly Task belum memiliki tenant/company scope yang valid.');
    }
    data.tenant_id = weeklyTask.tenant_id;
    data.company_id = weeklyTask.company_id;
    const mainTask = await prisma.project_main_task.findFirst({
      where: { id: weeklyTask.main_task_id, company_id: companyId },
      select: { id: true, project_id: true },
    });
    if (!mainTask) throw new ValidationError('Main Task induk tidak valid.');

    // Daily Task is personal execution data, not a management privilege.
    // Any authenticated company user may create one only when they own the
    // approved Weekly Task. The owner
    // is always forced to the caller below, so elevated roles cannot create a
    // Daily Task on behalf of somebody else.
    if (!req.user?.id || isSuperAdmin(req.user.roles)) {
      throw new ForbiddenError('Daily Task dibuat dan dikelola sendiri oleh user company pemilik Weekly Task.');
    }
    if (weeklyTask.assignee_id !== req.user.id) {
      throw new ForbiddenError('Anda hanya dapat membuat Daily Task pada Weekly Task milik Anda.');
    }
    // Ownership of an approved Weekly is sufficient for personal Daily execution;
    // legacy Main Task assignments may be missing despite a valid Weekly owner.
    await ProjectsService.assertCanViewProject(req.user, mainTask.project_id, companyId);
    data.owner_id = req.user.id;
    await ProjectsService.assertActiveCompanyMember(String(data.owner_id ?? ''), companyId);
    if (!data.title && data.activity_input) data.title = data.activity_input;
    if (!String(data.title ?? '').trim()) throw new ValidationError('Aktivitas harian wajib diisi.');
    if (data.description === undefined) data.description = '';
    if (!String(data.time_slot ?? '').trim()) throw new ValidationError('Slot waktu aktivitas wajib diisi.');
    const outputResult = String(data.output_result ?? '').trim();
    data.output_result = outputResult;
    const outputTarget = String(data.output_target ?? '').trim();
    if (!outputTarget) throw new ValidationError('Output Target wajib diisi agar hasil pekerjaan dapat dibandingkan.');
    data.output_target = outputTarget;
    const comparison = compareTaskOutput(outputTarget, outputResult);
    data.output_similarity_score = comparison.score;
    data.output_review_category = comparison.category;
    if (data.notes === undefined) data.notes = '';
    if (data.is_blocked === undefined) data.is_blocked = false;
    if (data.block_reason === undefined) data.block_reason = '';

    // Normalize status
    const st = String(data.status ?? '').toUpperCase();
    if (['DONE', 'COMPLETED', 'SELESAI'].includes(st)) {
      if (!outputResult) throw new ValidationError('Output Hasil wajib diisi sebelum Daily Task dapat diselesaikan.');
      data.status = 'COMPLETED';
      if (data.progress === undefined) data.progress = 100;
    } else if (['ON_PROGRESS', 'PENDING', 'IN PROGRESS', 'ON-PROGRESS'].includes(st)) {
      data.status = 'IN_PROGRESS';
    } else if (['NOT_STARTED', 'NOT DONE', 'BELUM'].includes(st)) {
      data.status = 'NOT_STARTED';
      if (data.progress === undefined) data.progress = 0;
    } else if (!data.status) {
      data.status = 'IN_PROGRESS';
    }
    if (!['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED'].includes(String(data.status))) {
      throw new ValidationError('Status Daily Task tidak valid.');
    }
    if (data.progress === undefined) data.progress = 0;
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await ProjectsService.assertCanOperateDailyTask(existing.id, req.user, activeCompanyId(req));
    // Hierarchy and ownership changes must use the audited assignment/transfer actions.
    delete data.weekly_task;
    delete data.weekly_task_id;
    delete data.owner;
    delete data.owner_id;
    // Progress and operational status are derived by the dedicated action/checklist path.
    delete data.progress;
    delete data.status;
    delete data.is_blocked;
    delete data.block_reason;
    delete data.output_target;
    delete data.output_similarity_score;
    delete data.output_review_category;
    if (data.activity_input && !data.title) data.title = data.activity_input;
    return data;
  },
  beforeDelete: async (req, existing) => {
    await ProjectsService.assertCanOperateDailyTask(existing.id, req.user, activeCompanyId(req));
  },
  afterCreate: async (req, rec) => {
    await ProjectsService.recalculateTaskTree({ dailyTaskId: rec.id, companyId: activeCompanyId(req) });
  },
  afterUpdate: async (req, rec) => {
    await ProjectsService.recalculateTaskTree({ dailyTaskId: rec.id, companyId: activeCompanyId(req) });
  },
}));

// Task Assignments with alias mapping
projectsRouter.use('/task-assignments', createCrudRouter({
  modelName: 'project_task_assignment',
  accessWhere: async (req) => ProjectsService.taskAssignmentAccessWhere(req.user, activeCompanyId(req)),
  beforeCreate: async () => {
    throw new ValidationError('Assignment harus dibuat melalui aksi assign-members pada Main Task.');
  },
  beforeUpdate: async () => {
    throw new ValidationError('Assignment tidak dapat diubah langsung. Gunakan aksi assign-members pada Main Task.');
  },
  beforeDelete: async (req, existing) => {
    const companyId = activeCompanyId(req);
    const mainTask = await prisma.project_main_task.findFirst({
      where: { id: existing.main_task_id, company_id: companyId },
      select: { project_id: true },
    });
    if (!mainTask) throw new NotFoundError('MainTask');
    await ProjectsService.assertCanManageProject(req.user, mainTask.project_id, companyId);
    const linkedWeeklyTask = await prisma.project_weekly_task.findFirst({
      where: {
        main_task_id: existing.main_task_id,
        assignee_id: existing.assignee_id,
        company_id: companyId,
      },
      select: { id: true },
    });
    if (linkedWeeklyTask) {
      throw new ConflictError('Assignment masih digunakan Weekly Task. Hapus Weekly Task terkait terlebih dahulu.');
    }
  },
}));

// Task Transfers
projectsRouter.use('/task-transfers', createCrudRouter({
  modelName: 'project_task_transfer_request',
  readOnly: true,
  accessWhere: async (req) => ProjectsService.taskTransferAccessWhere(req.user, activeCompanyId(req)),
}));

// =============================================================================
// 8. OTHER DOMAIN CRUD VIEWSETS
// =============================================================================

projectsRouter.get('/dashboard/financial-summary', async (req: Request, res: Response, next: NextFunction) => {
  try { res.json(await ProjectsService.getFinancialSummary(req.user, activeCompanyId(req))); }
  catch (err) { next(err); }
});

projectsRouter.get('/:id/financial-summary', async (req: Request, res: Response, next: NextFunction) => {
  try { res.json(await ProjectsService.getFinancialSummary(req.user, activeCompanyId(req), req.params.id)); }
  catch (err) { next(err); }
});

// =============================================================================
// STAFF PROJECT OVERVIEW
// =============================================================================

projectsRouter.get(
  '/staff/project-overview',

  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const projectsAssignment = (req.user?.module_assignments ?? []).find(
        (assignment: any) =>
          String(assignment.module_code || '').toUpperCase() === 'PROJECTS'
          && String(assignment.status || '').toUpperCase() === 'ACTIVE',
      );
      const isAssignedStaff = Boolean(
        projectsAssignment
        && (
          Number(projectsAssignment.tier_level) === 3
          || String(projectsAssignment.legacy_role_code || '').toUpperCase() === RoleCode.STAFF
        ),
      );
      if (req.user?.active_role_code !== RoleCode.STAFF && !isAssignedStaff) {
        throw new ForbiddenError(
          'Endpoint ini hanya tersedia untuk Staff.',
        );
      }

      const companyId =
        activeCompanyId(req);

      const tenantId =
        activeTenantId(req);

      const userId =
        activeUserId(req);

      /**
       * Gunakan resource scope project yang sudah
       * dimiliki ProjectsService.
       */
      const projectWhere =
        await ProjectsService.projectAccessWhere(
          req.user,
          companyId,
        );

      /**
       * SAFE STAFF PROJECT PROJECTION.
       *
       * Tidak ada:
       * - customer_name
       * - description internal
       * - budget_amount
       * - contract_amount
       * - margin
       * - PM financial fields
       */
      const projects =
        await prisma.project_project.findMany({
          where: {
            company_id: companyId,
            ...projectWhere,
          },

          select: {
            id:
              true,

            project_code:
              true,

            project_name:
              true,

            planned_start_date:
              true,

            planned_end_date:
              true,

            actual_start_date:
              true,

            actual_end_date:
              true,

            progress_percent:
              true,

            status:
              true,

            lifecycle_status:
              true,

            health_status:
              true,

            cost_center_id:
              true,
          },

          orderBy: [
            {
              planned_end_date:
                'asc',
            },

            {
              id:
                'asc',
            },
          ],
        });

      const projectIds =
        projects.map(
          (project) =>
            project.id,
        );

      if (
        projectIds.length === 0
      ) {
        return res.json({
          projects:
            [],

          mainTasks:
            [],

          weeklyTasks:
            [],

          dailyTasks:
            [],

          milestones:
            [],
        });
      }

      /**
       * Main Task assignment Staff.
       */
      const assignments =
        await prisma.project_task_assignment.findMany({
          where: {
            tenant_id:
              tenantId,

            company_id:
              companyId,

            assignee_id:
              userId,
          },

          select: {
            main_task_id:
              true,
          },
        });

      const mainTaskIds = Array.from(
        new Set(
          assignments
            .map(
              (assignment) =>
                assignment.main_task_id,
            )
            .filter(
              (
                id,
              ): id is string =>
                Boolean(id),
            ),
        ),
      );

      const [
        mainTasks,
        weeklyTasks,
        dailyTasks,
        milestones,
      ] =
        await Promise.all([
          /**
           * Only assigned Main Tasks.
           */
          mainTaskIds.length
            ? prisma.project_main_task.findMany({
                where: {
                  tenant_id:
                    tenantId,

                  company_id:
                    companyId,

                  project_id: {
                    in:
                      projectIds,
                  },

                  id: {
                    in:
                      mainTaskIds,
                  },
                },

                select: {
                  id:
                    true,

                  project_id:
                    true,

                  name:
                    true,

                  description:
                    true,

                  priority:
                    true,

                  start_date:
                    true,

                  due_date:
                    true,

                  progress:
                    true,

                  status:
                    true,
                },

                orderBy: {
                  due_date:
                    'asc',
                },
              })
            : Promise.resolve(
                [],
              ),

          /**
           * Include every Weekly Task assigned to Staff, including when its
           * parent Main Task is assigned to a different team member.
           */
          prisma.project_weekly_task.findMany({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              assignee_id:
                userId,
            },

            select: {
              id:
                true,

              main_task_id:
                true,

              assignee_id:
                true,

              week_number:
                true,

              start_date:
                true,

              end_date:
                true,

              target_description:
                true,

              progress:
                true,

              status:
                true,
            },

            orderBy: {
              start_date:
                'asc',
            },
          }),

          /**
           * Only Daily Tasks owned by Staff.
           */
          prisma.project_daily_task.findMany({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              owner_id:
                userId,
            },

            select: {
              id:
                true,

              weekly_task_id:
                true,

              owner_id:
                true,

              title:
                true,

              description:
                true,

              planned_date:
                true,

              time_slot:
                true,

              output_result:
                true,

              notes:
                true,

              progress:
                true,

              status:
                true,

              is_blocked:
                true,

              block_reason:
                true,
            },

            orderBy: {
              planned_date:
                'asc',
            },
          }),

          /**
           * Timeline project yang memang bisa dilihat Staff.
           */
          prisma.project_milestone.findMany({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              project_id: {
                in:
                  projectIds,
              },
            },

            select: {
              id:
                true,

              project_id:
                true,

              milestone_name:
                true,

              planned_date:
                true,

              actual_date:
                true,

              weight_percent:
                true,

              status:
                true,
            },

            orderBy: {
              planned_date:
                'asc',
            },
          }),
        ]);

      // Keep parent project context for directly assigned Weekly Tasks and
      // Daily Tasks, even when the Staff member is not assigned to the parent
      // Main Task itself.
      const dailyWeeklyIds = Array.from(new Set(dailyTasks.map((task) => task.weekly_task_id)));
      const dailyParentWeeklies = dailyWeeklyIds.length
        ? await prisma.project_weekly_task.findMany({
            where: { tenant_id: tenantId, company_id: companyId, id: { in: dailyWeeklyIds } },
            select: { id: true, main_task_id: true },
          })
        : [];
      const contextMainTaskIds = Array.from(new Set([
        ...weeklyTasks.map((task) => task.main_task_id),
        ...dailyParentWeeklies.map((task) => task.main_task_id),
      ].filter((id): id is string => Boolean(id))));
      let contextMainTasks: any[] = [...mainTasks];
      const knownMainTaskIds = new Set(contextMainTasks.map((task) => task.id));
      const missingMainTaskIds = contextMainTaskIds.filter((id) => !knownMainTaskIds.has(id));
      if (missingMainTaskIds.length) {
        const parentMainTasks = await prisma.project_main_task.findMany({
          where: {
            tenant_id: tenantId,
            company_id: companyId,
            project_id: { in: projectIds },
            id: { in: missingMainTaskIds },
          },
          select: {
            id: true,
            project_id: true,
            name: true,
            description: true,
            priority: true,
            start_date: true,
            due_date: true,
            progress: true,
            status: true,
          },
        });
        contextMainTasks = [...contextMainTasks, ...parentMainTasks];
      }
      const mainProjectById = new Map(contextMainTasks.map((task) => [task.id, task.project_id]));
      const mainTaskByWeeklyId = new Map([
        ...weeklyTasks.map((task) => [task.id, task.main_task_id] as const),
        ...dailyParentWeeklies.map((task) => [task.id, task.main_task_id] as const),
      ]);
      const scopedDailyTasks = dailyTasks.map((task) => ({
        ...task,
        project_id: mainProjectById.get(mainTaskByWeeklyId.get(task.weekly_task_id) ?? '') ?? null,
      }));
      const projectMemberships = await prisma.project_member.findMany({
        where: { tenant_id: tenantId, company_id: companyId, user_id: userId, status: 'ACTIVE' },
        select: { project_id: true },
      });
      const assignedProjectIds = Array.from(new Set([
        ...projectMemberships.map((membership) => membership.project_id),
        ...contextMainTasks.map((task) => task.project_id),
      ].filter((id): id is string => Boolean(id))));

      return res.json({
        projects,

        assignedProjectIds,

        mainTasks: contextMainTasks,

        assignedMainTaskIds: mainTaskIds,

        weeklyTasks,

        dailyTasks: scopedDailyTasks,

        milestones,
      });
    } catch (err) {
      return next(err);
    }
  },
);

projectsRouter.get('/projects/:id/resources', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const resources = await prisma.project_resource_document.findMany({
      where: {
        project_id: req.params.id,
        tenant_id: activeTenantId(req),
        company_id: activeCompanyId(req),
      },
      orderBy: { created_at: 'desc' },
    });
    res.json(resources);
  } catch (err) {
    next(err);
  }
});

const PROJECT_RESOURCE_UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'project-resources');
const PROJECT_RESOURCE_MAX_BYTES = 200 * 1024 * 1024;
const PROJECT_RESOURCE_ALLOWED_EXT = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.csv', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.zip', '.rar',
]);

function sanitizeResourceFileName(rawName: string): string {
  const base = path.basename(rawName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'file';
}

function projectResourceFileDir(companyId: string, projectId: string): string {
  return path.join(
    PROJECT_RESOURCE_UPLOAD_ROOT,
    companyId.replace(/[^a-zA-Z0-9_-]/g, '_'),
    projectId.replace(/[^a-zA-Z0-9_-]/g, '_'),
  );
}

projectsRouter.post('/projects/:id/resources', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const tenantId = activeTenantId(req);
    const projectId = req.params.id;
    const rawFileBase64 = typeof req.body?.file_data_base64 === 'string' ? req.body.file_data_base64.trim() : '';
    const rawFileName = typeof req.body?.file_name === 'string' ? req.body.file_name.trim() : '';
    const description = String(req.body?.description ?? '').trim();
    const category = String(req.body?.category ?? 'DOCUMENT').trim().toUpperCase() || 'DOCUMENT';
    const inputName = String(req.body?.name ?? '').trim();
    const name = inputName || rawFileName;

    if (!name) throw new ValidationError('Nama resource wajib diisi.');
    if (name.length > 200) throw new ValidationError('Nama resource maksimal 200 karakter.');
    if (!['DOCUMENT', 'CONTRACT', 'DESIGN', 'REPORT', 'OTHER'].includes(category)) {
      throw new ValidationError('Kategori resource tidak valid.');
    }

    if (rawFileBase64) {
      if (!rawFileName) throw new ValidationError('Nama file upload wajib diisi.');
      const ext = path.extname(rawFileName).toLowerCase();
      if (!PROJECT_RESOURCE_ALLOWED_EXT.has(ext)) {
        throw new ValidationError('Format file tidak didukung. Gunakan PDF, Office, gambar, teks, atau arsip ZIP/RAR.');
      }
      const base64Body = rawFileBase64.includes(',') ? rawFileBase64.split(',').pop() || '' : rawFileBase64;
      const fileBuffer = Buffer.from(base64Body, 'base64');
      if (!fileBuffer.length) throw new ValidationError('File upload kosong atau tidak valid.');
      if (fileBuffer.length > PROJECT_RESOURCE_MAX_BYTES) {
        throw new ValidationError('Ukuran file maksimal 200 MB.');
      }

      const resourceId = crypto.randomUUID();
      const safeName = sanitizeResourceFileName(rawFileName);
      const dir = projectResourceFileDir(companyId, projectId);
      await fs.promises.mkdir(dir, { recursive: true });
      const filePath = path.join(dir, `${resourceId}-${safeName}`);
      await fs.promises.writeFile(filePath, fileBuffer);

      const downloadUrl = `/api/v1/projects/projects/${projectId}/resources/${resourceId}/download`;
      const resource = await prisma.project_resource_document.create({
        data: {
          id: resourceId,
          tenant_id: tenantId,
          company_id: companyId,
          project_id: projectId,
          name,
          url: downloadUrl,
          description: description || `File: ${rawFileName}`,
          category,
          created_by_id: activeUserId(req),
        },
      });
      res.status(201).json(resource);
      return;
    }

    const url = String(req.body?.url ?? '').trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new ValidationError('Tautan resource tidak valid.');
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new ValidationError('Tautan resource harus menggunakan HTTP atau HTTPS.');
    }
    const resource = await prisma.project_resource_document.create({
      data: {
        tenant_id: tenantId,
        company_id: companyId,
        project_id: projectId,
        name,
        url: parsedUrl.toString(),
        description,
        category,
        created_by_id: activeUserId(req),
      },
    });
    res.status(201).json(resource);
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/projects/:id/resources/:resourceId/download', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const tenantId = activeTenantId(req);
    const projectId = req.params.id;
    const resourceId = req.params.resourceId;

    const resource = await prisma.project_resource_document.findFirst({
      where: {
        id: resourceId,
        project_id: projectId,
        tenant_id: tenantId,
        company_id: companyId,
      },
    });
    if (!resource) throw new NotFoundError('Resource proyek tidak ditemukan.');

    const dir = projectResourceFileDir(companyId, projectId);
    const files = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const matched = files.find((entry) => entry.startsWith(`${resourceId}-`));
    if (!matched) throw new NotFoundError('File resource tidak ditemukan di server.');

    const fullPath = path.join(dir, matched);
    const originalName = matched.slice(`${resourceId}-`.length) || resource.name;
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename="${originalName.replace(/"/g, '')}"`);
    res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
});

projectsRouter.delete('/projects/:id/resources/:resourceId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const projectId = req.params.id;
    const resourceId = req.params.resourceId;
    const result = await prisma.project_resource_document.deleteMany({
      where: {
        id: resourceId,
        project_id: projectId,
        tenant_id: activeTenantId(req),
        company_id: companyId,
      },
    });
    if (!result.count) throw new NotFoundError('Resource proyek tidak ditemukan.');
    const dir = projectResourceFileDir(companyId, projectId);
    const files = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const matched = files.find((entry) => entry.startsWith(`${resourceId}-`));
    if (matched) {
      await fs.promises.unlink(path.join(dir, matched)).catch(() => {});
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/projects/party-options', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parties = await prisma.master_party.findMany({
      where: {
        company_id: activeCompanyId(req),
        status: 'ACTIVE',
        party_type: { in: ['SUPPLIER', 'VENDOR', 'PARTNER'] },
      },
      select: { id: true, party_code: true, party_type: true, legal_name: true, display_name: true },
      orderBy: { display_name: 'asc' },
    });
    res.json(parties);
  } catch (err) { next(err); }
});

projectsRouter.get('/projects/:id/parties', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ProjectsService.assertCanViewProject(req.user, req.params.id, companyId);
    const relations = await prisma.project_project_party.findMany({
      where: { project_id: req.params.id, company_id: companyId },
      include: { party: { select: { id: true, party_code: true, party_type: true, legal_name: true, display_name: true } } },
      orderBy: [{ relationship_type: 'asc' }, { created_at: 'asc' }],
    });
    res.json(relations.map((relation) => ({
      id: relation.party.id,
      party_code: relation.party.party_code,
      party_type: relation.party.party_type,
      legal_name: relation.party.legal_name,
      display_name: relation.party.display_name,
      relationship_type: relation.relationship_type,
    })));
  } catch (err) { next(err); }
});

projectsRouter.put('/projects/:id/parties', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ProjectsService.assertCanManageProject(req.user, req.params.id, companyId);
    const selection: RelatedProjectPartySelection = {
      vendorSupplierIds: projectPartyIds(req.body?.vendor_supplier_party_ids, 'Vendor/Supplier'),
      partnerIds: projectPartyIds(req.body?.partner_party_ids, 'Partner'),
    };
    await validateRelatedProjectParties(prisma, companyId, selection);
    const tenantId = activeTenantId(req);
    const userId = activeUserId(req);
    const relations = await prisma.$transaction(async (tx) => {
      await tx.project_project_party.deleteMany({
        where: { project_id: req.params.id, company_id: companyId, relationship_type: { in: ['VENDOR_SUPPLIER', 'PARTNER'] } },
      });
      const rows = [
        ...selection.vendorSupplierIds.map((partyId) => ({ partyId, relationshipType: 'VENDOR_SUPPLIER' })),
        ...selection.partnerIds.map((partyId) => ({ partyId, relationshipType: 'PARTNER' })),
      ];
      if (rows.length) {
        await tx.project_project_party.createMany({
          data: rows.map((row) => ({
            id: crypto.randomUUID(),
            tenant_id: tenantId,
            company_id: companyId,
            project_id: req.params.id,
            party_id: row.partyId,
            relationship_type: row.relationshipType,
            created_by_id: userId,
          })),
        });
      }
      return tx.project_project_party.findMany({
        where: { project_id: req.params.id, company_id: companyId },
        include: { party: { select: { id: true, party_code: true, party_type: true, legal_name: true, display_name: true } } },
        orderBy: [{ relationship_type: 'asc' }, { created_at: 'asc' }],
      });
    });
    res.json(relations.map((relation) => ({
      id: relation.party.id,
      party_code: relation.party.party_code,
      party_type: relation.party.party_type,
      legal_name: relation.party.legal_name,
      display_name: relation.party.display_name,
      relationship_type: relation.relationship_type,
    })));
  } catch (err) { next(err); }
});

projectsRouter.use('/projects', createCrudRouter({
  modelName: 'project_project',
  searchFields: ['project_name', 'project_code', 'status', 'customer_name'],
  accessWhere: async (req) => ProjectsService.projectAccessWhere(req.user, portfolioReadCompanyId(req)),
  beforeCreate: async (req, data) => {
    const canCreate = hasModuleRoleOrLevel(
      req.user,
      'PROJECTS',
      [RoleCode.PROJECT_MANAGER, RoleCode.OPERATIONAL_MANAGER, RoleCode.COMPANY_ADMIN],
      ModuleAccessLevel.MANAGER,
    ) && !req.user?.roles?.includes(RoleCode.SUPER_ADMIN);
    if (!canCreate) {
      throw new ForbiddenError('Anda tidak memiliki kewenangan untuk membuat project.');
    }
    // Ownership is immutable and always derived from the authenticated creator.
    data.created_by_id = activeUserId(req);
    // 1. Alias mappings
    if (!data.project_name && data.name) data.project_name = data.name;
    data.project_name = String(data.project_name ?? '').trim();
    if (!data.project_name) throw new ValidationError('Nama proyek wajib diisi.');

    if (!data.project_code && data.code) data.project_code = data.code;
    if (!data.project_code) data.project_code = `PRJ-${Date.now().toString().slice(-4)}`;

    // 2. Customer master relation.
    // customer_name remains the human-readable project snapshot, while
    // customer_party_id is the authoritative Finance/CRM relation.
    const clientName = String(
      data.customer_name ?? data.client_name ?? '',
    ).trim();

    if (!clientName) {
      throw new ValidationError('Nama customer wajib diisi.');
    }

    const tenantId = req.user?.tenant_id;
    if (!tenantId) throw new ForbiddenError('Tenant aktif diperlukan.');

    const companyId = activeCompanyId(req);
    const relatedParties: RelatedProjectPartySelection = {
      vendorSupplierIds: projectPartyIds(data.vendor_supplier_party_ids, 'Vendor/Supplier'),
      partnerIds: projectPartyIds(data.partner_party_ids, 'Partner'),
    };
    await validateRelatedProjectParties(prisma, companyId, relatedParties);
    (req as any).relatedProjectParties = relatedParties;
    delete data.vendor_supplier_party_ids;
    delete data.partner_party_ids;
    const customerParty = await CustomerPartyService.ensureByName(prisma, {
      customerName: clientName,
      companyId,
      tenantId,
      userId: req.user?.id ?? null,
    });

    data.customer_name = clientName;
    data.customer_party_id = customerParty.id;
    if (data.manager_name === undefined || data.manager_name === null || data.manager_name === '') {
      data.manager_name = data.pm_name || data.project_manager_name || (req.user as any)?.full_name;
      if (!String(data.manager_name ?? '').trim()) throw new ValidationError('Nama Project Manager wajib diisi.');
    }
    if (!data.project_manager_id && req.user?.active_role_code === RoleCode.PROJECT_MANAGER) {
      data.project_manager_id = req.user.id;
    }
    if (data.description === undefined || data.description === null) {
      data.description = '';
    }
    // Every newly-created project starts in the business intake pipeline.
    // Operational work remains unavailable until the lifecycle explicitly
    // reaches ACTIVE through the stage transition service.
    data.status = 'PLANNED';
    data.lifecycle_status = 'INCOMING';
    data.stage_entered_at = new Date();
    data.cancellation_reason = null;
    data.verified_at = null;
    data.verified_by = null;
    data.started_at = null;
    data.closed_at = null;
    data.closed_by = null;
    if (!data.health_status) {
      data.health_status = 'ON_TRACK';
    }
    // Project progress is a WBS roll-up and is never accepted from create.
    data.progress_percent = 0;
    if (!data.source_type) {
      data.source_type = 'INTERNAL';
    }

    const rawDeptId =
      data.department_id !== undefined
        ? data.department_id
        : data.cost_center_id !== undefined
          ? data.cost_center_id
          : null;
    delete data.department_id;
    if (rawDeptId) {
      const resolvedDept = await resolveProjectDepartment(companyId, rawDeptId);
      data.cost_center_id = resolvedDept ? resolvedDept.id : null;
    } else {
      data.cost_center_id = null;
    }

    // 3. Date formatting
    if (data.planned_start_date && typeof data.planned_start_date === 'string') {
      data.planned_start_date = new Date(data.planned_start_date);
    }
    if (data.planned_end_date && typeof data.planned_end_date === 'string') {
      data.planned_end_date = new Date(data.planned_end_date);
    }

    return data;
  },
  afterCreateInTransaction: async (req, record, tx) => {
    const selection = (req as any).relatedProjectParties as RelatedProjectPartySelection | undefined;
    if (!selection) return;
    const rows = [
      ...selection.vendorSupplierIds.map((partyId) => ({ partyId, relationshipType: 'VENDOR_SUPPLIER' })),
      ...selection.partnerIds.map((partyId) => ({ partyId, relationshipType: 'PARTNER' })),
    ];
    if (!rows.length) return;
    await tx.project_project_party.createMany({
      data: rows.map((row) => ({
        id: crypto.randomUUID(),
        tenant_id: record.tenant_id,
        company_id: record.company_id,
        project_id: record.id,
        party_id: row.partyId,
        relationship_type: row.relationshipType,
        created_by_id: activeUserId(req),
      })),
    });
  },
  beforeUpdate: async (req, data, existing) => {
    const companyId = activeCompanyId(req);
    await ProjectsService.assertCanManageProject(req.user, existing.id, companyId);
    if (data.name && !data.project_name) data.project_name = data.name;
    if (data.code && !data.project_code) data.project_code = data.code;

    const sourceManagedCommercialValues = ['CRM', 'SALES_ORDER'].includes(String(existing.source_type ?? '').toUpperCase())
      || Boolean(existing.sales_order_id);
    if (sourceManagedCommercialValues) {
      const sourceManagedFields = [
        'name', 'project_name', 'code', 'project_code', 'customer_name', 'client_name',
        'customer_party_id', 'description', 'sales_order_id', 'source_type', 'budget_amount', 'contract_amount',
      ];
      const hasChangedSourceValue = sourceManagedFields.some((field) => {
        if (data[field] === undefined) return false;
        const normalizedField = field === 'name' ? 'project_name'
          : field === 'code' ? 'project_code'
            : field === 'client_name' ? 'customer_name'
              : field;
        const oldValue = (existing as Record<string, unknown>)[normalizedField];
        const nextValue = data[field];
        if (['budget_amount', 'contract_amount'].includes(normalizedField)) {
          return Number(nextValue ?? 0) !== Number(oldValue ?? 0);
        }
        return String(nextValue ?? '') !== String(oldValue ?? '');
      });
      if (hasChangedSourceValue) {
        throw new ForbiddenError('Data komersial yang tersinkron dari CRM/Sales Order hanya dapat diubah pada modul sumbernya.');
      }
    }

    // Never trust a client-supplied party FK. Resolve it from the customer name
    // inside the active company so Project and Finance cannot drift apart.
    if (data.customer_name !== undefined || data.client_name !== undefined) {
      const clientName = String(
        data.customer_name ?? data.client_name ?? '',
      ).trim();

      if (!clientName) {
        throw new ValidationError('Nama customer wajib diisi.');
      }

      const tenantId = req.user?.tenant_id ?? existing.tenant_id;
      const customerParty = await CustomerPartyService.ensureByName(prisma, {
        customerName: clientName,
        companyId,
        tenantId,
        userId: req.user?.id ?? null,
      });

      data.customer_name = clientName;
      data.customer_party_id = customerParty.id;
    } else {
      delete data.customer_party_id;
    }

    delete data.client_name;
    delete data.status;
    delete data.lifecycle_status;
    delete data.verified_at;
    delete data.started_at;
    delete data.closed_at;

    if (data.department_id !== undefined || data.cost_center_id !== undefined) {
      const rawDeptId = data.department_id !== undefined ? data.department_id : data.cost_center_id;
      const resolvedDept = await resolveProjectDepartment(companyId, rawDeptId);
      data.cost_center_id = resolvedDept ? resolvedDept.id : null;
    }
    delete data.department_id;

    if (data.planned_start_date && typeof data.planned_start_date === 'string') {
      data.planned_start_date = new Date(data.planned_start_date);
    }
    if (data.planned_end_date && typeof data.planned_end_date === 'string') {
      data.planned_end_date = new Date(data.planned_end_date);
    }
    delete data.progress_percent;
    delete data.progress;
    delete data.progress_percentage;
    delete data.project_manager_id;
    delete data.company_id;
    delete data.tenant_id;
    delete data.created_by_id;
    return data;
  },
  beforeDelete: async (req, existing) => {
    await ProjectsService.assertCanDelegateProjectAuthority(req.user, existing.id, activeCompanyId(req));
  },
}));
const scopedByAccessibleProjects = async (req: Request) => {
  const projectWhere = await ProjectsService.projectAccessWhere(req.user, activeCompanyId(req));
  const projects = await prisma.project_project.findMany({
    where: { company_id: activeCompanyId(req), ...projectWhere },
    select: { id: true },
  });
  return { project_id: { in: projects.map((project) => project.id) } };
};

const projectScopedCrudHooks = {
  accessWhere: scopedByAccessibleProjects,
  beforeCreate: async (req: Request, data: any) => {
    if (data.project && !data.project_id) data.project_id = data.project;
    if (data.project_id) {
      await ProjectsService.assertCanManageProject(req.user, String(data.project_id), activeCompanyId(req));
    }
    delete data.project;
    return data;
  },
  beforeUpdate: async (req: Request, data: any, existing: any) => {
    if (existing?.project_id) {
      await ProjectsService.assertCanManageProject(req.user, String(existing.project_id), activeCompanyId(req));
    }
    delete data.project;
    delete data.project_id;
    delete data.company_id;
    delete data.tenant_id;
    return data;
  },
  beforeDelete: async (req: Request, existing: any) => {
    if (existing?.project_id) {
      await ProjectsService.assertCanManageProject(req.user, String(existing.project_id), activeCompanyId(req));
    }
  },
};

const nonStaffProjectChildHooks = {
  beforeCreate: async (req: Request, data: any) => {
    if (isStaff(req)) throw new ForbiddenError('Staff tidak dapat mengubah konfigurasi atau komponen proyek.');
    return data;
  },
  beforeUpdate: async (req: Request, data: any) => {
    if (isStaff(req)) throw new ForbiddenError('Staff tidak dapat mengubah konfigurasi atau komponen proyek.');
    return data;
  },
  beforeDelete: async (req: Request) => {
    if (isStaff(req)) throw new ForbiddenError('Staff tidak dapat menghapus konfigurasi atau komponen proyek.');
  },
};

projectsRouter.use('/control-items', createCrudRouter({
  modelName: 'project_control_item',
  accessWhere: scopedByAccessibleProjects,
  beforeCreate: async (req, data) => {
    if (req.body.daily_task && !data.daily_task_id) data.daily_task_id = req.body.daily_task;
    if (data.daily_task_id && !data.item_type) data.item_type = 'TASK_CHECKLIST';
    if (data.project_id) {
      await ProjectsService.assertCanManageProject(req.user, String(data.project_id), activeCompanyId(req));
    }
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    if (existing?.project_id) {
      await ProjectsService.assertCanManageProject(req.user, String(existing.project_id), activeCompanyId(req));
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    if (existing?.project_id) {
      await ProjectsService.assertCanManageProject(req.user, String(existing.project_id), activeCompanyId(req));
    }
  },
  afterCreate: async (req, record) => {
    if (record.daily_task_id) await ProjectsService.recalculateTaskTree({ dailyTaskId: record.daily_task_id, companyId: activeCompanyId(req) });
  },
  afterUpdate: async (req, record, before) => {
    const dailyTaskIds = new Set([record.daily_task_id, before.daily_task_id].filter(Boolean));
    for (const dailyTaskId of dailyTaskIds) {
      await ProjectsService.recalculateTaskTree({ dailyTaskId, companyId: activeCompanyId(req) });
    }
  },
  afterDelete: async (req, record) => {
    if (record.daily_task_id) await ProjectsService.recalculateTaskTree({ dailyTaskId: record.daily_task_id, companyId: activeCompanyId(req) });
  },
}));
projectsRouter.use('/expenses', createCrudRouter({ modelName: 'project_expense', searchFields: ['description'], ...projectScopedCrudHooks }));
projectsRouter.use('/lifecycle-events', createCrudRouter({ modelName: 'project_lifecycle_event', readOnly: true, accessWhere: scopedByAccessibleProjects }));
projectsRouter.use('/readiness-checks', createCrudRouter({ modelName: 'project_readiness_check', ...projectScopedCrudHooks }));
projectsRouter.use('/members', createCrudRouter({
  modelName: 'project_member',
  readOnly: true,
  accessWhere: async (req) => {
    const projectWhere = await ProjectsService.projectAccessWhere(req.user, activeCompanyId(req));
    const projects = await prisma.project_project.findMany({
      where: { company_id: activeCompanyId(req), ...projectWhere },
      select: { id: true },
    });
    return { project_id: { in: projects.map((project) => project.id) } };
  },
}));
projectsRouter.use('/tasks', createCrudRouter({ modelName: 'project_task', searchFields: ['task_name', 'task_code'], ...projectScopedCrudHooks }));
projectsRouter.use('/task-dependencies', createCrudRouter({ modelName: 'project_task_dependency', ...nonStaffProjectChildHooks }));
projectsRouter.use('/milestones', createCrudRouter({
  modelName: 'project_milestone',
  searchFields: ['milestone_name'],
  accessWhere: async (req) => {
    const projectWhere = await ProjectsService.projectAccessWhere(req.user, activeCompanyId(req));
    const projects = await prisma.project_project.findMany({
      where: { company_id: activeCompanyId(req), ...projectWhere },
      select: { id: true },
    });
    return { project_id: { in: projects.map((project) => project.id) } };
  },
  beforeCreate: async (req, data) => {
    if (data.project && !data.project_id) data.project_id = data.project;
    await ProjectsService.assertCanManageProject(req.user, data.project_id, activeCompanyId(req));
    delete data.project;
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await ProjectsService.assertCanManageProject(req.user, existing.project_id, activeCompanyId(req));
    delete data.project;
    delete data.project_id;
    delete data.company_id;
    delete data.tenant_id;
    return data;
  },
  beforeDelete: async (req, existing) => {
    await ProjectsService.assertCanManageProject(req.user, existing.project_id, activeCompanyId(req));
  },
}));
projectsRouter.use('/material-requirements', createCrudRouter({ modelName: 'project_material_requirement', ...projectScopedCrudHooks }));
projectsRouter.use('/budget-lines', createCrudRouter({ modelName: 'project_budget_line', ...projectScopedCrudHooks }));
// =============================================================================
// PERSONAL OVERTIME SUMMARY
// =============================================================================

projectsRouter.get(
  '/timesheets/me/overtime-summary',

  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const companyId =
        activeCompanyId(req);

      const tenantId =
        activeTenantId(req);

      const employee =
        await currentEmployee(
          req,
        );

      const now =
        new Date();

      const monthStart =
        new Date(
          now.getFullYear(),
          now.getMonth(),
          1,
        );

      const weekStart =
        new Date(now);

      const day =
        weekStart.getDay();

      const diff =
        day === 0
          ? 6
          : day - 1;

      weekStart.setDate(
        weekStart.getDate() -
          diff,
      );

      weekStart.setHours(
        0,
        0,
        0,
        0,
      );

      const [
        week,
        month,
        pending,
        approved,
        last,
      ] =
        await Promise.all([
          prisma.project_timesheet.aggregate({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              employee_id:
                employee.id,

              work_date: {
                gte:
                  weekStart,
              },
            },

            _sum: {
              overtime_hours:
                true,
            },
          }),

          prisma.project_timesheet.aggregate({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              employee_id:
                employee.id,

              work_date: {
                gte:
                  monthStart,
              },
            },

            _sum: {
              overtime_hours:
                true,
            },
          }),

          prisma.project_timesheet.aggregate({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              employee_id:
                employee.id,

              approval_status: {
                in: [
                  'PENDING',
                  'SUBMITTED',
                  'WAITING_APPROVAL',
                ],
              },
            },

            _sum: {
              overtime_hours:
                true,
            },
          }),

          prisma.project_timesheet.aggregate({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              employee_id:
                employee.id,

              approval_status:
                'APPROVED',
            },

            _sum: {
              overtime_hours:
                true,
            },
          }),

          prisma.project_timesheet.findFirst({
            where: {
              tenant_id:
                tenantId,

              company_id:
                companyId,

              employee_id:
                employee.id,

              overtime_hours: {
                gt: 0,
              },
            },

            orderBy: {
              work_date:
                'desc',
            },

            select: {
              work_date:
                true,
            },
          }),
        ]);

      return res.json({
        thisWeekHours:
          Number(
            week._sum
              .overtime_hours ??
              0,
          ),

        thisMonthHours:
          Number(
            month._sum
              .overtime_hours ??
              0,
          ),

        pendingHours:
          Number(
            pending._sum
              .overtime_hours ??
              0,
          ),

        approvedHours:
          Number(
            approved._sum
              .overtime_hours ??
              0,
          ),

        lastOvertimeDate:
          last?.work_date ??
          null,
      });
    } catch (err) {
      console.warn('[timesheets] Fallback overtime summary (mungkin kolom belum ada di DB):', err);
      return res.json({
        thisWeekHours: 0,
        thisMonthHours: 0,
        pendingHours: 0,
        approvedHours: 0,
        lastOvertimeDate: null,
      });
    }
  },
);

// =============================================================================
// SECURED PROJECT TIMESHEETS / OVERTIME
// =============================================================================

projectsRouter.use(
  '/timesheets',

  createCrudRouter({
    modelName:
      'project_timesheet',

    searchFields: [
      'approval_status',
      'overtime_reason',
    ],

    /**
     * READ SCOPE
     *
     * Staff:
     * hanya timesheet dirinya sendiri.
     *
     * Role managerial:
     * hanya project yang memang dapat mereka akses.
     */
    accessWhere: async (
      req,
    ) => {
      const companyId =
        activeCompanyId(req);

      const tenantId =
        activeTenantId(req);

      if (isStaff(req)) {
        const employee =
          await currentEmployee(
            req,
          );

        return {
          tenant_id:
            tenantId,

          company_id:
            companyId,

          employee_id:
            employee.id,
        };
      }

      /**
       * Non-Staff juga tidak otomatis menerima
       * seluruh timesheet company.
       *
       * Scope mengikuti project access.
       */
      const projectWhere =
        await ProjectsService.projectAccessWhere(
          req.user,
          companyId,
        );

      const accessibleProjects =
        await prisma.project_project.findMany({
          where:
            projectWhere,

          select: {
            id:
              true,
          },
        });

      return {
        tenant_id:
          tenantId,

        company_id:
          companyId,

        project_id: {
          in:
            accessibleProjects.map(
              (project) =>
                project.id,
            ),
        },
      };
    },

    /**
     * CREATE
     */
    beforeCreate: async (
      req,
      data,
    ) => {
      const companyId =
        activeCompanyId(req);

      const tenantId =
        activeTenantId(req);

      const userId =
        activeUserId(req);

      const projectId =
        String(
          data.project_id ??
            req.body.project_id ??
            '',
        );

      if (!projectId) {
        throw new ValidationError(
          'Project wajib dipilih untuk membuat timesheet.',
        );
      }

      const project =
        await prisma.project_project.findFirst({
          where: {
            id:
              projectId,

            tenant_id:
              tenantId,

            company_id:
              companyId,
          },

          select: {
            id:
              true,
          },
        });

      if (!project) {
        throw new ValidationError(
          'Project tidak valid atau berada di luar company aktif.',
        );
      }

      /**
       * Staff boleh submit jam kerja,
       * bukan mengelola project.
       */
      if (isStaff(req)) {
        await ProjectsService.assertCanViewProject(
          req.user,
          projectId,
          companyId,
        );

        const employee =
          await currentEmployee(
            req,
          );

        /**
         * employee_id tidak pernah dipercaya dari FE.
         */
        data.employee_id =
          employee.id;

        /**
         * Staff tidak boleh mengirim financial rate/cost.
         */
        delete data.hourly_rate;
        delete data.amount;

        /**
         * Approval selalu mulai dari PENDING.
         */
        data.approval_status =
          'PENDING';
      } else {
        await ProjectsService.assertCanManageProject(
          req.user,
          projectId,
          companyId,
        );

        if (!data.employee_id) {
          throw new ValidationError(
            'Employee wajib dipilih.',
          );
        }

        const employee =
          await prisma.master_employee.findFirst({
            where: {
              id:
                String(
                  data.employee_id,
                ),

              tenant_id:
                tenantId,

              company_id:
                companyId,
            },

            select: {
              id:
                true,
            },
          });

        if (!employee) {
          throw new ValidationError(
            'Employee tidak valid atau berada di luar company aktif.',
          );
        }

        delete data.hourly_rate;
        delete data.amount;
        data.approval_status = 'PENDING';
      }

      /**
       * Optional project_task validation.
       */
      if (data.task_id) {
        const task =
          await prisma.project_task.findFirst({
            where: {
              id:
                String(
                  data.task_id,
                ),

              tenant_id:
                tenantId,

              company_id:
                companyId,

              project_id:
                projectId,
            },

            select: {
              id:
                true,

              assigned_to_id:
                true,
            },
          });

        if (!task) {
          throw new ValidationError(
            'Task timesheet tidak valid.',
          );
        }

        /**
         * Staff tidak boleh mencatat waktu
         * atas task Staff lain.
         */
        if (
          isStaff(req) &&
          task.assigned_to_id !==
            userId
        ) {
          throw new ForbiddenError(
            'Anda hanya dapat mencatat timesheet pada task yang ditugaskan kepada Anda.',
          );
        }
      }

      /**
       * Work date.
       */
      if (!data.work_date) {
        data.work_date =
          new Date();
      } else if (
        typeof data.work_date ===
        'string'
      ) {
        data.work_date =
          new Date(
            data.work_date,
          );
      }

      let hours =
        Number(
          data.hours ?? 0,
        );

      let overtimeHours =
        Number(
          data.overtime_hours ??
            0,
        );

      if (!data.work_started_at || !data.work_ended_at) {
        throw new ValidationError('Jam kerja harus dicatat menggunakan timer mulai dan selesai.');
      }

      const workStartedAt = new Date(data.work_started_at);
      const workEndedAt = new Date(data.work_ended_at);
      const serverNow = new Date();
      if (
        !Number.isFinite(workStartedAt.getTime()) ||
        !Number.isFinite(workEndedAt.getTime()) ||
        workEndedAt <= workStartedAt ||
        workEndedAt.getTime() > serverNow.getTime() + 120_000
      ) {
        throw new ValidationError('Timestamp timer kerja tidak valid.');
      }

      const regularHours = Math.round(((workEndedAt.getTime() - workStartedAt.getTime()) / 3_600_000) * 100) / 100;
      if (regularHours <= 0 || regularHours > 24) {
        throw new ValidationError('Durasi kerja terverifikasi harus lebih dari 0 dan maksimal 24 jam.');
      }

      data.work_started_at = workStartedAt;
      data.work_ended_at = workEndedAt;
      data.last_activity_at = serverNow;
      data.attendance_source = /mobile|android|iphone|ipad/i.test(String(req.headers['user-agent'] || '')) ? 'MOBILE_WEB' : 'WEB';

      if (
        !Number.isFinite(hours) ||
        hours <= 0 ||
        hours > 24
      ) {
        throw new ValidationError(
          'Total jam kerja harus lebih dari 0 dan maksimal 24 jam.',
        );
      }

      if (
        !Number.isFinite(
          overtimeHours,
        ) ||
        overtimeHours < 0
      ) {
        throw new ValidationError(
          'Jam lembur tidak valid.',
        );
      }

      if (
        overtimeHours >
        hours
      ) {
        throw new ValidationError(
          'Jam lembur tidak boleh lebih besar dari total jam kerja.',
        );
      }

      data.hours =
        hours;

      data.overtime_hours =
        overtimeHours;

      data.project_id =
        projectId;

      data.tenant_id =
        tenantId;

      data.company_id =
        companyId;

      data.created_by_id =
        userId;

      if (
        data.overtime_reason ===
        undefined
      ) {
        data.overtime_reason =
          '';
      }

      if (overtimeHours > 0) {
        if (!data.overtime_started_at || !data.overtime_ended_at) {
          throw new ValidationError('Lembur harus dicatat menggunakan timer mulai dan selesai.');
        }
        const startedAt = new Date(data.overtime_started_at);
        const endedAt = new Date(data.overtime_ended_at);
        if (
          !Number.isFinite(startedAt.getTime()) ||
          !Number.isFinite(endedAt.getTime()) ||
          endedAt <= startedAt ||
          startedAt < workEndedAt ||
          endedAt.getTime() > serverNow.getTime() + 120_000
        ) {
          throw new ValidationError('Timestamp timer lembur tidak valid.');
        }
        if (!String(data.evidence_url || '').trim()) {
          throw new ValidationError('Bukti penyelesaian berupa link atau dokumen wajib dilampirkan untuk lembur.');
        }
        data.overtime_started_at = startedAt;
        data.overtime_ended_at = endedAt;
        overtimeHours = Math.round(((endedAt.getTime() - startedAt.getTime()) / 3_600_000) * 100) / 100;
        data.evidence_url = String(data.evidence_url).trim();
      }

      hours = Math.round((regularHours + overtimeHours) * 100) / 100;
      if (hours > 24) {
        throw new ValidationError('Total durasi kerja dan lembur tidak boleh melebihi 24 jam.');
      }
      data.hours = hours;
      data.overtime_hours = overtimeHours;

      if (overtimeHours > 0) {
        await HrService.syncOvertimeFromDailyTimesheet(
          req.companyId!,
          req.tenantId ?? null,
          req.user!.id,
          {
            work_date: data.work_date || new Date(),
            overtime_hours: overtimeHours,
            project_id: data.project_id ?? data.project,
            overtime_started_at: data.overtime_started_at,
            overtime_ended_at: data.overtime_ended_at,
            reason: String(data.overtime_reason || 'Lembur Daily Task').trim(),
            evidence_url: data.evidence_url,
          },
        ).catch(() => null);
      }

      return data;
    },

    /**
     * UPDATE
     */
    beforeUpdate: async (
      req,
      data,
      existing,
    ) => {
      const companyId =
        activeCompanyId(req);

      if (
        isStaff(req)
      ) {
        const employee =
          await currentEmployee(
            req,
          );

        if (
          existing.employee_id !==
          employee.id
        ) {
          throw new ForbiddenError(
            'Anda tidak dapat memperbarui timesheet milik user lain.',
          );
        }

        /**
         * Setelah approval Staff tidak boleh edit.
         */
        if (
          String(
            existing.approval_status ??
              '',
          ).toUpperCase() ===
          'APPROVED'
        ) {
          throw new ForbiddenError(
            'Timesheet yang sudah disetujui tidak dapat diubah.',
          );
        }

        /**
         * Immutable / server-owned fields.
         */
        delete data.employee_id;

        delete data.project_id;

        delete data.task_id;

        delete data.approval_status;

        delete data.hourly_rate;

        delete data.amount;

        delete data.hours;

        delete data.overtime_hours;

        delete data.work_started_at;
        delete data.work_ended_at;
        delete data.last_activity_at;
        delete data.attendance_source;

        delete data.tenant_id;

        delete data.company_id;

        delete data.created_by_id;
      } else {
        await ProjectsService.assertCanManageProject(
          req.user,
          existing.project_id,
          companyId,
        );

        /**
         * Hierarchy/ownership tidak boleh diganti
         * melalui PATCH timesheet biasa.
         */
        delete data.employee_id;
        delete data.project_id;
        delete data.task_id;

        delete data.tenant_id;
        delete data.company_id;
        delete data.created_by_id;
      }

      if (
        data.work_date &&
        typeof data.work_date ===
          'string'
      ) {
        data.work_date =
          new Date(
            data.work_date,
          );
      }

      const nextHours =
        data.hours !==
        undefined
          ? Number(
              data.hours,
            )
          : Number(
              existing.hours ??
                0,
            );

      const nextOvertime =
        data.overtime_hours !==
        undefined
          ? Number(
              data.overtime_hours,
            )
          : Number(
              existing.overtime_hours ??
                0,
            );

      if (
        nextHours <= 0 ||
        nextHours > 24
      ) {
        throw new ValidationError(
          'Total jam kerja harus lebih dari 0 dan maksimal 24 jam.',
        );
      }

      if (
        nextOvertime < 0 ||
        nextOvertime >
          nextHours
      ) {
        throw new ValidationError(
          'Jam lembur harus berada antara 0 dan total jam kerja.',
        );
      }

      if (
        data.hours !==
        undefined
      ) {
        data.hours =
          nextHours;
      }

      if (
        data.overtime_hours !==
        undefined
      ) {
        data.overtime_hours =
          nextOvertime;
      }

      return data;
    },

    /**
     * DELETE
     */
    beforeDelete: async (
      req,
      existing,
    ) => {
      const companyId =
        activeCompanyId(req);

      if (
        isStaff(req)
      ) {
        const employee =
          await currentEmployee(
            req,
          );

        if (
          existing.employee_id !==
          employee.id
        ) {
          throw new ForbiddenError(
            'Anda tidak dapat menghapus timesheet milik user lain.',
          );
        }

        if (
          String(
            existing.approval_status ??
              '',
          ).toUpperCase() !==
          'PENDING'
        ) {
          throw new ForbiddenError(
            'Hanya timesheet berstatus PENDING yang dapat dihapus.',
          );
        }

        return;
      }

      await ProjectsService.assertCanManageProject(
        req.user,
        existing.project_id,
        companyId,
      );
    },
  }),
);
projectsRouter.use('/change-requests', createCrudRouter({ modelName: 'project_change_request', ...projectScopedCrudHooks }));
projectsRouter.use('/change-request-materials', createCrudRouter({ modelName: 'project_change_request_material', ...nonStaffProjectChildHooks }));
projectsRouter.use('/boards', createCrudRouter({ modelName: 'project_board', ...projectScopedCrudHooks }));
projectsRouter.use('/board-columns', createCrudRouter({ modelName: 'project_board_column', ...nonStaffProjectChildHooks }));
projectsRouter.use('/task-board-positions', createCrudRouter({ modelName: 'project_task_board_position', ...nonStaffProjectChildHooks }));
projectsRouter.use('/health-rules', createCrudRouter({ modelName: 'project_health_rule', ...nonStaffProjectChildHooks }));
projectsRouter.use('/health-snapshots', createCrudRouter({ modelName: 'project_health_snapshot', readOnly: true, accessWhere: scopedByAccessibleProjects }));
projectsRouter.use('/risks', createCrudRouter({ modelName: 'project_risk', searchFields: ['risk_title'], ...projectScopedCrudHooks }));
projectsRouter.use('/issues', createCrudRouter({ modelName: 'project_issue', searchFields: ['issue_title'], ...projectScopedCrudHooks }));
projectsRouter.use('/issue-actions', createCrudRouter({ modelName: 'project_issue_action', ...nonStaffProjectChildHooks }));
projectsRouter.use('/dispatches', createCrudRouter({ modelName: 'project_dispatch', ...projectScopedCrudHooks }));
projectsRouter.use('/technical-briefs', createCrudRouter({ modelName: 'project_technical_brief', searchFields: ['title'], ...projectScopedCrudHooks }));
projectsRouter.use('/technical-brief-versions', createCrudRouter({ modelName: 'project_technical_brief_version', ...nonStaffProjectChildHooks }));
projectsRouter.use('/requirements', createCrudRouter({ modelName: 'project_requirement', ...nonStaffProjectChildHooks }));
projectsRouter.use('/acceptance-criterias', createCrudRouter({ modelName: 'project_acceptance_criteria', ...nonStaffProjectChildHooks }));
projectsRouter.use('/resource-requests', createCrudRouter({ modelName: 'project_resource_request', ...projectScopedCrudHooks }));
projectsRouter.use('/resource-request-lines', createCrudRouter({ modelName: 'project_resource_request_line', ...nonStaffProjectChildHooks }));
projectsRouter.use('/resource-allocations', createCrudRouter({ modelName: 'project_resource_allocation', ...nonStaffProjectChildHooks }));
projectsRouter.use('/progress-snapshots', createCrudRouter({ modelName: 'project_progress_snapshot', readOnly: true, accessWhere: scopedByAccessibleProjects }));
projectsRouter.use('/weekly-progress', createCrudRouter({ modelName: 'project_weekly_progress', ...projectScopedCrudHooks }));
projectsRouter.use('/equipment-usages', createCrudRouter({ modelName: 'project_equipment_usage', ...projectScopedCrudHooks }));
projectsRouter.use('/weight-indicators', createCrudRouter({ modelName: 'project_weight_indicator', ...projectScopedCrudHooks }));
projectsRouter.use('/weight-components', createCrudRouter({ modelName: 'project_weight_component', ...nonStaffProjectChildHooks }));
projectsRouter.use('/task-activity-logs', createCrudRouter({ modelName: 'project_task_activity_log', readOnly: true }));
