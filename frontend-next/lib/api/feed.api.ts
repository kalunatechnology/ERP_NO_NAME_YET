/**
 * Purpose: Defines frontend API adapter contracts and their integration boundary for the frontend application.
 * Responsibility: Documents and exposes only the behavior implemented in this file; function comments identify inputs, outputs, dependencies, and side effects.
 * Live Feed & Observability API
 * Dynamically aggregates real-time notifications, audit activity stream,
 * recently opened items, and company team member contacts.
 */

import api from "./axios";
import { normalizeList } from "./auth.api";
import { formatMoney } from "../utils";
import { canAccessRoute, canRequestApi, FrontendAccessContext, normalizeRoleCode, ROLE_CODES } from "@/lib/access/module-contract";
import { getProjectLifecycleLabel } from "@/lib/projects/lifecycle";

export interface NotificationItem {
  id: string;
  actor?: { id: string; username: string; full_name: string; email: string; avatar_url?: string };
  category: "DOCUMENT" | "ACCESS_REQUEST" | "STATUS_UPDATE" | "AUTH" | string;
  title: string;
  description: string;
  target_url: string;
  formatted_time: string;
  is_read: boolean;
  created_at?: string;
}

export interface ActivityItem {
  id: string;
  actor?: { id: string; username: string; full_name: string; email: string; avatar_url?: string };
  verb: "REVIEW_ASKED" | "DOC_SENT" | "REPORT_APPROVED" | "REPORT_UPLOADED" | "GENERIC_ACTION" | string;
  target_name: string;
  target_url: string;
  formatted_time: string;
  created_at?: string;
}

export interface ContactItem {
  id: string;
  username: string;
  full_name: string;
  email: string;
  avatar_url?: string;
  is_active: boolean;
  role_code?: string | null;
  role_name?: string | null;
}

export interface UserRecentItemDto {
  id: string;
  item_type: "PROJECT" | "ORDER" | "RESOURCE" | "REPORT" | string;
  object_id: string;
  title: string;
  target_url: string;
  last_accessed_at: string;
}

export interface SidebarFeedResponse {
  notifications: NotificationItem[];
  activities: ActivityItem[];
  contacts: ContactItem[];
}

export interface DynamicFeedItem {
  id: string | number;
  label: string;
  sublabel?: string;
  time: string;
  color: string;
  category: "pm" | "fin" | "crm" | "general";
  href?: string;
  rawDate?: Date;
}

export interface DynamicContact {
  id: string | number;
  name: string;
  role: string;
  email?: string;
  initials: string;
  color: string;
  status: "online" | "away" | "offline";
  avatar_url?: string;
}

export interface TaggedUser {
  id: string;
  name: string;
  avatar_url?: string;
  email?: string;
  role?: string;
}

export interface RequestAssignee {
  id: string;
  name: string;
  email?: string | null;
  username?: string | null;
}

export interface RequestApproval {
  level: string;
  decision: string;
  remarks?: string;
  decided_at?: string | null;
  decided_by?: string | null;
}

export type RequestType =
  | 'MEETING'
  | 'LEAVE'
  | 'OTHER'
  | 'FUND_REQUEST';

export interface RequestCard {
  id: string;

  request_number: string;
  request_type: RequestType;

  title: string;
  description: string;

  amount?: number | null;
  budget_category?: string | null;
  bank_target?: string | null;

  project_id?: string | null;

  /**
   * NEW
   */
  assignee_user_id?: string | null;

  /**
   * NEW
   *
   * Sudah dikembalikan backend agar FE tidak perlu
   * lookup nama user lagi.
   */
  assignee_user?: RequestAssignee | null;

  start_at?: string | null;
  end_at?: string | null;

  tagged_users?: TaggedUser[];

  attachment_url?: string | null;

  status: string;

  created_by_id?: string | null;
  company_id?: string | null;

  created_at: string;

  approvals?: RequestApproval[];
}

export interface CreateRequestPayload {
  request_type: RequestType;

  title: string;

  description?: string;

  amount?: number;

  budget_category?: string;

  bank_target?: string;

  project_id?: string;

  /**
   * NEW
   */
  assignee_user_id?: string;

  start_at?: string;

  end_at?: string;

  tagged_users?: TaggedUser[];

  attachment_url?: string;

  is_draft?: boolean;
}

export interface RequestFeedResponse {
  total: number;

  page: number;

  page_size: number;

  total_pages: number;

  rows: RequestCard[];
}

export interface TeamMember {
  id: string;

  name: string;

  email?: string;

  role?: string;

  avatar_url?: string;
}

export interface AssignRequestPayload {
  assignee_user_id: string;
}

/**
 * timeAgo adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/sidebar-feed/mark-read/`, `/api/v1/core/sidebar-feed/mark-read/`, `/api/v1/recent-items/track/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
function timeAgo(dateString?: string | Date): string {
  if (!dateString) return "Baru saja";
  const now = new Date();
  const date = typeof dateString === "string" ? new Date(dateString) : dateString;
  const diffMs = now.getTime() - date.getTime();
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMinutes < 1) return "Baru saja";
  if (diffMinutes < 60) return `${diffMinutes} menit lalu`;
  if (diffHours < 24) return `${diffHours} jam lalu`;
  if (diffDays === 1) return "Kemarin";
  return `${diffDays} hari lalu`;
}

function routeUnavailable(error: unknown): boolean {
  const status = (error as { response?: { status?: number } })?.response?.status;
  return status === 404 || status === 405;
}

export const feedApi = {
  getSidebarFeed: async (): Promise<SidebarFeedResponse> => {
    try {
      const res = await api.get<SidebarFeedResponse>("/api/v1/sidebar-feed/");
      return res.data;
    } catch (error) {
      if (!routeUnavailable(error)) throw error;
      const res = await api.get<SidebarFeedResponse>("/api/v1/core/sidebar-feed/");
      return res.data;
    }
  },
  markNotificationsRead: async () => {
    try {
      return await api.post("/api/v1/sidebar-feed/mark-read/");
    } catch (error) {
      if (!routeUnavailable(error)) throw error;
      return await api.post("/api/v1/core/sidebar-feed/mark-read/");
    }
  },
  trackRecentItem: async (data: {
    item_type: "PROJECT" | "ORDER" | "RESOURCE" | "REPORT";
    object_id: string;
    title: string;
    target_url: string;
  }) => {
    return api.post("/api/v1/core/recent-items/track/", data);
  },
  getRecentItems: async (): Promise<UserRecentItemDto[]> => {
    const res = await api.get("/api/v1/core/recent-items/");
    return normalizeList<UserRecentItemDto>(res.data).rows;
  },
  fetchNotifications: async (status: 'all' | 'unread' | 'read' = 'all') => {
    try {
      const { data } = await api.get(`/api/v1/core/notifications`, { params: { status } });
      return data;
    } catch (error) {
      if (!routeUnavailable(error)) throw error;
      const { data } = await api.get(`/api/v1/notifications`, { params: { status } });
      return data;
    }
  },
  markNotificationAsRead: async (notificationId: string) => {
    try {
      const { data } = await api.patch(`/api/v1/core/notifications/${notificationId}/read`);
      return data;
    } catch (error) {
      if (!routeUnavailable(error)) throw error;
      const { data } = await api.patch(`/api/v1/notifications/${notificationId}/read`);
      return data;
    }
  },
  markAllNotificationsAsRead: async () => {
    try {
      const { data } = await api.post(`/api/v1/core/notifications/mark-all-read`);
      return data;
    } catch (error) {
      if (!routeUnavailable(error)) throw error;
      const { data } = await api.post(`/api/v1/notifications/mark-all-read`);
      return data;
    }
  },
};

export const fetchNotifications = feedApi.fetchNotifications;
export const markNotificationAsRead = feedApi.markNotificationAsRead;
export const markAllNotificationsAsRead = feedApi.markAllNotificationsAsRead;

const NOTIFICATION_STATE_CHANGED_EVENT = "app:notification-state-changed";

export function publishNotificationStateChange(notificationId?: string, action: "read" | "all_read" | "refresh" = notificationId ? "read" : "all_read"): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(NOTIFICATION_STATE_CHANGED_EVENT, { detail: { notificationId, action } }));
}

export function subscribeToNotificationStateChange(listener: (change: { notificationId?: string; action?: "read" | "all_read" | "refresh" }) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handleChange = (event: Event) => {
    listener((event as CustomEvent<{ notificationId?: string; action?: "read" | "all_read" | "refresh" }>).detail || {});
  };
  window.addEventListener(NOTIFICATION_STATE_CHANGED_EVENT, handleChange);
  return () => window.removeEventListener(NOTIFICATION_STATE_CHANGED_EVENT, handleChange);
}

/**
 * fetchDynamicRightPanelData adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchDynamicRightPanelData(access: FrontendAccessContext = {}): Promise<{
  notifications: DynamicFeedItem[];
  activities: DynamicFeedItem[];
  contacts: DynamicContact[];
}> {
  // First attempt: fetch from backend dedicated feed engine
  try {
    const feed = await feedApi.getSidebarFeed();
    // An empty feed is a valid company-scoped result. Falling back merely because
    // it is empty could reintroduce identities from an unrelated company.
    if (feed) {
/**
 * notifications adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
      const notifications: DynamicFeedItem[] = (feed.notifications || []).map((n) => ({
        id: n.id,
        label: n.title,
        sublabel: n.description || (n.actor?.full_name ? `Dari ${n.actor.full_name}` : undefined),
        time: n.formatted_time || timeAgo(n.created_at),
        color: n.category === "ACCESS_REQUEST" ? "#EF4444" : n.category === "STATUS_UPDATE" ? "#F59E0B" : "#294BB2",
        category: n.category === "ACCESS_REQUEST" ? "pm" : n.category === "STATUS_UPDATE" ? "crm" : "general",
        href: n.target_url || "/dashboard",
      }));

/**
 * activities adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
      const activities: DynamicFeedItem[] = (feed.activities || []).map((a) => {
        const actorName = a.actor?.full_name || a.actor?.username || "Sistem";
        const verbMap: Record<string, string> = {
          REVIEW_ASKED: "meminta review",
          DOC_SENT: "mengirim dokumen",
          REPORT_APPROVED: "menyetujui laporan",
          REPORT_UPLOADED: "mengunggah laporan",
          GENERIC_ACTION: "melakukan tindakan",
        };
        const actionText = verbMap[a.verb] || a.verb;
        return {
          id: a.id,
          label: `${actorName} ${actionText}`,
          sublabel: a.target_name || undefined,
          time: a.formatted_time || timeAgo(a.created_at),
          color: "#294BB2",
          category: "general",
          href: a.target_url || "/dashboard",
        };
      });

      const PASTEL_COLORS = ["#EAF6FF", "#EAF6FF", "#F3E5F5", "#E3F2FD", "#FFF9C4", "#FFECB3"];
/**
 * contacts adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/tasks/?page_size=30`, `/api/v1/projects/projects/?page_size=20`, `/api/v1/finance/project-cost-entries/?page_size=20`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
      const contacts: DynamicContact[] = (feed.contacts || []).map((c, i) => {
        const name = c.full_name || c.username || `User #${c.id}`;
        const initials = name
          .split(" ")
          .map((w) => w[0])
          .join("")
          .slice(0, 2)
          .toUpperCase();
        return {
          id: c.id,
          name,
          role: c.role_name || c.role_code || "Team Member",
          email: c.email,
          initials,
          color: PASTEL_COLORS[i % PASTEL_COLORS.length],
          status: c.is_active ? "online" : "offline",
          avatar_url: c.avatar_url,
        };
      });

      return { notifications, activities, contacts };
    }
  } catch (err) {
    console.warn("Backend sidebar feed fallback to direct modules:", err);
  }

  // Fallback: Aggregate only from modules granted to the current company.
  // A background panel must never probe Finance or CRM merely to build a feed.
  const canReadProjects = canRequestApi("/api/v1/projects/projects/", access);
  const canReadFinance = canRequestApi("/api/v1/finance/project-cost-entries/", access);
  const canReadCrm = canRequestApi("/api/v1/crm/opportunities/", access);
  const emptyResponse = () => Promise.resolve({ data: [], skipped: true });
  let attemptedSources = 0;
  let successfulSources = 0;
  const sourceGet = async (url: string) => {
    attemptedSources += 1;
    try {
      const response = await api.get(url);
      successfulSources += 1;
      return response;
    } catch {
      return { data: [], failed: true };
    }
  };
  const [
    tasksRes, projectsRes, costsRes, proposalsRes, fundingsRes, dealsRes
  ] = await Promise.all([
    canReadProjects ? sourceGet("/api/v1/projects/tasks/?page_size=30") : emptyResponse(),
    canReadProjects ? sourceGet("/api/v1/projects/projects/?page_size=20") : emptyResponse(),
    canReadFinance ? sourceGet("/api/v1/finance/project-cost-entries/?page_size=20") : emptyResponse(),
    canReadFinance ? sourceGet("/api/v1/finance/billing-proposals/?page_size=20") : emptyResponse(),
    canReadFinance ? sourceGet("/api/v1/finance/project-fundings/?page_size=20") : emptyResponse(),
    canReadCrm ? sourceGet("/api/v1/crm/opportunities/?page_size=20") : emptyResponse(),
  ]);
  if (attemptedSources > 0 && successfulSources === 0) {
    throw new Error('Seluruh sumber feed yang diizinkan gagal dimuat.');
  }

  const tasks     = normalizeList<any>(tasksRes.data).rows;
  const projects  = normalizeList<any>(projectsRes.data).rows;
  const costs     = normalizeList<any>(costsRes.data).rows;
  const proposals = normalizeList<any>(proposalsRes.data).rows;
  const fundings  = normalizeList<any>(fundingsRes.data).rows;
  const deals     = normalizeList<any>(dealsRes.data).rows;

/**
 * getTaskLabel adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
  function getTaskLabel(t: any): string {
    return t.title || t.task_name || t.name || t.description || `Task #${t.id || "01"}`;
  }
/**
 * getDealLabel adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
  function getDealLabel(d: any): string {
    return d.opportunity_name || d.name || d.title || d.deal_name || (d.customer_name ? `Deal ${d.customer_name}` : `Deal #${String(d.id || "01").slice(0, 6)}`);
  }
/**
 * getProjectLabel adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
  function getProjectLabel(p: any): string {
    return p.project_name || p.name || p.title || p.code || `Proyek #${p.id || "01"}`;
  }
/**
 * getCostLabel adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
  function getCostLabel(c: any): string {
    return c.description || (c.category ? `Biaya ${c.category}` : `Pengeluaran #${c.id || "01"}`);
  }

  const notifications: DynamicFeedItem[] = [];

  tasks.filter(t => t.status !== "DONE").slice(0, 3).forEach(t => {
    notifications.push({
      id: `task-${t.id}`,
      label: `Task: ${getTaskLabel(t)}`,
      sublabel: `Due: ${t.due_date || "Minggu ini"} · ${t.priority || "MEDIUM"}`,
      time: timeAgo(t.created_at || t.updated_at),
      color: t.priority === "HIGH" || t.priority === "CRITICAL" ? "#EF4444" : "#F59E0B",
      category: "pm",
      href: "/projects",
    });
  });

  fundings.filter(f => f.status === "PENDING").slice(0, 2).forEach(f => {
    notifications.push({
      id: `funding-${f.id}`,
      label: `Funding Proyek ${formatMoney(f.amount)}`,
      sublabel: `Perlu persetujuan Finance Controller`,
      time: timeAgo(f.created_at),
      color: "#F59E0B",
      category: "fin",
      href: "/finance",
    });
  });

  proposals.filter(p => p.status === "PENDING").slice(0, 2).forEach(p => {
    notifications.push({
      id: `billing-${p.id}`,
      label: `Proposal Termin ${formatMoney(p.amount)}`,
      sublabel: `Menunggu approval & faktur`,
      time: timeAgo(p.created_at),
      color: "#294BB2",
      category: "fin",
      href: "/finance",
    });
  });

  deals.filter(d => !["CLOSED_WON", "CLOSED_LOST"].includes(d.stage)).slice(0, 2).forEach(d => {
    notifications.push({
      id: `deal-${d.id}`,
      label: `Deal: ${getDealLabel(d)}`,
      sublabel: `${formatMoney(d.expected_revenue || d.amount)} · ${d.stage || "PROSPECTING"}`,
      time: timeAgo(d.created_at),
      color: "#294BB2",
      category: "crm",
      href: "/crm",
    });
  });

  const activities: DynamicFeedItem[] = [];

  tasks.filter(t => t.status === "DONE").slice(0, 3).forEach(t => {
    activities.push({
      id: `act-task-${t.id}`,
      label: `Menyelesaikan: ${getTaskLabel(t)}`,
      sublabel: `Proyek #${t.project}`,
      time: timeAgo(t.updated_at || t.created_at),
      color: "#294BB2",
      category: "pm",
      href: "/projects",
    });
  });

  costs.slice(0, 2).forEach(c => {
    activities.push({
      id: `act-cost-${c.id}`,
      label: `${getCostLabel(c)}: ${formatMoney(c.amount)}`,
      sublabel: `${c.category || "OPERATIONAL"} · Proyek #${c.project}`,
      time: timeAgo(c.created_at),
      color: "#294BB2",
      category: "fin",
      href: "/finance",
    });
  });

  projects.slice(0, 2).forEach(p => {
    activities.push({
      id: `act-prj-${p.id}`,
      label: `Proyek: ${getProjectLabel(p)}`,
      sublabel: `Lifecycle: ${getProjectLifecycleLabel(p.lifecycle_status)} · ${p.progress || p.progress_percent || 0}%`,
      time: timeAgo(p.created_at),
      color: "#294BB2",
      category: "pm",
      href: "/projects",
    });
  });

  const PASTEL_COLORS = ["#EAF6FF", "#EAF6FF", "#F3E5F5", "#E3F2FD", "#FFF9C4", "#FFECB3"];
  const contacts: DynamicContact[] = [];

  // Contacts are intentionally never reconstructed from a generic user list.
  // Only the dedicated backend feed may return company-scoped identities.

  return {
    notifications: notifications.slice(0, 4),
    activities: activities.slice(0, 4),
    contacts: contacts.slice(0, 6),
  };
}

export interface RealAlertItem {
  id: string | number;
  category: string;
  time: string;
  title: string;
  snippet: string;
  isHighlighted?: boolean;
  categoryColor?: string;
  href?: string;
  handoffId?: string;
}

export interface PendingCrmHandoffItem {
  id: string;
  opportunity_name: string;
  customer_name?: string;
  customer_code?: string;
  brand_name?: string;
  deal_amount?: number;
  requested_by_name?: string;
  created_at?: string;
}

export function canSeeProjectHandoffAlerts(access: FrontendAccessContext = {}): boolean {
  const activeRole = normalizeRoleCode(access.activeRoleCode);
  const isSuper = Boolean(access.isSuperAdmin || activeRole === ROLE_CODES.superAdmin);
  if (isSuper) return true;
  const hasProjectsRoute = canAccessRoute({
    pathname: "/projects",
    enabledModules: access.enabledModules,
    delegatedModules: access.delegatedModules,
    activeRoleCode: access.activeRoleCode,
    isSuperAdmin: access.isSuperAdmin,
  });
  if (!hasProjectsRoute) return false;
  return [
    ROLE_CODES.projectManager,
    ROLE_CODES.operationalManager,
    ROLE_CODES.companyAdmin,
    ROLE_CODES.director,
  ].includes(activeRole as any);
}

export function canAccessNotificationTarget(
  targetUrl: string | undefined,
  category: string | undefined,
  access: FrontendAccessContext = {},
): boolean {
  const cat = String(category ?? "").trim().toUpperCase();
  const url = String(targetUrl ?? "").trim();
  if (cat === "CRM_PROJECT_HANDOFF" || cat === "PERMINTAAN PROYEK CRM" || url.includes("handoff=")) {
    return canSeeProjectHandoffAlerts(access);
  }
  if (!url || !url.startsWith("/")) return true;
  const pathname = url.split("?")[0];
  return canAccessRoute({
    pathname,
    enabledModules: access.enabledModules,
    delegatedModules: access.delegatedModules,
    activeRoleCode: access.activeRoleCode,
    isSuperAdmin: access.isSuperAdmin,
  });
}

export async function fetchPendingCrmHandoffs(access?: FrontendAccessContext): Promise<PendingCrmHandoffItem[]> {
  if (access?.isSuperAdmin) return [];
  if (access && !canSeeProjectHandoffAlerts(access)) return [];
  try {
    const response = await api.get("/api/v1/projects/crm-handoffs");
    const rows = response.data?.results ?? response.data?.data?.results ?? response.data?.data ?? [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function approveCrmProjectHandoff(handoffId: string): Promise<{ project?: any }> {
  const { data } = await api.post(`/api/v1/projects/crm-handoffs/${handoffId}/approve`, {});
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("crm-handoff-updated", { detail: { handoffId, action: "approved", project: data?.project ?? data?.data?.project } }));
  }
  publishNotificationStateChange(undefined, "refresh");
  return data?.data ?? data ?? {};
}

export async function rejectCrmProjectHandoff(handoffId: string, reason: string): Promise<void> {
  await api.post(`/api/v1/projects/crm-handoffs/${handoffId}/reject`, { reason });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("crm-handoff-updated", { detail: { handoffId, action: "rejected" } }));
  }
  publishNotificationStateChange(undefined, "refresh");
}

function appNotificationAlert(n: any): RealAlertItem {
  let category = "Notifikasi Sistem";
  if (n.category === "ACCESS_REQUEST") category = "Otorisasi WBS";
  else if (n.category === "STATUS_UPDATE") category = "Pembaruan Proyek";
  else if (n.category === "DOCUMENT") category = "Dokumen Keuangan";
  else if (n.category === "CRM_PROJECT_HANDOFF") category = "Permintaan Proyek CRM";
  else if (String(n.category).startsWith("WEEKLY_TARGET_")) category = "Target Mingguan";
  else if (n.category) category = n.category;
  return {
    id: n.id,
    category,
    time: n.created_at ? timeAgo(n.created_at) : "Baru saja",
    title: n.title || "Notifikasi Baru",
    snippet: n.description || n.title,
    isHighlighted: !n.is_read,
    categoryColor: n.is_read ? "#9CA3AF" : "#294BB2",
    href: n.target_url || "/projects",
    handoffId: n.reference_type === "CRM_DEAL_HANDOFF" && n.reference_id ? String(n.reference_id) : undefined,
  };
}

export async function fetchAppNotifications(cursor?: string): Promise<{ results: RealAlertItem[]; nextCursor: string | null }> {
  const response = await api.get('/api/v1/core/app-notifications', { params: cursor ? { cursor } : undefined });
  return { results: response.data.results.map((row: any) => appNotificationAlert(row)), nextCursor: response.data.next_cursor };
}

export interface RealInventoryCheckData {
  itemName: string;
  warehouseCode: string;
  stockAvailable: number;
  stockNeeded: number;
  unit: string;
}

/**
 * fetchRealAlertsList adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/core/sidebar-feed`, `/api/v1/projects/projects/?page_size=10`, `/api/v1/finance/project-cost-entries/?page_size=10`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchRealAlertsList(access: FrontendAccessContext = {}): Promise<RealAlertItem[]> {
  try {
    const isSuper = Boolean(access?.isSuperAdmin);
    const canReadProjects = !isSuper && canRequestApi("/api/v1/projects/projects/", access)
      && canAccessRoute({ pathname: "/projects", ...access });
    const canReadFinance = !isSuper && canRequestApi("/api/v1/finance/project-cost-entries/", access)
      && canAccessRoute({ pathname: "/finance", ...access });
    const canReadCrm = !isSuper && canRequestApi("/api/v1/crm/opportunities/", access)
      && canAccessRoute({ pathname: "/crm", ...access });
    const emptyResponse = () => Promise.resolve({ data: [], skipped: true });
    let attemptedSources = 1;
    let successfulSources = 0;
    const sourceGet = async (url: string) => {
      attemptedSources += 1;
      try { const response = await api.get(url); successfulSources += 1; return response; }
      catch { return { data: [], failed: true }; }
    };
    const feedGet = async () => {
      try { const response = await api.get("/api/v1/core/sidebar-feed"); successfulSources += 1; return response; }
      catch { return { data: { notifications: [], activities: [] }, failed: true }; }
    };
    const canSeeHandoffs = !isSuper && canSeeProjectHandoffAlerts(access);
    const [feedRes, projectsRes, costRes, oppsRes, handoffs] = await Promise.all([
      feedGet(),
      canReadProjects ? sourceGet("/api/v1/projects/projects/?page_size=10") : emptyResponse(),
      canReadFinance ? sourceGet("/api/v1/finance/project-cost-entries/?page_size=10") : emptyResponse(),
      canReadCrm ? sourceGet("/api/v1/crm/opportunities/?page_size=10") : emptyResponse(),
      canSeeHandoffs ? fetchPendingCrmHandoffs(access) : Promise.resolve([]),
    ]);
    if (attemptedSources > 0 && successfulSources === 0 && handoffs.length === 0) throw new Error('Seluruh sumber alert gagal dimuat.');

    const notifs = feedRes.data?.notifications || [];
    const projects = normalizeList<any>(projectsRes.data).rows;
    const costs = normalizeList<any>(costRes.data).rows;
    const opps = normalizeList<any>(oppsRes.data).rows;

    const alerts: RealAlertItem[] = [];
    const seenHandoffIds = new Set<string>();

    // 0. Prioritize live pending CRM-to-Project handoffs (Menunggu ACC)
    if (Array.isArray(handoffs) && handoffs.length > 0) {
      handoffs.slice(0, 5).forEach((h) => {
        const hid = String(h.id);
        seenHandoffIds.add(hid);
        alerts.push({
          id: `crm-handoff-${hid}`,
          handoffId: hid,
          category: "Permintaan Proyek CRM",
          time: "Menunggu ACC",
          title: h.opportunity_name || "Permintaan Proyek Baru dari CRM",
          snippet: `${h.customer_name || "Pelanggan"} · ${formatMoney(h.deal_amount || 0)} · Diajukan ${h.requested_by_name || "CRM"}`,
          isHighlighted: true,
          categoryColor: "#0876CD",
          href: `/projects?handoff=${encodeURIComponent(hid)}`,
        });
      });
    }

    // 1. Prioritize real database app notifications (filtered by active role & module route access)
    if (Array.isArray(notifs) && notifs.length > 0) {
      notifs.slice(0, 10).forEach((n: any) => {
        if (!canAccessNotificationTarget(n.target_url, n.category, access)) return;
        const mapped = appNotificationAlert(n);
        if (mapped.handoffId && seenHandoffIds.has(mapped.handoffId)) return;
        if (alerts.length < 5) alerts.push(mapped);
      });
    }

    // 2. Add real active project alerts if needed
    // Exclude ghost/archived/test projects from dashboard alerts
    const EXCLUDED_STATUSES = ["GHOST_ARCHIVED", "GHOST_DRAFT", "GHOST_SUSPENDED", "ARCHIVED", "CANCELLED"];
    const activeProjects = projects.filter((p: any) => !EXCLUDED_STATUSES.includes(p.status));
    if (alerts.length < 5 && activeProjects.length > 0) {
      const projectAlertSlots = Math.min(3, 5 - alerts.length);
      activeProjects.slice(0, projectAlertSlots).forEach((p: any) => {
        const clientText = p.customer_name || p.client_name ? ` (${p.customer_name || p.client_name})` : "";
        alerts.push({
          id: `prj-alert-${p.id}`,
          category: "Status Proyek",
          time: "Aktif",
          title: `${p.project_name || p.name}${clientText}`,
          snippet: `Progres berjalan ${p.progress_percent || 0}% · Lifecycle: ${getProjectLifecycleLabel(p.lifecycle_status)}`,
          isHighlighted: alerts.length === 0,
          categoryColor: "#294BB2",
          href: `/projects`,
        });
      });
    }

    // 3. Add real finance expense alert if needed
    if (alerts.length < 5 && costs.length > 0) {
      const topCost = costs[0];
      alerts.push({
        id: `cost-alert-${topCost.id}`,
        category: "Realisasi Biaya",
        time: "Terbaru",
        title: topCost.description || "Pengeluaran Operasional Proyek",
        snippet: `Alokasi biaya sebesar ${formatMoney(topCost.amount || 0)} tercatat pada modul keuangan.`,
        isHighlighted: false,
        categoryColor: "#294BB2",
        href: "/finance",
      });
    }

    // 4. Add real CRM opportunity alert if needed
    if (alerts.length < 5 && opps.length > 0) {
      const topOpp = opps[0];
      alerts.push({
        id: `opp-alert-${topOpp.id}`,
        category: "Pipeline CRM",
        time: "Tersinkron",
        title: topOpp.opportunity_name || topOpp.name || "Peluang Komersial Baru",
        snippet: `Estimasi nilai deal ${formatMoney(topOpp.expected_amount || topOpp.expected_revenue || 0)} status ${topOpp.status || "PROSPECTING"}.`,
        isHighlighted: false,
        categoryColor: "#9CA3AF",
        href: "/crm",
      });
    }

    if (alerts.length > 0) {
      return alerts.slice(0, 5);
    }
    return [];
  } catch (err) {
    console.error("Error loading real alerts:", err);
    throw err;
  }
}

/**
 * fetchRealInventoryCheckingData adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/inventory/stock-balances/?page_size=5`, `/api/v1/master-data/products/?page_size=5`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchRealInventoryCheckingData(access: FrontendAccessContext = {}): Promise<RealInventoryCheckData | null> {
  if (!canRequestApi("/api/v1/inventory/stock-balances/", access)) return null;
  try {
    const [balancesRes, productsRes] = await Promise.all([
      api.get("/api/v1/inventory/stock-balances/?page_size=5").catch(() => ({ data: [] })),
      api.get("/api/v1/master-data/products/?page_size=5").catch(() => ({ data: [] })),
    ]);

    const balances = normalizeList<any>(balancesRes.data).rows;
    const products = normalizeList<any>(productsRes.data).rows;

    if (balances.length > 0) {
      const topBal = balances[0];

      // Try to match product by id — API returns product as UUID string in `product` field
      const productId = topBal.product_id || topBal.product;
      const prod = products.find(
        (p: any) =>
          p.id === productId ||
          p.id === topBal.product_code ||
          p.product_code === topBal.product_code
      );

      // Resolve only values present in the database; missing identifiers do not
      // justify inventing an operational item in the frontend.
      const itemName =
        prod?.product_name ||
        prod?.name ||
        topBal.product_name ||
        topBal.product_code ||
        products[0]?.product_name ||
        products[0]?.name;

      // Resolve warehouse: prefer warehouse_code → warehouse_location_id (abbreviated) → fallback
      const warehouseRaw =
        topBal.warehouse_code ||
        topBal.warehouse_name ||
        topBal.warehouse ||
        topBal.warehouse_location_id;
      const warehouseCode = warehouseRaw
        ? String(warehouseRaw).length > 12
          ? `WH-${String(warehouseRaw).slice(0, 6).toUpperCase()}`
          : String(warehouseRaw).toUpperCase()
        : "-";

      // Resolve quantities — API uses available_quantity / reserved_quantity / on_hand_quantity
      const stockAvailable = Number(
        topBal.available_quantity ??
        topBal.available_qty ??
        topBal.quantity_on_hand ??
        topBal.on_hand_quantity ??
        0
      );
      const stockNeeded = Number(
        topBal.reserved_quantity ??
        topBal.allocated_qty ??
        topBal.needed_quantity ??
        0
      );

      // Only return DB data if we have meaningful values
      if (itemName && (stockAvailable > 0 || stockNeeded > 0)) {
        return {
          itemName,
          warehouseCode,
          stockAvailable,
          stockNeeded,
          unit: prod?.base_uom || prod?.uom || topBal.uom || "units",
        };
      }
    }

    // If stock balances are empty but we have products — show first product with zeroed stock
    if (products.length > 0) {
      const p = products[0];
      return {
        itemName: p.product_name || p.name || p.product_code,
        warehouseCode: "-",
        stockAvailable: 0,
        stockNeeded: 0,
        unit: p.uom || "units",
      };
    }
  } catch {
    // The caller renders an explicit unavailable state.
  }

  return null;
}

export interface RequestAssignee {
  id: string;
  name: string;
  email?: string | null;
  username?: string | null;
}

export interface RequestApproval {
  level: string;
  decision: string;
  remarks?: string;
  decided_at?: string | null;
  decided_by?: string | null;
}

export interface TaggedUser {
  id: string;
  name: string;
  avatar_url?: string;
  email?: string;
  role?: string;
}

export interface InternalRequest {
  id: string;
  request_number: string;
  request_type:
    | 'MEETING'
    | 'LEAVE'
    | 'OTHER'
    | 'FUND_REQUEST';
  title: string;
  description: string;
  amount?: number | null;
  budget_category?: string | null;
  bank_target?: string | null;
  project_id?: string | null;
  assignee_user_id?: string | null;
  assignee_user?: RequestAssignee | null;
  start_at?: string | null;
  end_at?: string | null;
  tagged_users?: TaggedUser[];
  attachment_url?: string | null;
  status: string;
  created_by_id?: string | null;
  company_id?: string | null;
  created_at: string;
  approvals?: RequestApproval[];
}

export interface CreateRequestPayload {
  request_type:
    | 'MEETING'
    | 'LEAVE'
    | 'OTHER'
    | 'FUND_REQUEST';
  title: string;
  description?: string;
  amount?: number;
  budget_category?: string;
  bank_target?: string;
  project_id?: string;
  assignee_user_id?: string;
  start_at?: string;
  end_at?: string;
  tagged_users?: TaggedUser[];
  attachment_url?: string;
  is_draft?: boolean;
}

export interface AssignRequestResponse {
  id: string;
  assignee_user_id: string;
  assignee_user: {
    id: string;
    name: string;
    email?: string | null;
  };
  previous_assignee_user_id?: string | null;
  reassigned: boolean;
  assigned_by_id?: string;
  assigned_at?: string;
}

export async function getRequests(params?: {
  type?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) {
  const response = await api.get('/api/v1/requests', {
    params: {
      type: params?.type,
      status: params?.status,
      page: params?.page ?? 1,
      page_size: params?.pageSize ?? 20,
    },
  });

  return response.data?.data ?? response.data;
}
export async function assignRequest(
  requestId: string,
  assigneeUserId: string,
): Promise<AssignRequestResponse> {
  const response = await api.patch(
    `/api/v1/requests/${requestId}/assignee`,
    {
      assignee_user_id: assigneeUserId,
    },
  );

  return response.data?.data ?? response.data;
}
