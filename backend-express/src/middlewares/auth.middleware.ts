/**
 * File: backend-express/src/middlewares/auth.middleware.ts
 *
 * Purpose: Implements request middleware responsibilities for the platform domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { UnauthorizedError, ForbiddenError } from '../utils/errors';
import prisma from '../config/database';
import { extractCookie } from '../utils/session-cookie';
import { loadAuthenticationSnapshotCoalesced, loadUserAccessContext } from '../modules/accounts/access-context.service';

function extractAccessToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }
  return extractCookie(req, 'access_token');
}

/**
 * Authentication Middleware.
 *
 * Extracts Bearer token from Authorization header,
 * verifies JWT signature, loads user from DB, injects into req.user.
 *
 * Matches Django: JWTAuthentication + IsAuthenticated behavior.
 */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractAccessToken(req);
  if (!token) {
    return next(new UnauthorizedError('Token autentikasi tidak valid atau tidak tersedia.'));
  }

  const payload = verifyAccessToken(token);
  if (!payload) {
    return next(new UnauthorizedError('Token autentikasi tidak valid atau sudah kedaluwarsa.'));
  }

  // Load fresh user from DB to ensure account is still active
  const authSnapshot = await loadAuthenticationSnapshotCoalesced(payload.userId);
  const user = authSnapshot?.user;

  if (!user || !user.is_active) {
    return next(new UnauthorizedError('Akun tidak aktif atau tidak ditemukan.'));
  }

  const access = await loadUserAccessContext(user.id, user, authSnapshot!.rows);

  // Administrative authority is derived from canonical role codes, not legacy booleans.
  req.user = {
    id: user.id,
    email: user.email,
    full_name: user.full_name ?? '',
    is_staff: user.is_staff,
    is_superuser: access.isSuperAdmin,
    status: user.status ?? 'ACTIVE',
    tenant_id: user.tenant_id,
    company_id: access.companyId,
    accessible_company_ids: access.companyIds,
    roles: access.roles,
    active_role_code: access.activeRoleCode,
    enabled_modules: access.enabledModules,
    delegated_modules: access.delegatedModules,
    module_access: access.moduleAccess,
    module_access_modes: access.moduleAccessModes,
    module_assignments: access.moduleAssignments ?? [],
    permission_overrides: access.permissionOverrides ?? [],
    cross_module_capabilities: access.crossModuleCapabilities ?? [],
    department_id: access.departmentId,
    department_code: access.departmentCode,
    department_name: access.departmentName,
    role_level: access.roleLevel,
    can_approve_division_scope: access.canApproveDivisionScope,
    can_override_budget: access.canOverrideBudget,
  };
  req.tenantId = user.tenant_id;

  // Enforce UU PDP Article 11 processing restriction on mutating endpoints (except logout/privacy self-service)
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
  const isPrivacyOrLogout =
    req.originalUrl.includes('/auth/logout') ||
    req.originalUrl.includes('/governance/my/');
  if (isMutating && !isPrivacyOrLogout) {
    try {
      const restricted = await prisma.$queryRawUnsafe<Array<{ processing_restricted: boolean }>>(
        `SELECT "processing_restricted" FROM "gov_user_privacy_control" WHERE "user_id" = $1 LIMIT 1`,
        user.id,
      );
      if (restricted[0]?.processing_restricted) {
        return next(
          new ForbiddenError(
            'Pemrosesan data akun Anda sedang dibatasi sesuai permohonan Pembatasan Pemrosesan (Pasal 11 UU PDP).',
          ),
        );
      }
    } catch {
      // Non-blocking if gov_user_privacy_control table is not yet initialized
    }
  }

  next();
}

/**
 * Optional authentication: attach user if token present, but don't reject if missing.
 * Use for endpoints that are public but may show more info when authenticated.
 */
export async function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractAccessToken(req);
  if (!token) return next();

  const payload = verifyAccessToken(token);
  if (!payload) return next();

  const authSnapshot = await loadAuthenticationSnapshotCoalesced(payload.userId);
  const user = authSnapshot?.user;

  if (user?.is_active) {
    const access = await loadUserAccessContext(user.id, user, authSnapshot!.rows);
    req.user = {
      id: user.id,
      email: user.email,
      full_name: user.full_name ?? '',
      is_staff: user.is_staff,
      is_superuser: access.isSuperAdmin,
      status: user.status ?? 'ACTIVE',
      tenant_id: user.tenant_id,
      company_id: access.companyId,
      accessible_company_ids: access.companyIds,
      roles: access.roles,
      active_role_code: access.activeRoleCode,
      enabled_modules: access.enabledModules,
      delegated_modules: access.delegatedModules,
      module_access: access.moduleAccess,
      module_access_modes: access.moduleAccessModes,
      module_assignments: access.moduleAssignments ?? [],
      permission_overrides: access.permissionOverrides ?? [],
      cross_module_capabilities: access.crossModuleCapabilities ?? [],
      department_id: access.departmentId,
      department_code: access.departmentCode,
      department_name: access.departmentName,
      role_level: access.roleLevel,
      can_approve_division_scope: access.canApproveDivisionScope,
      can_override_budget: access.canOverrideBudget,
    };
    req.tenantId = user.tenant_id;
  }

  next();
}
