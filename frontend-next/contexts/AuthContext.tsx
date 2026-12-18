/**
 * Purpose: Defines application infrastructure contracts and their integration boundary for the frontend application.
 * Responsibility: Documents and exposes only the behavior implemented in this file; function comments identify inputs, outputs, dependencies, and side effects.
 * AuthContext — Global JWT Auth State & Multitenant Company Scoping
 * Provides: user, company, companies, isAdmin, userRole, isAuthenticated, login, logout, setCompany
 */
"use client";

import React, {
  createContext, useContext, useEffect, useReducer, useCallback, useRef, ReactNode,
} from "react";
import {
  changeActiveRole, loginUser, logoutUser, getMyProfile, getCompanies, UserProfile, LoginPayload,
} from "@/lib/api/auth.api";
import { normalizeRoleCode } from "@/lib/access/module-contract";

/* ── UUID Regex Helper ───────────────────────── */
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ── Cookie Helpers (Non-sensitive routing flag only; JWT is HttpOnly from backend) ── */
function setAuthCookie(_token?: string) {
  if (typeof document !== "undefined") {
    const secureAttr = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `access_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 UTC; SameSite=Lax${secureAttr}`;
    document.cookie = `erp_session=1; path=/; max-age=86400; SameSite=Lax${secureAttr}`;
  }
}

function removeAuthCookie() {
  if (typeof document !== "undefined") {
    const secureAttr = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `access_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 UTC; SameSite=Lax${secureAttr}`;
    document.cookie = `erp_session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 UTC; SameSite=Lax${secureAttr}`;
  }
}

/* ── Role Type ───────────────────────────────── */
export type UserRoleType = "super_admin" | "company_tenant" | "company_admin" | "executive" | "pm" | "om" | "finance" | "crm" | "staff";
export type DepartmentRoleLevel = "GM" | "SPV" | "STAFF";

export function detectDepartmentRoleLevel(user: any): DepartmentRoleLevel {
  const explicit = String(user?.role_level || "").trim().toUpperCase();
  if (explicit === "GM" || explicit === "SPV" || explicit === "STAFF") return explicit as DepartmentRoleLevel;
  const roles = extractRoleCodes(user);
  if (roles.some((r) => ["ROLE-SUPER-ADMIN", "ROLE-COMPANY-TENANT", "ROLE-COMPANY-ADMIN", "ROLE-DIRECTOR"].includes(r))) return "GM";
  if (roles.some((r) => ["ROLE-OM", "ROLE-PM", "ROLE-CRM-LEAD", "ROLE-FINANCE"].includes(r))) return "SPV";
  return "STAFF";
}

/**
 * extractRoleCodes coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function extractRoleCodes(user: any): string[] {
  if (!Array.isArray(user?.roles)) return [];
  const rawCodes = user.roles.flatMap((role: any) => {
    if (typeof role === "string") return [normalizeRoleCode(role)];
    if (role && typeof role === "object") {
      return [role.role_code, role.code, role.role]
        .filter(Boolean)
        .map(normalizeRoleCode);
    }
    return [];
  });
  return Array.from(new Set<string>(rawCodes));
}

/**
 * Detects the user's primary role from canonical role codes returned by the backend.
 * Priority: executive > om > pm > finance > crm > staff
 */
export function detectRole(user: any): UserRoleType {
  const roles = extractRoleCodes(user);
  if (roles.includes("ROLE-SUPER-ADMIN")) return "super_admin";
  if (roles.includes("ROLE-COMPANY-TENANT") && !user?.active_role_code) return "company_tenant";
  if (roles.includes("ROLE-COMPANY-ADMIN") && !user?.active_role_code) return "company_admin";

  const selected = normalizeRoleCode(user?.active_role_code);
  const orderedRoles = selected && roles.includes(selected)
    ? [selected, ...roles.filter((role) => role !== selected)]
    : roles;
  const role = orderedRoles[0];
  if (role === "ROLE-COMPANY-TENANT") return "company_tenant";
  if (role === "ROLE-COMPANY-ADMIN") return "company_admin";
  if (role === "ROLE-DIRECTOR") return "executive";
  if (role === "ROLE-OM") return "om";
  if (role === "ROLE-PM") return "pm";
  if (role === "ROLE-FINANCE") return "finance";
  if (["ROLE-CRM-LEAD", "ROLE-SALES"].includes(role)) return "crm";

  return "staff";
}

/** Human-readable role label for display */
export function getRoleLabel(role: UserRoleType): string {
  switch (role) {
    case "super_admin": return "Super Administrator";
    case "company_tenant": return "Company Tenant Administrator";
    case "company_admin": return "Company Administrator";
    case "executive": return "Executive / Director";
    case "om":        return "Operational Manager";
    case "pm":        return "Project Manager";
    case "finance":   return "Finance Controller";
    case "crm":       return "CRM & Sales";
    default:          return "Staff";
  }
}

/** Role badge color */
export function getRoleBadgeStyle(role: UserRoleType): { bg: string; text: string } {
  switch (role) {
    case "super_admin": return { bg: "#FDF2F8", text: "#9D174D" };
    case "company_tenant": return { bg: "#EEF2FF", text: "#3730A3" };
    case "company_admin": return { bg: "#ECFDF5", text: "#047857" };
    case "executive": return { bg: "#F0FDF4", text: "#15803D" };
    case "om":        return { bg: "#FEF3C7", text: "#92400E" };
    case "pm":        return { bg: "#EFF6FF", text: "#1D4ED8" };
    case "finance":   return { bg: "#FFF7ED", text: "#C2410C" };
    case "crm":       return { bg: "#FAF5FF", text: "#7E22CE" };
    default:          return { bg: "#F9FAFB", text: "#374151" };
  }
}

/* ── State ───────────────────────────────────── */
export interface CompanyItem {
  id: string | number;
  name: string;
  code?: string;
}

interface AuthState {
  user: UserProfile | null;
  company: string | null;
  companies: CompanyItem[];
  isAdmin: boolean;
  userRole: UserRoleType;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}

type AuthAction =
  | { type: "LOADING" }
  | { type: "LOGIN_SUCCESS"; user: UserProfile; company: string | null; companies: CompanyItem[]; isAdmin: boolean; userRole: UserRoleType }
  | { type: "LOGOUT" }
  | { type: "ERROR"; message: string }
  | { type: "SET_COMPANY"; company: string | null }
  | { type: "SET_COMPANIES"; companies: CompanyItem[] }
  | { type: "CLEAR_ERROR" };

/**
 * checkIsAdmin coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function checkIsAdmin(user: any): boolean {
  if (!user) return false;
  const roles = extractRoleCodes(user);
  return roles.includes("ROLE-SUPER-ADMIN") || roles.includes("ROLE-COMPANY-TENANT") || roles.includes("ROLE-COMPANY-ADMIN");
}

function assignedCompanyItems(user: UserProfile): CompanyItem[] {
  if (!user.company_id) return [];
  const company = user.company;
  return [{
    id: company?.id || user.company_id,
    name: company?.name || company?.legal_name || "Company",
    code: company?.code || company?.company_code,
  }];
}

/** Only values that can change application identity, access, or visible profile
 * state participate in the comparison. Sorting makes equivalent API payloads
 * stable even when PostgreSQL returns array rows in a different order. */
function profileStateSignature(user: UserProfile | null): string {
  if (!user) return "";
  const value = user as UserProfile & Record<string, unknown>;
  const roles = (user.roles || []).map((role) => ({
    role_code: normalizeRoleCode(role.role_code || role.role || ""),
    company_id: role.company_id == null ? null : String(role.company_id),
  })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  return JSON.stringify({
    id: String(user.id),
    email: user.email,
    username: user.username || "",
    full_name: user.full_name || "",
    company_id: user.company_id || null,
    department_id: user.department_id || null,
    department_code: user.department_code || null,
    department_name: user.department_name || null,
    role_level: detectDepartmentRoleLevel(user),
    active_role_code: normalizeRoleCode(user.active_role_code || ""),
    enabled_modules: [...(user.enabled_modules || [])].map(String).sort(),
    delegated_modules: [...(user.delegated_modules || [])].map(String).sort(),
    module_access: [...(user.module_access || [])].sort((left, right) => left.module_code.localeCompare(right.module_code)),
    module_access_modes: [...(user.module_access_modes || [])]
      .sort((left, right) => left.module_code.localeCompare(right.module_code)),
    module_assignments: [...(user.module_assignments || [])]
      .sort((left, right) => `${left.module_code}:${left.profile_code || ""}:${left.status || ""}`
        .localeCompare(`${right.module_code}:${right.profile_code || ""}:${right.status || ""}`)),
    permission_overrides: [...(user.permission_overrides || [])]
      .sort((left, right) => `${left.module_code}:${left.action_code}`.localeCompare(`${right.module_code}:${right.action_code}`)),
    is_superuser: Boolean(user.is_superuser),
    is_staff: Boolean(user.is_staff),
    is_active: value.is_active ?? true,
    status: value.status ?? "ACTIVE",
    roles,
  });
}

/**
 * authReducer coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case "LOADING":
      return { ...state, isLoading: true, error: null };
    case "LOGIN_SUCCESS":
      return {
        ...state,
        user: action.user,
        company: action.company,
        companies: action.companies,
        isAdmin: action.isAdmin,
        userRole: action.userRole,
        isAuthenticated: true,
        isLoading: false,
        error: null,
      };
    case "LOGOUT":
      return { user: null, company: null, companies: [], isAdmin: false, userRole: "staff", isAuthenticated: false, isLoading: false, error: null };
    case "ERROR":
      return { ...state, isLoading: false, error: action.message };
    case "SET_COMPANY":
      return { ...state, company: action.company };
    case "SET_COMPANIES":
      return { ...state, companies: action.companies };
    case "CLEAR_ERROR":
      return { ...state, error: null };
    default:
      return state;
  }
}

/* ── Context ────────────────────────────────── */
export interface AuthContextValue extends AuthState {
  roleLevel: DepartmentRoleLevel;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  canApproveDivisionScope: boolean;
  canOverrideBudget: boolean;
  login: (email: string, password: string) => Promise<LoginPayload>;
  completeAuthenticatedSession: (authenticatedUser?: UserProfile) => Promise<UserProfile>;
  logout: () => Promise<void>;
  setCompany: (id: string | null) => void;
  refreshProfile: () => Promise<void>;
  setActiveRole: (roleCode: string) => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/* ── Provider ───────────────────────────────── */
/**
 * AuthProvider coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(authReducer, {
    user: null,
    company: null,
    companies: [],
    isAdmin: false,
    userRole: "staff",
    isAuthenticated: false,
    isLoading: true,
    error: null,
  });
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const profileRefreshPromiseRef = useRef<Promise<void> | null>(null);
  const lastProfileRefreshAtRef = useRef(0);

  // API 401 handling stays on the active route. The app shell observes this
  // state and replaces protected content with an in-place session notice.
  useEffect(() => {
    const handleSessionExpired = () => dispatch({ type: "LOGOUT" });
    window.addEventListener("erp:session-expired", handleSessionExpired);
    return () => window.removeEventListener("erp:session-expired", handleSessionExpired);
  }, []);

  const setCompany = useCallback((id: string | null) => {
    if (id && (UUID_REGEX.test(String(id).trim()) || String(id) === "all")) {
      localStorage.setItem("erp.company", String(id));
      localStorage.setItem("active_company_id", String(id));
    } else {
      localStorage.removeItem("erp.company");
      localStorage.removeItem("active_company_id");
    }
    dispatch({ type: "SET_COMPANY", company: id });
  }, []);

  const refreshProfile = useCallback(async () => {
    if (profileRefreshPromiseRef.current) return profileRefreshPromiseRef.current;
    const pending = (async () => {
      const user = await getMyProfile();
      const userRole = detectRole(user);
      const current = latestStateRef.current;
      const assignedCompany = user.company_id || user.roles?.[0]?.company_id || null;
      const canSwitchCompany = userRole === "super_admin" || userRole === "company_tenant";
      const activeCompany = canSwitchCompany ? current.company : assignedCompany;
      if (!canSwitchCompany) {
        if (activeCompany) {
          localStorage.setItem("erp.company", String(activeCompany));
          localStorage.setItem("active_company_id", String(activeCompany));
        } else {
          localStorage.removeItem("erp.company");
          localStorage.removeItem("active_company_id");
        }
      }
      lastProfileRefreshAtRef.current = Date.now();
      const nextCompany = activeCompany ? String(activeCompany) : null;
      if (
        profileStateSignature(current.user) === profileStateSignature(user) &&
        current.company === nextCompany &&
        current.userRole === userRole
      ) {
        return;
      }
      dispatch({
        type: "LOGIN_SUCCESS",
        user,
        company: nextCompany,
        companies: current.companies,
        isAdmin: checkIsAdmin(user),
        userRole,
      });
    })().finally(() => {
      profileRefreshPromiseRef.current = null;
    });
    profileRefreshPromiseRef.current = pending;
    return pending;
  }, []);

  const setActiveRole = useCallback(async (roleCode: string) => {
    const user = await changeActiveRole(roleCode);
    const userRole = detectRole(user);
    const assignedCompany = user.company_id || user.roles?.[0]?.company_id || null;
    const canSwitchCompany = userRole === "super_admin" || userRole === "company_tenant";
    const activeCompany = canSwitchCompany ? state.company : assignedCompany;
    if (!canSwitchCompany) {
      if (activeCompany) {
        localStorage.setItem("erp.company", String(activeCompany));
        localStorage.setItem("active_company_id", String(activeCompany));
      } else {
        localStorage.removeItem("erp.company");
        localStorage.removeItem("active_company_id");
      }
    }
    dispatch({
      type: "LOGIN_SUCCESS",
      user,
      company: activeCompany ? String(activeCompany) : null,
      companies: state.companies,
      isAdmin: checkIsAdmin(user),
      userRole,
    });
  }, [state.companies, state.company]);

  /* Check existing session on mount (HttpOnly cookie + cached profile) */
  useEffect(() => {
    const hasSessionFlag = typeof document !== "undefined" && document.cookie.includes("erp_session=1");
    const rawCachedUser = localStorage.getItem("erp.user");
    if (!hasSessionFlag && !rawCachedUser) {
      removeAuthCookie();
      dispatch({ type: "LOGOUT" });
      return;
    }

    setAuthCookie();
    let hydratedFromCache = false;
    try {
      const cachedUser = JSON.parse(rawCachedUser || "null") as UserProfile | null;
      if (cachedUser?.id && cachedUser.email) {
        const cachedRole = detectRole(cachedUser);
        const assignedCompany = cachedUser.company_id || cachedUser.roles?.[0]?.company_id || null;
        const storedCompany = localStorage.getItem("erp.company");
        const cachedCompany = cachedRole === "super_admin" && storedCompany && UUID_REGEX.test(storedCompany)
          ? storedCompany
          : assignedCompany;
        dispatch({
          type: "LOGIN_SUCCESS",
          user: cachedUser,
          company: cachedCompany ? String(cachedCompany) : null,
          companies: assignedCompanyItems(cachedUser),
          isAdmin: checkIsAdmin(cachedUser),
          userRole: cachedRole,
        });
        hydratedFromCache = true;
      }
    } catch {
      localStorage.removeItem("erp.user");
    }

    getMyProfile()
      .then((user) => {
        const isAdmin = checkIsAdmin(user);
        const userRole = detectRole(user);

        // The assigned company is authoritative for ordinary users. Super
        // Admin may restore an explicitly selected company across reloads.
        const assignedCompany = user.company_id || user?.roles?.[0]?.company_id || null;
        const storedCompany = localStorage.getItem("erp.company");
        const activeCompany = userRole === "super_admin" && storedCompany && UUID_REGEX.test(storedCompany)
          ? storedCompany : assignedCompany;

        if (activeCompany) {
          localStorage.setItem("erp.company", String(activeCompany));
          localStorage.setItem("active_company_id", String(activeCompany));
        } else {
          localStorage.removeItem("erp.company");
          localStorage.removeItem("active_company_id");
        }

        dispatch({ type: "LOGIN_SUCCESS", user, company: activeCompany ? String(activeCompany) : null, companies: assignedCompanyItems(user), isAdmin, userRole });
        lastProfileRefreshAtRef.current = Date.now();

        // Only Super Admin can switch across companies. Load that selector after
        // authentication is usable so it cannot hold the initial page hostage.
        if (userRole === "super_admin") {
          void getCompanies().then((compRes) => {
            dispatch({ type: "SET_COMPANIES", companies: (compRes.rows || []).map((c: any) => ({
              id: c.id,
              name: c.legal_name || c.display_name || c.name || "Company",
              code: c.company_code || c.code || "COMP",
            })) });
          }).catch(() => {});
        }
      })
      .catch((error: any) => {
        const status = Number(error?.response?.status || 0);
        // A temporary network/5xx failure must not blank an already hydrated
        // workspace. Backend authorization remains authoritative for every API.
        if (hydratedFromCache && (status === 0 || status >= 500)) return;
        localStorage.removeItem("erp.user");
        localStorage.removeItem("erp.company");
        localStorage.removeItem("active_company_id");
        removeAuthCookie();
        dispatch({ type: "LOGOUT" });
      });
  }, []);

  useEffect(() => {
    if (!state.isAuthenticated) return;
/**
 * handleFocus coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
    const handleFocus = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastProfileRefreshAtRef.current < 60_000) return;
      void refreshProfile();
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [refreshProfile, state.isAuthenticated]);

  const completeAuthenticatedSession = useCallback(async (authenticatedUser?: UserProfile): Promise<UserProfile> => {
    const user = authenticatedUser || await getMyProfile();
    setAuthCookie();
    const isAdmin = checkIsAdmin(user);
    const userRole = detectRole(user);
    const activeCompany = user.company_id || user?.roles?.[0]?.company_id || null;

    if (activeCompany) {
      localStorage.setItem("erp.company", String(activeCompany));
      localStorage.setItem("active_company_id", String(activeCompany));
    }

    dispatch({ type: "LOGIN_SUCCESS", user, company: activeCompany ? String(activeCompany) : null, companies: assignedCompanyItems(user), isAdmin, userRole });
    lastProfileRefreshAtRef.current = Date.now();

    if (userRole === "super_admin") {
      void getCompanies().then((compRes) => {
        dispatch({ type: "SET_COMPANIES", companies: (compRes.rows || []).map((c: any) => ({
          id: c.id,
          name: c.legal_name || c.display_name || c.name || "Company",
          code: c.company_code || c.code || "COMP",
        })) });
      }).catch(() => {});
    }

    return user;
  }, []);

  /* Login */
  const login = useCallback(async (email: string, password: string): Promise<LoginPayload> => {
    dispatch({ type: "LOADING" });
    try {
      // Clear previous user's company cache
      localStorage.removeItem("erp.company");
      localStorage.removeItem("active_company_id");

      const authenticated = await loginUser(email, password);
      if (authenticated.status === "MFA_REQUIRED" || authenticated.status === "MFA_SETUP_REQUIRED") {
        dispatch({ type: "LOGOUT" });
        return authenticated;
      }

      await completeAuthenticatedSession(authenticated.user);
      return authenticated;
    } catch (err: any) {
      const msg = err.response?.data?.detail || err.message || "Gagal masuk sistem";
      dispatch({ type: "ERROR", message: msg });
      throw err;
    }
  }, [completeAuthenticatedSession]);

  /* Logout */
  const logout = useCallback(async () => {
    try {
      await logoutUser();
    } catch {/* ignore */}
    
    localStorage.removeItem("erp.user");
    localStorage.removeItem("erp.company");
    localStorage.removeItem("active_company_id");
    removeAuthCookie();
    dispatch({ type: "LOGOUT" });
    window.location.href = "/login";
  }, []);

  const clearError = useCallback(() => dispatch({ type: "CLEAR_ERROR" }), []);
  const roleLevel = detectDepartmentRoleLevel(state.user);
  const departmentId = state.user?.department_id ?? null;
  const departmentCode = state.user?.department_code ?? null;
  const departmentName = state.user?.department_name ?? null;
  const canApproveDivisionScope = Boolean(state.user?.can_approve_division_scope ?? (roleLevel === "GM" || roleLevel === "SPV"));
  const canOverrideBudget = Boolean(state.user?.can_override_budget ?? roleLevel === "GM");

  return (
    <AuthContext.Provider
      value={{
        ...state,
        roleLevel,
        departmentId,
        departmentCode,
        departmentName,
        canApproveDivisionScope,
        canOverrideBudget,
        login,
        completeAuthenticatedSession,
        logout,
        setCompany,
        refreshProfile,
        setActiveRole,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * useAuth coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
