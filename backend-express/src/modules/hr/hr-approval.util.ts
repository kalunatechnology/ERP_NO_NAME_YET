import type { NextFunction, Request, Response } from 'express';
import prisma from '../../config/database';
import { ForbiddenError } from '../../utils/errors';
import { requireModuleTier } from '../../middlewares/rbac.middleware';

/**
 * Peran yang dianggap "atasan HR" (Direktur / Executive).
 * Mereka memutuskan lembur & cuti milik HR Tier 1 (yang tidak boleh ACC miliknya sendiri).
 * Company Admin dan Super Admin tidak ikut dalam alur persetujuan ini.
 */
const EXECUTIVE_ROLE_CODES = new Set(['DIRECTOR']);

function normalizeRole(role: unknown): string {
  return String(role ?? '').trim().toUpperCase().replace(/^ROLE[-_]/, '').replace(/-/g, '_');
}

export function isExecutiveUser(user?: { roles?: readonly string[]; active_role_code?: string | null } | null): boolean {
  if (!user) return false;
  const roles = [...(user.roles ?? []), user.active_role_code ?? ''];
  return roles.some((role) => EXECUTIVE_ROLE_CODES.has(normalizeRole(role)));
}

/** True bila user memegang assignment HR/HRMS Tier 1 aktif pada company. */
export async function isHrTier1User(companyId: string, userId: string): Promise<boolean> {
  const row = await (prisma as any).iam_user_module_assignment.findFirst({
    where: { company_id: companyId, user_id: userId, module_code: { in: ['HR', 'HRMS'] }, tier_level: 1, status: 'ACTIVE' },
    select: { user_id: true },
  }).catch(() => null);
  return Boolean(row);
}

/** Direktur aktif pada company (penerima eskalasi pengajuan HR Tier 1). */
export async function getExecutiveUserIds(companyId: string): Promise<string[]> {
  const roles = await prisma.iam_role.findMany({
    where: { role_code: { in: ['DIRECTOR'] as any }, OR: [{ company_id: companyId }, { company_id: null }] },
    select: { id: true },
  }).catch(() => [] as Array<{ id: string }>);
  if (!roles.length) return [];
  const links = await prisma.iam_user_role.findMany({
    where: { role_id: { in: roles.map((role) => role.id) }, OR: [{ company_id: companyId }, { company_id: null }] },
    select: { user_id: true },
  }).catch(() => [] as Array<{ user_id: string | null }>);
  const userIds = [...new Set(links.map((link) => link.user_id).filter((id): id is string => Boolean(id)))];
  if (!userIds.length) return [];
  const [memberships, users] = await Promise.all([
    prisma.iam_user_company_membership.findMany({ where: { company_id: companyId, user_id: { in: userIds }, status: 'ACTIVE' }, select: { user_id: true } }),
    prisma.iam_user.findMany({ where: { id: { in: userIds }, is_active: true, status: 'ACTIVE' }, select: { id: true } }),
  ]);
  const active = new Set(users.map((user) => user.id));
  return [...new Set(memberships.map((m) => m.user_id).filter((id) => active.has(id)))];
}

/** Lolos bila user adalah Direktur/Executive, atau memenuhi tier HR minimal yang diminta. */
export function requireHrTierOrExecutive(maxTierLevel: 1 | 2 | 3) {
  const tierGuard = requireModuleTier('HR', maxTierLevel);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isExecutiveUser(req.user as any)) return next();
    return tierGuard(req, res, next);
  };
}

/** Hanya Direktur/Executive (tidak termasuk Company Admin & Super Admin). */
export function requireExecutive(req: Request, _res: Response, next: NextFunction): void {
  if (!isExecutiveUser(req.user as any)) return next(new ForbiddenError('Hanya Direktur/Executive yang dapat mengakses fitur ini.'));
  next();
}