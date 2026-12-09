/**
 * Canonical frontend mirror of the module boundaries mounted in
 * `backend-express/src/app.ts`. UI routing, navigation, and API preflight must
 * consume this registry instead of deriving module codes from URL labels.
 */

export const MODULE_CODES = [
  "CORE", "FINANCE", "PROJECTS", "CRM", "INVENTORY", "HR", "HRMS", "MARBOT",
  "REQUESTS", "SALES", "PROCUREMENT", "MANUFACTURING", "QUALITY",
  "ASSETS", "SERVICE", "LOGISTICS", "ANALYTICS", "IMPLEMENTATION", "REPORTING",
] as const;

export const OFFICIAL_CORE_MODULES = [
  "FINANCE",
  "PROJECTS",
  "CRM",
  "INVENTORY",
  "HR",
  "MARBOT",
] as const;

export type ModuleCode = typeof MODULE_CODES[number];

export interface ModulePermission {
  module_code: string;
  allow_read: boolean;
  allow_write: boolean;
}

export function getModuleOverride(permissions: readonly ModulePermission[] | null | undefined, module: string) {
  return permissions?.find((item) => item.module_code.toUpperCase() === module);
}

export const ROLE_CODES = {
  superAdmin: "ROLE-SUPER-ADMIN",
  companyAdmin: "ROLE-COMPANY-ADMIN",
  director: "ROLE-DIRECTOR",
  operationalManager: "ROLE-OM",
  projectManager: "ROLE-PM",
  supervisor: "ROLE-SUPERVISOR",
  crmLead: "ROLE-CRM-LEAD",
  sales: "ROLE-SALES",
  finance: "ROLE-FINANCE",
  staff: "ROLE-STAFF",
} as const;

export function normalizeRoleCode(value: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase();
  const aliases: Record<string, string> = {
    SUPER_ADMIN: ROLE_CODES.superAdmin,
    COMPANY_ADMIN: ROLE_CODES.companyAdmin,
    DIRECTOR: ROLE_CODES.director,
    OPERATIONAL_MANAGER: ROLE_CODES.operationalManager,
    PROJECT_MANAGER: ROLE_CODES.projectManager,
    SUPERVISOR: ROLE_CODES.supervisor,
    CRM_LEAD: ROLE_CODES.crmLead,
    SALES: ROLE_CODES.sales,
    FINANCE: ROLE_CODES.finance,
    STAFF: ROLE_CODES.staff,
  };
  return aliases[raw] ?? raw;
}

export function normalizeModuleCodes(values: readonly string[] | null | undefined): Set<ModuleCode> {
  const valid = new Set<string>(MODULE_CODES);
  return new Set(
    (values ?? [])
      .map((value) => String(value).trim().toUpperCase())
      .filter((value): value is ModuleCode => valid.has(value)),
  );
}

export interface RouteAccessContract {
  prefix: string;
  module: ModuleCode | null;
  roles: readonly string[] | null;
  moduleBypassRoles?: readonly string[];
  allowDelegation?: boolean;
}

/** Route contracts are ordered from the most specific route to the broadest. */
export const ROUTE_ACCESS_CONTRACTS: readonly RouteAccessContract[] = [
  { prefix: "/hr", module: "HR", roles: null },
  { prefix: "/requests", module: "REQUESTS", roles: null },
  { prefix: "/administration", module: null, roles: [ROLE_CODES.superAdmin, ROLE_CODES.companyAdmin] },
  { prefix: "/resources", module: "ANALYTICS", roles: [ROLE_CODES.superAdmin, ROLE_CODES.companyAdmin, ROLE_CODES.director], moduleBypassRoles: [ROLE_CODES.superAdmin, ROLE_CODES.companyAdmin] },
  { prefix: "/management-reports", module: "REPORTING", roles: [ROLE_CODES.operationalManager, ROLE_CODES.director], allowDelegation: true },
  { prefix: "/reporting", module: "REPORTING", roles: null },
  // Staff use the assigned-task projection to submit Weekly Tasks.
  // Baseline PROJECTS (Tier 3 OWN) grants /tasks, NOT full /projects PM console for non-project roles.
  { prefix: "/projects", module: "PROJECTS", roles: [ROLE_CODES.projectManager, ROLE_CODES.operationalManager, ROLE_CODES.director, ROLE_CODES.staff, ROLE_CODES.supervisor], allowDelegation: false },
  // Daily Tasks are a baseline company-user workspace. Business roles add
  // capabilities elsewhere and must never remove this personal workspace.
  { prefix: "/tasks", module: "PROJECTS", roles: null, allowDelegation: false },
  { prefix: "/finance", module: "FINANCE", roles: [ROLE_CODES.finance, ROLE_CODES.director], allowDelegation: true },
  { prefix: "/inventory", module: "INVENTORY", roles: null },
  { prefix: "/crm", module: "CRM", roles: [ROLE_CODES.companyAdmin, ROLE_CODES.crmLead, ROLE_CODES.sales, ROLE_CODES.director], allowDelegation: true },
  { prefix: "/dashboard", module: null, roles: null },
] as const;

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function getRouteAccessContract(pathname: string): RouteAccessContract | undefined {
  const path = pathname.split(/[?#]/, 1)[0] || "/";
  return ROUTE_ACCESS_CONTRACTS.find((contract) => matchesPrefix(path, contract.prefix));
}

export function hasModuleEntitlement(
  enabledModules: readonly string[] | null | undefined,
  module: ModuleCode | null | undefined,
  isSuperAdmin = false,
): boolean {
  if (!module || isSuperAdmin) return true;
  const set = normalizeModuleCodes(enabledModules);
  if (set.has(module)) return true;
  if (["HR", "HRMS", "REQUESTS"].includes(module) && (set.has("HR") || set.has("HRMS") || set.has("REQUESTS"))) return true;
  if (module === "SALES" && set.has("CRM")) return true;
  if (module === "ASSETS" && set.has("INVENTORY")) return true;
  if (module === "SERVICE" && set.has("CRM")) return true;
  return false;
}

export function canAccessRoute(input: {
  pathname: string;
  enabledModules?: readonly string[] | null;
  moduleAccessModes?: FrontendAccessContext['moduleAccessModes'];
  delegatedModules?: readonly string[] | null;
  moduleAccess?: readonly ModulePermission[] | null;
  moduleAssignments?: FrontendAccessContext['moduleAssignments'];
  permissionOverrides?: FrontendAccessContext['permissionOverrides'];
  activeRoleCode?: unknown;
  isSuperAdmin?: boolean;
}): boolean {
  const contract = getRouteAccessContract(input.pathname);
  if (!contract) return true;
  const activeRole = normalizeRoleCode(input.activeRoleCode);
  const superAdmin = Boolean(input.isSuperAdmin || activeRole === ROLE_CODES.superAdmin);
  if (superAdmin) return true;

  const bypassesModule = Boolean(contract.moduleBypassRoles?.includes(activeRole));
  if (!bypassesModule && !hasModuleEntitlement(input.enabledModules, contract.module)) return false;

  const candidateModules = contract.module
    ? (MODULE_ASSIGNMENT_ALIASES[contract.module] ?? [contract.module])
    : [];
  const moduleAccessMode = (
    input.moduleAccessModes?.find((item) =>
      String(item.module_code || "").toUpperCase() === contract.module
    ) ?? input.moduleAccessModes?.find((item) =>
      candidateModules.includes(String(item.module_code || "").toUpperCase() as ModuleCode)
    )
  )?.access_mode?.toUpperCase();
  if (moduleAccessMode === "ASSIGNMENT" && contract.module) {
    const assignments = (input.moduleAssignments ?? []).filter((assignment) =>
      candidateModules.some((mod) => isUsableModuleAssignment(assignment, mod))
    );
    const readOverride = input.permissionOverrides?.find((item) =>
      candidateModules.includes(String(item.module_code || "").toUpperCase() as ModuleCode)
      && String(item.action_code || "").toUpperCase() === "READ"
    );
    if (String(readOverride?.effect || "").toUpperCase() === "DENY") return false;
    // Seluruh user perusahaan otomatis memiliki akses Self-Service pada modul HR (Meeting, Lembur/Request, Slip Gaji pribadi)
    if (contract.module === "HR" || contract.module === "REQUESTS") return true;
    if (!assignments.length) return false;
    const hasRead = assignments.some((assignment) => {
      if (typeof assignment.allow_read === "boolean") return assignment.allow_read;
      const codes = new Set((assignment.capability_codes || []).map((code: string) => String(code).toUpperCase()));
      return codes.has("READ") || candidateModules.some((mod) => codes.has(`${mod}:READ`));
    });
    if (!hasRead && String(readOverride?.effect || "").toUpperCase() !== "ALLOW") return false;
    return true;
  }

  const override = contract.module && getModuleOverride(input.moduleAccess, contract.module);
  if (override && !override.allow_read) return false;
  if (!contract.roles || contract.roles.includes(activeRole)) return true;

  if (contract.allowDelegation === false) return false;

  // Backend requireRole accepts an explicit per-user module delegation after
  // requireModuleAccess. Preserve that exact exception on frontend routes only when allowed.
  return Boolean(
    override?.allow_read
    || (contract.module && normalizeModuleCodes(input.delegatedModules).has(contract.module)),
  );
}

export interface ApiAccessContract {
  prefix: string;
  module: ModuleCode;
  roles?: readonly string[];
  allowDelegation?: boolean;
}

const CRM_ROLES = [ROLE_CODES.companyAdmin, ROLE_CODES.crmLead, ROLE_CODES.sales, ROLE_CODES.director] as const;
const PROJECT_ROLES = [ROLE_CODES.companyAdmin, ROLE_CODES.projectManager, ROLE_CODES.operationalManager, ROLE_CODES.director, ROLE_CODES.supervisor, ROLE_CODES.staff] as const;
const FINANCE_ROLES = [ROLE_CODES.finance, ROLE_CODES.director] as const;

const API_ACCESS_CONTRACTS: readonly ApiAccessContract[] = [
  { prefix: "/api/v1/commands/reporting/crm-sales-dashboard", module: "CRM", roles: CRM_ROLES },
  { prefix: "/api/v1/commands/reporting/finance-main-dashboard", module: "FINANCE", roles: FINANCE_ROLES },
  { prefix: "/api/v1/commands/reporting/portfolio-financial-performance", module: "PROJECTS", roles: [ROLE_CODES.projectManager, ROLE_CODES.operationalManager, ROLE_CODES.director, ROLE_CODES.finance] },
  { prefix: "/api/v1/commands/sales", module: "SALES", roles: CRM_ROLES },
  { prefix: "/api/v1/commands/projects", module: "PROJECTS", roles: PROJECT_ROLES },
  { prefix: "/api/v1/commands/finance", module: "FINANCE", roles: FINANCE_ROLES },
  { prefix: "/api/v1/requests", module: "REQUESTS" },
  { prefix: "/api/v1/request", module: "REQUESTS" },
  { prefix: "/api/v1/marbot", module: "MARBOT" },
  { prefix: "/api/v1/management-reports", module: "REPORTING", roles: [ROLE_CODES.operationalManager, ROLE_CODES.director], allowDelegation: true },
  { prefix: "/api/v1/crm", module: "CRM", roles: CRM_ROLES, allowDelegation: true },
  { prefix: "/api/v1/sales", module: "SALES", roles: CRM_ROLES, allowDelegation: true },
  // Backend project scope is authoritative. This module also serves the
  // personal Daily Task baseline shared by every company user.
  { prefix: "/api/v1/projects", module: "PROJECTS" },
  { prefix: "/api/v1/finance", module: "FINANCE", roles: FINANCE_ROLES, allowDelegation: true },
  { prefix: "/api/v1/master-data/products", module: "INVENTORY" },
  { prefix: "/api/v1/master-data/product-categories", module: "INVENTORY" },
  { prefix: "/api/v1/master-data/warehouses", module: "INVENTORY" },
  { prefix: "/api/v1/master-data/warehouse-locations", module: "INVENTORY" },
  { prefix: "/api/v1/procurement", module: "PROCUREMENT" },
  { prefix: "/api/v1/inventory", module: "INVENTORY" },
  { prefix: "/api/v1/manufacturing", module: "MANUFACTURING" },
  { prefix: "/api/v1/quality", module: "QUALITY" },
  { prefix: "/api/v1/assets", module: "ASSETS" },
  { prefix: "/api/v1/service", module: "SERVICE" },
  { prefix: "/api/v1/logistics", module: "LOGISTICS" },
  { prefix: "/api/v1/analytics", module: "ANALYTICS" },
  { prefix: "/api/v1/implementation", module: "IMPLEMENTATION" },
  { prefix: "/api/v1/reporting", module: "REPORTING" },
] as const;

function requestPath(url: string): string {
  try {
    return new URL(url, "http://frontend.local").pathname;
  } catch {
    return url.split(/[?#]/, 1)[0];
  }
}

/** Resolves the module enforced by Backend for a concrete API endpoint. */
export function getApiAccessContract(url: string): ApiAccessContract | undefined {
  const path = requestPath(url);
  if (/^\/api\/v1\/projects\/assignable-users\/?$/i.test(path)
      || /^\/api\/v1\/projects\/main-tasks\/[^/]+\/assign[-_]members\/?$/i.test(path)) {
    return { prefix: path, module: "PROJECTS", roles: [ROLE_CODES.projectManager, ROLE_CODES.operationalManager], allowDelegation: false };
  }
  if (/^\/api\/v1\/requests\/[^/]+\/(?:validate-om|verify-lpj-om)\/?$/i.test(path)) {
    return { prefix: path, module: "REQUESTS", roles: [ROLE_CODES.operationalManager], allowDelegation: false };
  }
  if (/^\/api\/v1\/requests\/[^/]+\/approve-exec\/?$/i.test(path)) {
    return { prefix: path, module: "REQUESTS", roles: [ROLE_CODES.projectManager, ROLE_CODES.director], allowDelegation: false };
  }
  if (/^\/api\/v1\/requests\/[^/]+\/disburse\/?$/i.test(path)) {
    return { prefix: path, module: "REQUESTS", roles: [ROLE_CODES.finance], allowDelegation: false };
  }
  if (/^\/api\/v1\/crm\/opportunities\/[^/]+\/executive-override\/?$/i.test(path)) {
    return { prefix: path, module: "CRM", roles: [ROLE_CODES.director], allowDelegation: false };
  }
  if (/^\/api\/v1\/crm\/executive-approvals\/[^/]+\/(?:decide|approve|reject)\/?$/i.test(path)) {
    return { prefix: path, module: "CRM", roles: [ROLE_CODES.director, ROLE_CODES.crmLead], allowDelegation: false };
  }
  const workflow = path.match(/^\/api\/v1\/commands\/workflow\/(?:transitions|execute)\/([^/]+)/i)?.[1]?.toUpperCase();
  if (workflow === "PROJECT") return { prefix: path, module: "PROJECTS" };
  if (workflow === "SALES_ORDER") return { prefix: path, module: "SALES" };
  if (workflow === "PURCHASE_ORDER") return { prefix: path, module: "PROCUREMENT" };
  return API_ACCESS_CONTRACTS.find((contract) => matchesPrefix(path, contract.prefix));
}

export interface FrontendAccessContext {
  enabledModules?: readonly string[] | null;
  delegatedModules?: readonly string[] | null;
  moduleAccess?: readonly ModulePermission[] | null;
  moduleAccessModes?: readonly { module_code: string; access_mode: string }[] | null;
  moduleAssignments?: readonly {
    module_code: string;
    profile_id?: string | null;
    profile_code?: string | null;
    profile_active?: boolean;
    status?: string;
    capability_codes?: readonly string[];
    data_scope?: string;
    tier_level?: number;
    allow_export?: boolean;
    allow_read?: boolean;
    allow_write?: boolean;
    allow_approve?: boolean;
    allow_delete?: boolean;
    allow_manage_users?: boolean;
  }[] | null;
  permissionOverrides?: readonly {
    module_code: string;
    action_code: string;
    effect: string;
  }[] | null;
  activeRoleCode?: unknown;
  isSuperAdmin?: boolean;
  dashboardWidgets?: readonly string[] | null;
}

function isUsableModuleAssignment(
  assignment: NonNullable<FrontendAccessContext['moduleAssignments']>[number],
  moduleCode: string,
): boolean {
  if (String(assignment.module_code || '').toUpperCase() !== moduleCode
    || String(assignment.status || '').toUpperCase() !== 'ACTIVE') return false;
  if (assignment.profile_id) {
    return Boolean(assignment.profile_active)
      && String(assignment.profile_code || '').toUpperCase().startsWith(`${moduleCode}:`);
  }
  if (assignment.tier_level === null || assignment.tier_level === undefined
    || String(assignment.tier_level).trim() === '') return false;
  const tier = Number(assignment.tier_level);
  return !assignment.profile_code && Number.isInteger(tier) && tier >= 0 && tier <= 3
    && assignment.allow_read !== false;
}

const MODULE_ASSIGNMENT_ALIASES: Partial<Record<ModuleCode, readonly ModuleCode[]>> = {
  HR: ["HR", "HRMS", "REQUESTS"],
  HRMS: ["HRMS", "HR", "REQUESTS"],
  SALES: ["SALES", "CRM"],
  REQUESTS: ["REQUESTS", "HRMS", "HR"],
  ASSETS: ["ASSETS", "INVENTORY"],
  SERVICE: ["SERVICE", "CRM"],
};

export function canRequestApi(url: string, access: FrontendAccessContext): boolean {
  const contract = getApiAccessContract(url);
  if (!contract) return true;
  const activeRole = normalizeRoleCode(access.activeRoleCode);
  const superAdmin = Boolean(access.isSuperAdmin || activeRole === ROLE_CODES.superAdmin);
  if (!hasModuleEntitlement(access.enabledModules, contract.module, superAdmin)) return false;
  const override = getModuleOverride(access.moduleAccess, contract.module);
  if (!superAdmin && override && !override.allow_read) return false;
  const candidateModules = MODULE_ASSIGNMENT_ALIASES[contract.module] ?? [contract.module];
  const moduleAccessMode = (
    access.moduleAccessModes?.find((item) => String(item.module_code || "").toUpperCase() === contract.module)
    ?? access.moduleAccessModes?.find((item) => candidateModules.includes(String(item.module_code || "").toUpperCase() as ModuleCode))
  )?.access_mode?.toUpperCase();
  if (!superAdmin && moduleAccessMode === "ASSIGNMENT" && contract.module) {
    const isHrSelfServiceApi =
      (contract.module === "HR" && /\/api\/v1\/hr\/(meetings\/my|overtimes\/my|payslips\/my)/i.test(url))
      || contract.module === "REQUESTS"
      || contract.module === "HRMS";
    const assignments = (access.moduleAssignments ?? []).filter((assignment) =>
      candidateModules.some((mod) => isUsableModuleAssignment(assignment, mod))
    );
    if (!assignments.length && isHrSelfServiceApi) return true;
    if (!assignments.length) return false;
    const permissionOverride = access.permissionOverrides?.find((item) =>
      candidateModules.includes(String(item.module_code || "").toUpperCase() as ModuleCode)
      && String(item.action_code || "").toUpperCase() === "READ"
    );
    if (String(permissionOverride?.effect || "").toUpperCase() === "DENY") return false;
    const hasRead = assignments.some((assignment) => {
      if (typeof assignment.allow_read === "boolean") return assignment.allow_read;
      const codes = new Set((assignment.capability_codes || []).map((code) => String(code).toUpperCase()));
      return codes.has("READ") || candidateModules.some((mod) => codes.has(`${mod}:READ`));
    });
    if (!hasRead && String(permissionOverride?.effect || "").toUpperCase() !== "ALLOW") return false;
    if (!contract.roles || contract.allowDelegation !== false) return true;
  }
  if (superAdmin || !contract.roles || contract.roles.includes(activeRole)) return true;
  if (contract.allowDelegation === false) return false;
  return Boolean(override?.allow_read || normalizeModuleCodes(access.delegatedModules).has(contract.module));
}

export type DashboardSection = "projects" | "finance" | "crm" | "hr";

const DASHBOARD_SECTION_CONTRACTS: Record<DashboardSection, { module: ModuleCode; roles: readonly string[] }> = {
  projects: { module: "PROJECTS", roles: [...PROJECT_ROLES, ROLE_CODES.crmLead, ROLE_CODES.sales] },
  finance: { module: "FINANCE", roles: FINANCE_ROLES },
  crm: { module: "CRM", roles: CRM_ROLES },
  hr: { module: "HR", roles: [] },
};

/** Mirrors Dashboard BFF `SECTION_ROLES` and modular dashboard widgets without treating its sections as direct module URLs. */
export function isLevel1FinanceUser(user: {
  roles?: readonly (string | { role?: string; role_code?: string })[] | null;
  active_role_code?: unknown;
  is_superuser?: boolean;
  module_assignments?: FrontendAccessContext['moduleAssignments'];
} | null | undefined): boolean {
  if (!user) return false;
  const activeRole = normalizeRoleCode(user.active_role_code);
  const roles = (user.roles ?? []).map((r) =>
    normalizeRoleCode(typeof r === 'string' ? r : (r?.role_code ?? r?.role)),
  );
  if (user.is_superuser || activeRole === ROLE_CODES.superAdmin || roles.includes(ROLE_CODES.superAdmin)) {
    return true;
  }
  return (user.module_assignments ?? []).some(
    (assignment) => isUsableModuleAssignment(assignment, 'FINANCE') && Number(assignment.tier_level) === 1,
  );
}

export function canRequestDashboardSection(section: DashboardSection, access: FrontendAccessContext): boolean {
  const contract = DASHBOARD_SECTION_CONTRACTS[section];
  const activeRole = normalizeRoleCode(access.activeRoleCode);
  const superAdmin = Boolean(access.isSuperAdmin || activeRole === ROLE_CODES.superAdmin);
  if (!hasModuleEntitlement(access.enabledModules, contract.module, superAdmin)) return false;
  if (superAdmin) return true;

  const moduleAccessMode = access.moduleAccessModes?.find((item) =>
    String(item.module_code || "").toUpperCase() === contract.module
  )?.access_mode?.toUpperCase();
  const moduleAssignments = access.moduleAssignments?.filter((assignment) =>
    isUsableModuleAssignment(assignment, contract.module)
  ) ?? [];
  if (moduleAccessMode === "ASSIGNMENT") {
    if (!moduleAssignments.length) return false;
    const readOverride = access.permissionOverrides?.find((item) =>
      String(item.module_code || "").toUpperCase() === contract.module
      && String(item.action_code || "").toUpperCase() === "READ"
    );
    if (String(readOverride?.effect || "").toUpperCase() === "DENY") return false;
    const hasRead = moduleAssignments.some((assignment) => {
      if (typeof assignment.allow_read === "boolean") return assignment.allow_read;
      const codes = new Set((assignment.capability_codes || []).map((code) => String(code).toUpperCase()));
      return codes.has("READ") || codes.has(`${contract.module}:READ`);
    });
    return hasRead || String(readOverride?.effect || "").toUpperCase() === "ALLOW";
  }
  if (contract.roles.includes(activeRole)) return true;

  const widgets = new Set((access.dashboardWidgets || []).map((w) => String(w).toUpperCase()));
  if (section === "projects" && (widgets.has("DASH_PERSONAL") || widgets.has("DASH_PROJECTS") || widgets.has("DASH_EXECUTIVE"))) {
    return true;
  }
  if (section === "finance" && (widgets.has("DASH_FINANCE") || widgets.has("DASH_EXECUTIVE"))) {
    return true;
  }
  if (section === "crm" && (widgets.has("DASH_CRM") || widgets.has("DASH_EXECUTIVE"))) {
    return true;
  }

  const delegated = normalizeModuleCodes(access.delegatedModules);
  if (delegated.has(contract.module)) return true;

  return false;
}
