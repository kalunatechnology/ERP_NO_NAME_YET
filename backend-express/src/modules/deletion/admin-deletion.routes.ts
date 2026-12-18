/**
 * File: backend-express/src/modules/deletion/admin-deletion.routes.ts
 *
 * Purpose: Dedicated Admin Deletion Channel (`/api/v1/admin/deletions/*`).
 * Completely separated from Standard User Deletion routes:
 * - Admin Authentication + Special Permission check (role alone is not sufficient)
 * - Strict Scope Validation (Super Admin / Company Tenant / Company Admin)
 * - Mandatory Confirmation Code + Reason
 * - Delegates all mutations to CentralDeletionService + Immutable Audit Log
 */
import { NextFunction, Request, Response, Router } from 'express';
import prisma from '../../config/database';
import { isCompanyAdmin, isCompanyTenant, isSuperAdmin } from '../../types/roles';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../utils/errors';
import { CentralDeletionService, DeletionActor } from './central-deletion.service';

export const adminDeletionRouter = Router();

function buildActor(req: Request): DeletionActor {
  return {
    id: String(req.user!.id),
    email: String(req.user!.email || ''),
    roles: [...(req.user!.roles || [])],
    tenantId: req.user!.tenant_id ?? null,
    companyId: req.user!.company_id ?? null,
    ipAddress: String(req.ip || req.socket?.remoteAddress || ''),
    userAgent: String(req.headers['user-agent'] || ''),
  };
}

/**
 * Verifies that an administrator holds an explicit special deletion permission.
 * Role Admin alone does NOT automatically grant blanket deletion privileges:
 * - SUPER_ADMIN must have `is_superuser === true`.
 * - COMPANY_TENANT / COMPANY_ADMIN must NOT have an explicit DENY override on `ADMIN_DELETE`,
 *   and must pass explicit scope checks per target resource.
 */
async function verifyAdminDeletionPermission(
  req: Request,
  requiredPermission: 'ADMIN_DELETE_COMPANY' | 'ADMIN_DELETE_TENANT' | 'ADMIN_DELETE_AUDIT_READ',
): Promise<string> {
  const user = req.user;
  if (!user) throw new UnauthorizedError();
  const roles = user.roles || [];

  if (requiredPermission === 'ADMIN_DELETE_TENANT') {
    if (!isSuperAdmin(roles) || !user.is_superuser) {
      throw new ForbiddenError('Penghapusan tenant memerlukan hak akses khusus Super Admin (is_superuser).');
    }
    return 'SUPERUSER:ADMIN_DELETE_TENANT';
  }

  if (isSuperAdmin(roles) && user.is_superuser) {
    return `SUPERUSER:${requiredPermission}`;
  }

  if (!isCompanyTenant(roles) && !isCompanyAdmin(roles)) {
    throw new ForbiddenError('Endpoint ini khusus jalur Admin Deletion yang terotorisasi.');
  }

  // Check explicit permission override table (DENY always wins; ALLOW required for destructive non-superuser actions)
  const overrides = await prisma.iam_user_permission_override.findMany({
    where: {
      user_id: String(user.id),
      action_code: { in: ['ADMIN_DELETE', requiredPermission] },
    },
    select: { action_code: true, effect: true },
  }).catch(() => []);

  const hasDeny = overrides.some((o) => String(o.effect).toUpperCase() === 'DENY');
  if (hasDeny) {
    throw new ForbiddenError(`Izin khusus ${requiredPermission} dicabut secara eksplisit untuk akun Anda.`);
  }

  if (requiredPermission === 'ADMIN_DELETE_AUDIT_READ') {
    return isCompanyTenant(roles) ? 'COMPANY_TENANT:AUDIT_READ' : 'COMPANY_ADMIN:AUDIT_READ';
  }

  // For destructive company deletion by non-superuser (COMPANY_TENANT), require explicit ALLOW override
  const hasExplicitAllow = overrides.some((o) => String(o.effect).toUpperCase() === 'ALLOW');
  if (!isCompanyTenant(roles) || !hasExplicitAllow) {
    throw new ForbiddenError(
      `Role Admin saja tidak otomatis memberikan izin hapus perusahaan. Diperlukan izin khusus ${requiredPermission} (ALLOW) atau otorisasi Super Admin.`,
    );
  }

  return `COMPANY_TENANT:${requiredPermission}`;
}

/**
 * GET /api/v1/admin/deletions/audit-logs
 * Returns immutable deletion audit logs scoped to the administrator's authority.
 */
adminDeletionRouter.get('/audit-logs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await verifyAdminDeletionPermission(req, 'ADMIN_DELETE_AUDIT_READ');
    const user = req.user!;
    const roles = user.roles || [];
    const results = await CentralDeletionService.listAuditLogs({
      isSuper: isSuperAdmin(roles) && Boolean(user.is_superuser),
      tenantId: user.tenant_id ?? null,
      companyId: isCompanyTenant(roles) ? null : (user.company_id ?? null),
      limit: Number(req.query.limit || 50),
    });
    res.json({ success: true, results });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/admin/deletions/companies/:id
 * Dedicated Admin Deletion endpoint for permanently deleting a company.
 */
adminDeletionRouter.post('/companies/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const permissionVerified = await verifyAdminDeletionPermission(req, 'ADMIN_DELETE_COMPANY');
    const user = req.user!;
    const roles = user.roles || [];
    const companyId = String(req.params.id || '').trim();

    // Scope validation for non-superuser
    if (!(isSuperAdmin(roles) && user.is_superuser)) {
      const target = await prisma.core_company.findUnique({
        where: { id: companyId },
        select: { tenant_id: true },
      });
      if (!target || target.tenant_id !== user.tenant_id) {
        throw new ForbiddenError('Anda tidak memiliki cakupan otorisasi untuk menghapus perusahaan di luar tenant Anda.');
      }
    }

    const confirmationCode = String(req.body?.confirmation_code || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const forceFinancialOverride =
      Boolean(req.body?.force_financial_override) && isSuperAdmin(roles) && Boolean(user.is_superuser);

    if (!confirmationCode) {
      throw new ValidationError('confirmation_code wajib diisi sesuai kode perusahaan.');
    }

    const result = await CentralDeletionService.deleteCompany({
      companyId,
      channel: 'ADMIN',
      actor: buildActor(req),
      permissionVerified,
      confirmationCode,
      reason,
      requireConfirmation: true,
      forceFinancialOverride,
    });

    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/admin/deletions/tenants/:id
 * Dedicated Admin Deletion endpoint for deleting an empty Tenant (Super Admin only).
 */
adminDeletionRouter.post('/tenants/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const permissionVerified = await verifyAdminDeletionPermission(req, 'ADMIN_DELETE_TENANT');
    const tenantId = String(req.params.id || '').trim();
    const confirmationCode = String(req.body?.confirmation_code || '').trim();
    const reason = String(req.body?.reason || '').trim();

    const result = await CentralDeletionService.deleteTenant({
      tenantId,
      actor: buildActor(req),
      permissionVerified,
      confirmationCode,
      reason,
    });

    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});
