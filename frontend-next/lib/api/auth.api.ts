/**
 * Purpose: Defines frontend API adapter contracts and their integration boundary for the frontend application.
 * Responsibility: Documents and exposes only the behavior implemented in this file; function comments identify inputs, outputs, dependencies, and side effects.
 * Auth API
 * Ported dari uji_prototype/js/services/auth.service.js
 */

import api, { setMemoryAccessToken } from "./axios";
import type { ModulePermission } from "../access/module-contract";

export interface LoginPayload {
  status?: "MFA_REQUIRED" | "MFA_SETUP_REQUIRED" | string;
  mfa_token?: string;
  setup_token?: string;
  access: string;
  refresh: string;
  user?: UserProfile;
}

export interface MfaEnrollResponse {
  success: boolean;
  secret: string;
  otpauth_uri: string;
}

export interface MfaConfirmResponse {
  success: boolean;
  recovery_codes: string[];
  access?: string;
  refresh?: string;
  user?: UserProfile;
}

export interface MfaVerifyResponse {
  success: boolean;
  remaining_recovery_codes?: number;
  access?: string;
  refresh?: string;
  user?: UserProfile;
}

export interface ReconsentDocument {
  id: string;
  doc_type: string;
  version: string;
  title: string;
  summary_of_changes?: string;
  content_hash?: string;
  effective_at?: string;
}

export interface UserProfile {
  id: string | number;
  email: string;
  username?: string;
  full_name?: string;
  is_superuser?: boolean;
  is_staff?: boolean;
  tenant_id?: string | null;
  company_id?: string | null;
  company?: { id: string | number; name?: string; legal_name?: string; code?: string; company_code?: string } | null;
  department_id?: string | null;
  department_code?: string | null;
  department_name?: string | null;
  role_level?: "GM" | "SPV" | "STAFF" | string;
  can_approve_division_scope?: boolean;
  can_override_budget?: boolean;
  active_role_code?: string | null;
  enabled_modules?: string[];
  delegated_modules?: string[];
  module_access?: ModulePermission[];
  module_access_modes?: Array<{ module_code: string; access_mode: string }>;
  module_assignments?: Array<{
    module_code: string;
    profile_id?: string | null;
    profile_code?: string | null;
    profile_active?: boolean;
    status?: string;
    capability_codes?: string[];
    data_scope?: string;
    tier_level?: number;
    department_id?: string | null;
    allow_read?: boolean;
    allow_write?: boolean;
    allow_approve?: boolean;
    allow_delete?: boolean;
    allow_manage_users?: boolean;
  }>;
  permission_overrides?: Array<{ module_code: string; action_code: string; effect: string }>;
  reconsent_required?: boolean;
  reconsent_documents?: ReconsentDocument[];
  roles?: { role?: string; role_code?: string; role_name?: string; company_id?: string | number | null }[];
}


/* ── Login ────────────────────────────────── */
/**
 * loginUser adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function loginUser(email: string, password: string): Promise<LoginPayload> {
  const cleanEmail = email.trim().toLowerCase();

  try {
    const res = await api.post<any>("/api/v1/auth/token/", {
      email: cleanEmail,
      username: cleanEmail,
      password,
    }, { timeout: 15_000, headers: { "X-Company-ID": "" } });
    const payload = res.data?.data || res.data;
    if (payload?.status === "MFA_REQUIRED" && payload?.mfa_token) {
      return {
        status: "MFA_REQUIRED",
        mfa_token: String(payload.mfa_token),
        access: "",
        refresh: "",
      };
    }
    if (payload?.status === "MFA_SETUP_REQUIRED" && payload?.setup_token) {
      return {
        status: "MFA_SETUP_REQUIRED",
        setup_token: String(payload.setup_token),
        access: "",
        refresh: "",
      };
    }

    const access = payload?.access || "";
    const refresh = payload?.refresh || "";
    const rawUser = payload?.user || payload;
    const baseUser = rawUser?.user ? { ...rawUser.user, roles: rawUser.roles || [] } : rawUser;
    const userObj = baseUser
      ? {
          ...baseUser,
          reconsent_required: Boolean(payload?.reconsent_required ?? baseUser.reconsent_required ?? false),
          reconsent_documents: payload?.reconsent_documents || baseUser.reconsent_documents || [],
        }
      : baseUser;

    if (access || userObj?.id || userObj?.email) {
      if (access) {
        setMemoryAccessToken(access);
      }
      if (userObj) {
        localStorage.setItem("erp.user", JSON.stringify(userObj));
      }
      return { access, refresh, user: userObj };
    }

    throw new Error("Respon otentikasi tidak valid dari server.");
  } catch (err: any) {
    if (err.code === "ECONNABORTED") {
      throw new Error("Login terlalu lambat dan melewati 15 detik. Ini masalah ketersediaan atau latensi server, bukan bukti password salah.");
    }
    if (err.code === "ERR_NETWORK") {
      throw new Error("Server autentikasi tidak dapat dijangkau. Periksa koneksi dan alamat API backend, lalu coba lagi.");
    }
    const errorMsg =
      err.response?.data?.detail ||
      err.response?.data?.message ||
      err.message ||
      "Email atau password tidak valid.";
    throw new Error(errorMsg);
  }
}

export async function enrollMfa(setupToken?: string): Promise<MfaEnrollResponse> {
  const { data } = await api.post<MfaEnrollResponse>(
    "/api/v1/auth/mfa/enroll",
    setupToken ? { setup_token: setupToken } : {},
    { headers: { "X-Company-ID": "" } },
  );
  return data;
}

export async function confirmMfa(setupToken: string, code: string): Promise<MfaConfirmResponse> {
  const { data } = await api.post<MfaConfirmResponse>(
    "/api/v1/auth/mfa/confirm",
    { setup_token: setupToken, code: code.trim() },
    { headers: { "X-Company-ID": "" } },
  );
  if (data?.access) {
    setMemoryAccessToken(data.access);
  }
  if (data?.user) {
    localStorage.setItem("erp.user", JSON.stringify(data.user));
  }
  return data;
}

export async function verifyMfa(mfaToken: string, code: string): Promise<MfaVerifyResponse> {
  const { data } = await api.post<MfaVerifyResponse>(
    "/api/v1/auth/mfa/verify",
    { mfa_token: mfaToken, code: code.trim() },
    { headers: { "X-Company-ID": "" } },
  );
  if (data?.access) {
    setMemoryAccessToken(data.access);
  }
  if (data?.user) {
    localStorage.setItem("erp.user", JSON.stringify(data.user));
  }
  return data;
}

export async function recoverMfa(mfaToken: string, recoveryCode: string): Promise<MfaVerifyResponse> {
  const { data } = await api.post<MfaVerifyResponse>(
    "/api/v1/auth/mfa/recovery",
    { mfa_token: mfaToken, recovery_code: recoveryCode.trim() },
    { headers: { "X-Company-ID": "" } },
  );
  if (data?.access) {
    setMemoryAccessToken(data.access);
  }
  if (data?.user) {
    localStorage.setItem("erp.user", JSON.stringify(data.user));
  }
  return data;
}

/* ── Get current user profile ─────────────── */
/**
 * getMyProfile adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function getMyProfile(): Promise<UserProfile> {
  // Profile is the source of truth for company assignment. Never scope it with
  // a possibly stale company saved by a prior login or role transition.
  const res = await api.get<any>("/api/v1/auth/me/", { headers: { "X-Company-ID": "" } });
  const raw = res.data?.data || res.data;
  const userObj: UserProfile | null = raw?.user
    ? {
        ...raw.user,
        roles: raw.roles || raw.user.roles || [],
        active_role_code: raw.active_role_code || raw.user.active_role_code || null,
        department_id: raw.department_id ?? raw.user.department_id ?? null,
        department_code: raw.department_code ?? raw.user.department_code ?? null,
        department_name: raw.department_name ?? raw.user.department_name ?? null,
        role_level: raw.role_level ?? raw.user.role_level ?? "STAFF",
        can_approve_division_scope: raw.can_approve_division_scope ?? raw.user.can_approve_division_scope ?? false,
        can_override_budget: raw.can_override_budget ?? raw.user.can_override_budget ?? false,
        enabled_modules: raw.enabled_modules || raw.user.enabled_modules || [],
        delegated_modules: raw.delegated_modules || raw.user.delegated_modules || [],
        module_access: raw.module_access || raw.user.module_access || [],
        module_access_modes: raw.module_access_modes || raw.user.module_access_modes || [],
        module_assignments: raw.module_assignments || raw.user.module_assignments || [],
        permission_overrides: raw.permission_overrides || raw.user.permission_overrides || [],
        reconsent_required: Boolean(raw.reconsent_required ?? raw.user.reconsent_required ?? false),
        reconsent_documents: raw.reconsent_documents || raw.user.reconsent_documents || [],
      }
    : raw;

  if (!userObj || (!userObj.full_name && !userObj.email)) {
    throw new Error("Profil user tidak valid dari server.");
  }
  localStorage.setItem("erp.user", JSON.stringify(userObj));
  return userObj;
}

/**
 * changeActiveRole adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/auth/active-role/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function changeActiveRole(roleCode: string): Promise<UserProfile> {
  await api.patch("/api/v1/auth/active-role/", { role_code: roleCode }, { headers: { "X-Company-ID": "" } });
  return getMyProfile();
}


/* ── Logout ───────────────────────────────── */
/**
 * logoutUser adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/auth/logout/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function logoutUser(): Promise<void> {
  await api.post("/api/v1/auth/logout/", {}).catch(() => {});
  setMemoryAccessToken(null);
  localStorage.removeItem("erp.company");
  localStorage.removeItem("active_company_id");
  localStorage.removeItem("erp.user");
}

/* ── Get companies list ───────────────────── */
/**
 * getCompanies adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/core/companies/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function getCompanies() {
  const { data } = await api.get("/api/v1/core/companies/?page_size=100", { headers: { "X-Company-ID": "all" } });
  const normalized = normalizeList<Record<string, unknown>>(data);
  return {
    count: normalized.count,
    rows: normalized.rows.map((company) => ({
      ...company,
      id: String(company.id),
      name: String(company.legal_name || company.name || "Company"),
      code: String(company.company_code || company.code || ""),
    })),
  };
}

/* ── Change password ─────────────────────── */
/**
 * changePassword adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/auth/change-password/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function changePassword(currentPassword: string, newPassword: string) {
  const { data } = await api.post("/api/v1/auth/change-password/", {
    current_password: currentPassword,
    new_password: newPassword,
  });
  return data;
}

/* ── Update Profile (Name & Email) ────────── */
/**
 * updateUserProfile adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/auth/update-profile/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function updateUserProfile(payload: { full_name?: string; email?: string; phone?: string }) {
  const { data } = await api.post("/api/v1/auth/update-profile/", payload);
  if (data?.user) {
    localStorage.setItem("erp.user", JSON.stringify(data.user));
  }
  return data;
}

/* ── Helper: normalize DRF paginated response ── */
export function normalizeList<T>(response: unknown): { rows: T[]; count: number } {
  if (Array.isArray(response)) return { rows: response as T[], count: (response as T[]).length };
  const r = response as Record<string, unknown>;
  if (r && typeof r === "object") {
    if ("results" in r && Array.isArray(r.results)) {
      return { rows: (r.results as T[]) || [], count: (r.count as number) || r.results.length };
    }
    if ("data" in r && Array.isArray(r.data)) {
      return { rows: (r.data as T[]) || [], count: (r.count as number) || r.data.length };
    }
  }
  return { rows: [], count: 0 };
}
