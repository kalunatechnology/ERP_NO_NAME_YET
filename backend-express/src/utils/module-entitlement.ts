import prisma from '../config/database';

/**
 * Checks whether a target ERP module is enabled and currently effective for a company.
 * Used to make cross-module integrations progressive/optional:
 * - Enabled: run full cross-module integration.
 * - Disabled: gracefully skip external module side effects so the calling module works standalone.
 */
export async function isCompanyModuleEnabled(
  companyId: string | null | undefined,
  moduleCode: string,
  db: any = prisma,
): Promise<boolean> {
  const cid = String(companyId || '').trim();
  const code = String(moduleCode || '').trim().toUpperCase();
  if (!cid || !code) return false;

  try {
    const access = await db.iam_company_module_access.findFirst({
      where: {
        company_id: cid,
        module_code: code,
        enabled: true,
      },
      select: {
        enabled: true,
        effective_from: true,
        effective_until: true,
      },
    });
    if (!access || !access.enabled) return false;
    const now = new Date();
    if (access.effective_from && access.effective_from > now) return false;
    if (access.effective_until && access.effective_until < now) return false;
    return true;
  } catch {
    return false;
  }
}
