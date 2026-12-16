/**
 * Purpose: Defines frontend API adapter contracts and their integration boundary for the frontend application.
 * Responsibility: Documents and exposes only the behavior implemented in this file; function comments identify inputs, outputs, dependencies, and side effects.
 * Project API — Full 5-Level WBS Hierarchy, Accounting, Gate, and Operational Services
 * Matching uji_prototype/js/services/project.service.js
 */

import api from "./axios";
import { canRequestApi, FrontendAccessContext } from "@/lib/access/module-contract";
import { normalizeList } from "./auth.api";
import { normalizeDateKey } from "@/lib/utils";
import { weeklyProgress } from "../weekly-dashboard";
import { normalizeProjectLifecycleStage, type ProjectLifecycleStage } from "@/lib/projects/lifecycle";
import { getUserFacingApiError } from "./error-message";

export interface Project {
  id: string | number;
  name?: string;
  project_name?: string;
  project_code?: string;
  customer_name?: string;
  customer_party_id?: string | null;
  related_parties?: ProjectParty[];
  sales_order_id?: string | null;
  source_type?: string;
  code?: string;
  lifecycle_status?: ProjectLifecycleStage | string;
  cancellation_reason?: string | null;
  stage_entered_at?: string | null;
  /** Operational execution state. Keep separate from lifecycle_status. */
  status?: string;
  progress_percentage?: number;
  progress?: number;
  budget_amount?: number;
  contract_amount?: number;
  target_margin_percent?: number;
  total_budget?: number;
  budget?: number;
  actual_cost?: number;
  start_date?: string;
  end_date?: string;
  planned_start_date?: string;
  planned_end_date?: string;
  description?: string;
  project_manager_name?: string;
  pm_name?: string;
  cost_center_id?: string | null;
  department_id?: string | null;
  department_code?: string | null;
  department_name?: string | null;
  health_score?: string;
  main_tasks?: MainTask[];
  tasks?: Task[];
  milestones?: Milestone[];
  stages?: Stage[];
  cost_entries?: CostEntry[];
  billing_proposals?: BillingProposal[];
  fundings?: Funding[];
  authority?: ProjectAuthority;
}

export interface ProjectParty {
  id: string;
  party_code?: string;
  party_type: string;
  legal_name?: string;
  display_name?: string;
  relationship_type: "VENDOR_SUPPLIER" | "PARTNER";
}

export interface ProjectPartyOption extends Omit<ProjectParty, "relationship_type"> {}

export async function fetchProjectPartyOptions(): Promise<ProjectPartyOption[]> {
  const { data } = await api.get<ProjectPartyOption[]>("/api/v1/projects/projects/party-options");
  return Array.isArray(data) ? data : [];
}

export async function fetchProjectParties(projectId: string | number): Promise<ProjectParty[]> {
  const { data } = await api.get<ProjectParty[]>(`/api/v1/projects/projects/${projectId}/parties`);
  return Array.isArray(data) ? data : [];
}

export async function updateProjectParties(projectId: string | number, payload: {
  vendor_supplier_party_ids: string[];
  partner_party_ids: string[];
}): Promise<ProjectParty[]> {
  const { data } = await api.put<ProjectParty[]>(`/api/v1/projects/projects/${projectId}/parties`, payload);
  return Array.isArray(data) ? data : [];
}

export interface ProjectResourceDocument {
  id: string;
  project_id: string;
  name: string;
  url: string;
  description?: string;
  category?: string;
  created_at?: string;
  created_by_id?: string | null;
}

export async function fetchProjectResources(projectId: string | number): Promise<ProjectResourceDocument[]> {
  const { data } = await api.get<ProjectResourceDocument[]>(`/api/v1/projects/projects/${projectId}/resources`);
  return Array.isArray(data) ? data : [];
}

export async function createProjectResource(projectId: string | number, payload: Pick<ProjectResourceDocument, "name" | "url" | "description" | "category">) {
  const { data } = await api.post<ProjectResourceDocument>(`/api/v1/projects/projects/${projectId}/resources`, payload);
  return data;
}

export async function uploadProjectResourceFile(
  projectId: string | number,
  payload: { name?: string; description?: string; category?: string; file: File }
): Promise<ProjectResourceDocument> {
  const fileDataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Gagal membaca file yang dipilih."));
    reader.readAsDataURL(payload.file);
  });
  const { data } = await api.post<ProjectResourceDocument>(`/api/v1/projects/projects/${projectId}/resources`, {
    name: payload.name?.trim() || payload.file.name,
    description: payload.description?.trim() || "",
    category: payload.category || "DOCUMENT",
    file_name: payload.file.name,
    mime_type: payload.file.type || "application/octet-stream",
    file_data_base64: fileDataBase64,
  });
  return data;
}

export async function openProjectResource(url: string, fallbackName = "dokumen"): Promise<void> {
  if (/^https?:\/\//i.test(url)) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const response = await api.get(url, { responseType: "blob" });
  const blobUrl = URL.createObjectURL(response.data);
  const opened = window.open(blobUrl, "_blank", "noopener,noreferrer");
  if (!opened) {
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = fallbackName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

export async function deleteProjectResource(projectId: string | number, resourceId: string) {
  await api.delete(`/api/v1/projects/projects/${projectId}/resources/${resourceId}`);
}

export interface ProjectAuthority {
  project_id: string;
  effective_role: string | null;
  is_project_manager: boolean;
  is_acting_project_manager: boolean;
  can_manage_project: boolean;
  can_manage_wbs: boolean;
  can_assign_team: boolean;
  can_manage_weekly_tasks: boolean;
  can_review_weekly_tasks?: boolean;
  can_direct_reassign: boolean;
  can_review_task_transfer: boolean;
  can_override_progress: boolean;
  can_manage_milestones: boolean;
  can_view_financials: boolean;
  can_delegate_supervisor: boolean;
  can_create_project: boolean;
  can_delete_project: boolean;
}

export interface ProjectSupervisor {
  project_id: string;
  user_id: string;
  full_name: string;
  email: string;
  department_id?: string | null;
  department_code?: string | null;
  department_name?: string | null;
  department_unit_type?: string | null;
  role_level?: string | null;
  project_role: 'ACTING_PROJECT_MANAGER';
  status: 'ACTIVE' | 'INACTIVE';
  assigned_at?: string | null;
  assigned_by?: { id: string; full_name: string; email: string } | null;
}

export interface TaskAssignment {
  id: string | number;
  main_task: string | number;
  assignee?: string | number;
  assignee_id?: string | number;
  assignee_name?: string;
  assignee_email?: string;
  user_name?: string;
}

export interface MainTask {
  id: string | number;
  project: string | number;
  name: string;
  title?: string;
  description?: string;
  weight?: number;
  progress?: number;
  status: string;
  priority?: string;
  cost_owner_division_id?: string | null;
  cost_owner_division_name?: string;
  assignments?: TaskAssignment[];
  weekly_tasks?: WeeklyTask[];
  weekly_plans?: WeeklyTask[];
}

export interface WeeklyTask {
  id: string | number;
  created_by_id?: string | number;
  created_at?: string;
  main_task: string | number;
  project?: string | number;
  week_number: number;
  target_description?: string;
  target_output?: string;
  start_date?: string;
  end_date?: string;
  status: string;
  progress?: number;
  assignee_name?: string;
  assignee_id?: string | number;
  daily_tasks?: DailyTask[];
}

export interface DailyTask {
  id: string | number;
  weekly_task?: string | number;
  weekly_plan_id?: string | number;
  planned_date?: string;
  time_slot?: string;
  title?: string;
  activity_input?: string;
  description?: string;
  output_target?: string;
  output_result?: string;
  output_similarity_score?: number;
  output_review_category?: "NOT_EVALUATED" | "SUFFICIENTLY_ALIGNED" | "NEEDS_REVIEW" | "QUESTIONABLE";
  status: DailyTaskStatusValue;
  progress?: number;
  notes?: string;
  owner_name?: string;
  owner_id?: string | number;
  is_blocked?: boolean;
  block_reason?: string;
}

/** Canonical states returned by the Daily Task command endpoint. */
export type DailyTaskStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" | "BLOCKED";
/** Legacy aliases are read-compatible only; write adapters normalize them. */
export type DailyTaskStatusValue = DailyTaskStatus | "PENDING" | "ON_PROGRESS" | "DONE";

/**
 * Mutable fields accepted by the dedicated Daily Task execution command.
 * Progress, hierarchy, and ownership are intentionally absent: those values are
 * owned by checklist completion and the audited assignment/transfer actions.
 */
export type DailyTaskUpdatePayload = Pick<Partial<DailyTask>, "output_target" | "output_result" | "notes" | "is_blocked" | "block_reason"> & {
  status?: DailyTaskStatusValue;
  title?: string;
  time_slot?: string;
  planned_date?: string;
};

const DAILY_TASK_STATUS_ALIASES: Record<string, DailyTaskStatus> = {
  PENDING: "IN_PROGRESS",
  ON_PROGRESS: "IN_PROGRESS",
  IN_PROGRESS: "IN_PROGRESS",
  DONE: "COMPLETED",
  COMPLETED: "COMPLETED",
  NOT_STARTED: "NOT_STARTED",
  BLOCKED: "BLOCKED",
};

/** Returns the backend's typed detail so mutation failures are actionable in the UI. */
export function getApiErrorDetail(error: unknown, fallback: string): string {
  return getUserFacingApiError(error, fallback);
}

export interface Task {
  id: string | number;
  project: string | number;
  title: string;
  status: string;
  priority?: string;
  assigned_to?: string | number;
  assigned_to_id?: string | number;
  parent_task?: string | number | null;
  due_date?: string;
  progress?: number;
  description?: string;
}

export interface Milestone {
  id: string | number;
  project: string | number;
  name: string;
  target_date: string;
  status: string;
  is_passed?: boolean;
}

export interface Stage {
  id: string | number;
  project: string | number;
  stage: number;
  is_passed: boolean;
  notes?: string;
}

export interface CostEntry {
  id: string | number;
  project: string | number;
  category: string;
  amount: number;
  description?: string;
  date?: string;
  is_validated?: boolean;
}

export interface BillingProposal {
  id: string | number;
  project: string | number;
  amount: number;
  status: string;
  description?: string;
  milestone_percentage?: number;
}

export interface Funding {
  id: string | number;
  project: string | number;
  amount: number;
  status: string;
  source?: string;
  purpose?: string;
}

export interface TaskTransfer {
  id: string | number;
  daily_task_id: string | number;
  requested_by_id?: string | number;
  target_user_id?: string | number;
  task_title?: string;
  from_user_name?: string;
  to_user_name?: string;
  reason?: string;
  review_note?: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
}

/* ── Load all PM data in parallel ────────────────── */
/**
 * loadAllProjects adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export interface ProjectDashboardBundle {
  projects: any[]; mainTasks: any[]; assignments: any[]; weeklyTasks: any[];
  dailyTasks: any[]; tasks: any[]; milestones: any[]; stages: any[];
  costEntries: any[]; proposals: any[]; fundings: any[]; users: any[];
}

/** Combine authorized projections without duplicating shared WBS records.
 * Management rows take precedence because they contain the richer read model. */
export function mergeProjectDashboardBundles(
  management: ProjectDashboardBundle | undefined,
  personal: ProjectDashboardBundle,
): ProjectDashboardBundle {
  const merged = {} as ProjectDashboardBundle;
  for (const key of Object.keys(personal) as (keyof ProjectDashboardBundle)[]) {
    if (!Array.isArray(personal[key])) continue;
    const rows = new Map<string, any>();
    for (const row of [...(management?.[key] || []), ...personal[key]]) {
      const id = String(row.id);
      if (!rows.has(id)) rows.set(id, row);
    }
    merged[key] = Array.from(rows.values());
  }
  return merged;
}

/**
 * Read the entire authorized WBS catalog without silently truncating it to
 * the first page. Every request retains backend tenant/company/role filtering.
 * The server may cap the requested page_size, so use its actual first page size.
 */
async function loadAllAccessibleRows<T extends { id: string | number }>(endpoint: string): Promise<T[]> {
  const first = await api.get(endpoint);
  const firstPage = normalizeList<T>(first.data);
  const byId = new Map<string, T>(
    firstPage.rows.map(row => [String(row.id), row]),
  );

  const effectivePageSize = Math.max(1, firstPage.rows.length);
  const totalPages = Math.ceil(firstPage.count / effectivePageSize);
  // Fetch in small batches to limit concurrent queries on shared hosting.
  for (let startPage = 2; startPage <= totalPages; startPage += 4) {
    const pageNumbers = Array.from(
      { length: Math.min(4, totalPages - startPage + 1) },
      (_, index) => startPage + index,
    );
    const pages = await Promise.all(
      pageNumbers.map(page => api.get(`${endpoint}&page=${page}`)),
    );
    for (const response of pages) {
      for (const row of normalizeList<T>(response.data).rows) {
        byId.set(String(row.id), row);
      }
    }
  }

  return Array.from(byId.values());
}

async function loadAllAccessibleProjectRows(): Promise<Project[]> {
  return loadAllAccessibleRows<Project>("/api/v1/projects/projects/?page_size=100");
}

export async function loadAllProjects(enabledModules: string[] = [], bundle?: ProjectDashboardBundle, access?: Omit<FrontendAccessContext, "enabledModules">): Promise<Project[]> {
  const canReadFinance = canRequestApi("/api/v1/finance/project-cost-entries/", { ...access, enabledModules });
/**
 * emptyResponse adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/?page_size=100`, `/api/v1/projects/main-tasks/?page_size=300`, `/api/v1/projects/task-assignments/?page_size=500`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
  const emptyResponse = () => Promise.resolve({ data: [] });
  const [
    projectsRes, mainTasksRes, assignmentsRes, weeklyTasksRes, dailyTasksRes,
    tasksRes, milestonesRes, stagesRes,
    costEntriesRes, proposalsRes, fundingsRes, usersRes
  ] = bundle
    ? [
        { data: bundle.projects }, { data: bundle.mainTasks }, { data: bundle.assignments },
        { data: bundle.weeklyTasks }, { data: bundle.dailyTasks }, { data: bundle.tasks },
        { data: bundle.milestones }, { data: bundle.stages }, { data: bundle.costEntries },
        { data: bundle.proposals }, { data: bundle.fundings }, { data: bundle.users },
      ]
    : await Promise.all([
        loadAllAccessibleProjectRows().then(rows => ({ data: rows })),
        loadAllAccessibleRows<any>("/api/v1/projects/main-tasks/?page_size=300").then(rows => ({ data: rows })),
        loadAllAccessibleRows<any>("/api/v1/projects/task-assignments/?page_size=500").then(rows => ({ data: rows })),
        loadAllAccessibleRows<any>("/api/v1/projects/weekly-tasks/?page_size=500").then(rows => ({ data: rows })),
        loadAllAccessibleRows<any>("/api/v1/projects/daily-tasks/?page_size=1000").then(rows => ({ data: rows })),
        api.get("/api/v1/projects/tasks/?page_size=500"),
        api.get("/api/v1/projects/milestones/?page_size=300"),
        api.get("/api/v1/projects/readiness-checks/?page_size=200"),
        canReadFinance ? api.get("/api/v1/finance/project-cost-entries/?page_size=300") : emptyResponse(),
        canReadFinance ? api.get("/api/v1/finance/billing-proposals/?page_size=200") : emptyResponse(),
        canReadFinance ? api.get("/api/v1/finance/project-fundings/?page_size=100") : emptyResponse(),
        api.get("/api/v1/projects/task-participants/"),
      ]);

  const projects     = normalizeList<Project>(projectsRes.data).rows;
  const rawMainTasks = normalizeList<any>(mainTasksRes.data).rows;
  const rawAssigns   = normalizeList<any>(assignmentsRes.data).rows;
  const rawWeekly    = normalizeList<any>(weeklyTasksRes.data).rows;
  const rawDaily     = normalizeList<any>(dailyTasksRes.data).rows;
  const rawTasks     = normalizeList<any>(tasksRes.data).rows;
  const milestones   = normalizeList<Milestone>(milestonesRes.data).rows;
  const stages       = normalizeList<Stage>(stagesRes.data).rows;
  const costEntries  = normalizeList<CostEntry>(costEntriesRes.data).rows;
  const proposals    = normalizeList<BillingProposal>(proposalsRes.data).rows;
  const fundings     = normalizeList<Funding>(fundingsRes.data).rows;
  const rawUsers     = normalizeList<any>(usersRes.data).rows;

  const userMap: Record<string, string> = {};
  rawUsers.forEach((u: any) => {
    userMap[String(u.id)] = u.full_name || u.name || u.email?.split("@")[0] || u.username || "Member";
  });

  return projects.map((p) => {
    const pid = String(p.id);

    // 0. Build assignments mapped by main_task
    const assignmentsByMain: Record<string, TaskAssignment[]> = {};
    rawAssigns.forEach((a: any) => {
      const mId = String(a.main_task || a.main_task_id || "");
      if (!assignmentsByMain[mId]) assignmentsByMain[mId] = [];
      const assigneeId = a.assignee || a.assignee_id;
      const uName = a.assignee_name || a.user_name || userMap[String(assigneeId)] || "Team Member";
      assignmentsByMain[mId].push({
        id: a.id,
        main_task: mId,
        assignee: assigneeId,
        assignee_id: assigneeId,
        assignee_name: uName,
        user_name: uName,
        assignee_email: a.assignee_email || "",
      });
    });

    // 1. Build daily tasks mapped by weekly_task
    const dailyByWeekly: Record<string, DailyTask[]> = {};
    rawDaily.forEach((d: any) => {
      const wId = String(
        d.weekly_task ||
        d.weekly_task_id ||
        d.weekly_plan ||
        d.weekly_plan_id ||
        ""
      );

      if (!dailyByWeekly[wId]) {
        dailyByWeekly[wId] = [];
      }

      const ownerId =
        d.owner_id ||
        d.owner ||
        d.assigned_to;

      dailyByWeekly[wId].push({
        id:
          d.id,

        weekly_task:
          wId,

        planned_date:
          normalizeDateKey(
            d.planned_date ||
            d.task_date
          ),

        time_slot:
          d.time_slot ||
          d.time ||
          "",

        title:
          d.title ||
          d.activity_input ||
          d.name ||
          "",

        activity_input:
          d.activity_input ||
          d.title ||
          "",

        output_result:
          d.output_result ||
          d.output ||
          "",

        output_target:
          d.output_target ||
          "",

        output_similarity_score:
          Number(d.output_similarity_score || 0),

        output_review_category:
          d.output_review_category ||
          "NOT_EVALUATED",

        status:
          (
            d.status === "DONE" ||
            d.status === "COMPLETED"
          )
            ? "COMPLETED"
            : (
                d.status ||
                "PENDING"
              ),

        progress:
          Number(
            d.progress ||
            (
              d.status === "COMPLETED" ||
              d.status === "DONE"
                ? 100
                : 0
            )
          ),

        notes:
          d.notes ||
          "",

        owner_id:
          ownerId,

        owner_name:
          d.owner_name ||
          d.owner_username ||
          d.assignee_name ||
          userMap[String(ownerId)] ||
          "Member",

        is_blocked:
          d.is_blocked ||
          d.status === "BLOCKED",

        block_reason:
          d.block_reason ||
          "",
      });
    });

    // 2. Build weekly tasks mapped by main_task
    const weeklyByMain: Record<string, WeeklyTask[]> = {};
    rawWeekly.forEach((w: any) => {
      const mId = String(w.main_task_id || w.main_task || "");
      if (!weeklyByMain[mId]) weeklyByMain[mId] = [];
      const wId = String(w.id);
      const wDailies = dailyByWeekly[wId] || [];
      const calcProg = weeklyProgress(w, wDailies);

      weeklyByMain[mId].push({
        id: w.id,
        created_by_id: w.created_by_id,
        created_at: w.created_at,
        main_task: mId,
        project: pid,
        week_number: Number(w.week_number || 1),
        target_description: w.target_description || w.target_output || w.name || "",
        target_output: w.target_output || w.target_description || "",
        start_date: w.start_date || w.planned_start || "",
        end_date: w.end_date || w.planned_end || "",
        status: w.status || "PLANNED",
        progress: calcProg,
        assignee_name: w.assignee_name || w.assignee_username || userMap[String(w.assignee_id || w.assignee || w.assigned_to)] || "",
        assignee_id: w.assignee_id || w.assignee || w.assigned_to,
        daily_tasks: wDailies,
      });
    });

    // 3. Main Tasks
    let pMainTasks: MainTask[] = rawMainTasks
      .filter((m: any) => String(m.project_id || m.project || "") === pid)
      .map((m: any) => {
        const mId = String(m.id);
        const wTasks = weeklyByMain[mId] || [];
        const activeWeeklyTasks = wTasks.filter(w => !['PENDING_APPROVAL', 'REJECTED'].includes(w.status));
        const assigns = assignmentsByMain[mId] || [];
        return {
          id: m.id,
          project: pid,
          name: m.name || m.title || `Work Package #${String(m.id).slice(0, 4)}`,
          title: m.name || m.title || `Work Package #${String(m.id).slice(0, 4)}`,
          description: m.description || "",
          weight: Number(m.weight || 10),
          // Main Task progress exists only as a roll-up of its Weekly Tasks.
          progress: activeWeeklyTasks.length
            ? Math.round((activeWeeklyTasks.reduce((sum, weekly) => sum + Number(weekly.progress || 0), 0) / activeWeeklyTasks.length) * 100) / 100
            : 0,
          status: m.status || "PLANNED",
          priority: m.priority || "MEDIUM",
          cost_owner_division_id: m.cost_owner_division_id || null,
          assignments: assigns,
          weekly_tasks: wTasks,
          weekly_plans: wTasks,
        };
      });

    // Generic tasks remain a separate resource. They must never be promoted to
    // WBS Main Tasks because that fabricates a hierarchy and project progress.
    const pGenericTasks = rawTasks
      .filter((t: any) => String(t.project || t.project_id) === pid)
      .map((t: any) => ({
        id: t.id,
        project: pid,
        title: t.task_name || t.name || t.title || t.description || `Task #${String(t.id).slice(0, 6)}`,
        name: t.task_name || t.name || t.title || t.description || `Task #${String(t.id).slice(0, 6)}`,
        description: t.description || "",
        status: t.status || "PENDING",
        priority: t.priority || "MEDIUM",
        progress: Number(t.progress_percent || t.progress || 0),
        parent_task: t.parent_task || t.parent_task_id,
        assigned_to: t.assigned_to || t.assigned_to_id,
        assigned_to_id: t.assigned_to_id || t.assigned_to,
      }));

    const calcBudget = Number(p.budget_amount || p.total_budget || 0);
    const actualCost = Number(p.actual_cost || 0);
    const totalMainWeight = pMainTasks.reduce((sum, task) => sum + Math.max(0, Number(task.weight || 0)), 0);
    const derivedProjectProgress = totalMainWeight > 0
      ? Math.round((pMainTasks.reduce((sum, task) => sum + Number(task.progress || 0) * Math.max(0, Number(task.weight || 0)), 0) / totalMainWeight) * 100) / 100
      : 0;

    return {
      ...p,
      project_name: p.name || p.project_name || `Proyek ${p.id}`,
      project_code: p.code || p.project_code || `PRJ-${String(p.id).slice(0, 6)}`,
      cost_center_id: p.cost_center_id ?? null,
      department_id: p.department_id || p.cost_center_id || null,
      department_code: p.department_code || null,
      department_name: p.department_name || null,
      // The commercial lifecycle and operational execution state have distinct
      // meanings. Never overwrite status: downstream timesheet/inventory logic
      // still relies on it to decide whether field work is allowed.
      lifecycle_status: normalizeProjectLifecycleStage(p.lifecycle_status),
      // Never trust an orphaned project percentage: without Main Tasks the
      // project has no measurable execution progress and therefore remains 0%.
      progress: derivedProjectProgress,
      progress_percentage: derivedProjectProgress,
      budget: calcBudget,
      actual_cost: actualCost,
      main_tasks: pMainTasks,
      tasks: pGenericTasks,
      milestones: milestones.filter((m: any) => String(m.project || m.project_id) === pid),
      stages: stages.filter((s: any) => String(s.project || s.project_id) === pid),
      cost_entries: costEntries.filter((c) => String(c.project) === pid),
      billing_proposals: proposals.filter((pr) => String(pr.project) === pid),
      fundings: fundings.filter((f) => String(f.project) === pid),
    };
  });
}

/* ── Project CRUD ────────────────────────────────── */
/**
 * getProject adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function getProject(id: string | number): Promise<Project> {
  const { data } = await api.get<Project>(`/api/v1/projects/projects/${id}/`);
  return data;
}

/**
 * createProject adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createProject(payload: {
  name: string;
  code?: string;
  customer_name?: string;
  department_id?: string | null;
  cost_center_id?: string | null;
  budget_amount?: number;
  planned_start_date?: string;
  planned_end_date?: string;
  description?: string;
  vendor_supplier_party_ids?: string[];
  partner_party_ids?: string[];
}) {
  const { data } = await api.post("/api/v1/projects/projects/", {
    ...payload,
    status: "PLANNED",
    lifecycle_status: "INCOMING",
    project_name: payload.name,
    project_code: payload.code,
    customer_name: payload.customer_name || undefined,
    cost_center_id: payload.department_id || payload.cost_center_id || undefined,
    department_id: payload.department_id || payload.cost_center_id || undefined,
  });
  return data;
}

export async function updateProjectDepartment(
  projectId: string | number,
  departmentId: string | null,
) {
  const { data } = await api.put(`/api/v1/projects/projects/${projectId}/department`, {
    department_id: departmentId || null,
    cost_center_id: departmentId || null,
  });
  return data;
}

/**
 * fetchProjectCustomers adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: uses the configured API client/base URL referenced below. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchProjectCustomers(): Promise<string[]> {
  try {
    const { data } = await api.get<any[]>("/api/v1/projects/customers");
    if (Array.isArray(data)) {
      return data.map((d: any) => typeof d === "string" ? d : d.name || d.label || "").filter(Boolean);
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * createProjectCustomer adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/customers`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createProjectCustomer(name: string, taxNumber?: string) {
  const { data } = await api.post("/api/v1/projects/customers", { name, tax_number: taxNumber });
  return data;
}

/**
 * updateProject adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function updateProject(id: string | number, payload: Partial<Project>) {
  const { data } = await api.patch(`/api/v1/projects/projects/${id}/`, payload);
  return data;
}

/**
 * deleteProject adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteProject(id: string | number) {
  await api.delete(`/api/v1/projects/projects/${id}/`);
}

/**
 * recalculateProjectHealth adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${id}/recalculate_health/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function recalculateProjectHealth(id: number | string) {
  const { data } = await api.post(`/api/v1/projects/projects/${id}/recalculate_health/`);
  return data;
}

/**
 * advancePMFlow adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${projectId}/advance_stage/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function advancePMFlow(projectId: number | string, action: string = "advance") {
  const { data } = await api.post(`/api/v1/projects/projects/${projectId}/advance_stage/`, { action });
  return data;
}

/* ── Level 1: Main Task CRUD ─────────────────────── */
/**
 * createMainTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/main-tasks/`, `/api/v1/projects/tasks/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createMainTask(payload: {
  project: string | number;
  title: string;
  description?: string;
  weight: number;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  cost_owner_division_id?: string;
}) {
  const { data } = await api.post("/api/v1/projects/main-tasks/", {
      // project_id is the canonical backend contract. The backend still
      // accepts the legacy `project` alias for older deployed clients, but
      // new writes should not depend on alias normalization.
      project_id: String(payload.project),
      name: payload.title,
      description: payload.description || "",
      weight: payload.weight,
      priority: payload.priority,
      ...(payload.cost_owner_division_id
        ? { cost_owner_division_id: payload.cost_owner_division_id }
        : {}),
      status: "PLANNED",
  });
  return data;
}

/**
 * deleteMainTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/main-tasks/${id}/`, `/api/v1/projects/tasks/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteMainTask(id: string | number) {
  await api.delete(`/api/v1/projects/main-tasks/${id}/`);
}

/* ── Level 2: Weekly Plan CRUD ───────────────────── */
/**
 * createWeeklyTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/weekly-tasks/`, `/api/v1/projects/tasks/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createWeeklyTask(payload: {
  main_task: string | number;
  week_number: number;
  target_description: string;
  start_date: string;
  end_date: string;
  assignee_id: string | number;
}) {
  const { data } = await api.post("/api/v1/projects/weekly-tasks/", {
      main_task: payload.main_task,
      week_number: payload.week_number,
      target_description: payload.target_description,
      start_date: payload.start_date,
      end_date: payload.end_date,
      assignee: payload.assignee_id,
  });
  return data;
}

/**
 * deleteWeeklyTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/weekly-tasks/${id}/`, `/api/v1/projects/tasks/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteWeeklyTask(id: string | number) {
  await api.delete(`/api/v1/projects/weekly-tasks/${id}/`);
}

export async function reviewWeeklyTask(id: string | number, decision: "APPROVE" | "REJECT") {
  const { data } = await api.post(`/api/v1/projects/weekly-tasks/${id}/review`, { decision });
  return data;
}

export async function updateWeeklyTask(id: string | number, payload: {
  target_description: string; week_number: number; start_date: string; end_date: string;
}) {
  const { data } = await api.patch(`/api/v1/projects/weekly-tasks/${id}/`, {
    target_description: payload.target_description.trim(), week_number: payload.week_number,
    start_date: normalizeDateKey(payload.start_date), end_date: normalizeDateKey(payload.end_date),
  });
  return data;
}

export interface WeeklyWorkPeriod {
  id: string;
  month: string;
  week: number;
  start: string;
  end: string;
  filter_start: string;
  filter_end: string;
}

export interface WeeklyPeriodCalendar {
  month: string;
  current: WeeklyWorkPeriod;
  periods: WeeklyWorkPeriod[];
}

/** The backend owns month/week numbering so calendar filters cannot diverge. */
export async function getWeeklyPeriodCalendar(today: string, month?: string): Promise<WeeklyPeriodCalendar> {
  const { data } = await api.get<WeeklyPeriodCalendar>("/api/v1/projects/weekly-tasks/periods", { params: { today, month } });
  return data;
}

export async function loadWeeklyManagementProjects(): Promise<Project[]> {
  const { data } = await api.get<ProjectDashboardBundle>("/api/v1/projects/weekly-tasks/review-workspace");
  return loadAllProjects(["PROJECTS"], data);
}

/* ── Level 3: Daily Task CRUD ────────────────────── */
/**
 * createDailyTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/daily-tasks/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createDailyTask(payload: {
  weekly_task: string | number;
  planned_date: string;
  time_slot?: string;
  title: string;
  activity_input?: string;
  output_target: string;
  output_result?: string;
  notes?: string;
  status?: string;
}) {
  const normStatus = (payload.status === "ON_PROGRESS" || payload.status === "PENDING")
    ? "IN_PROGRESS"
    : (payload.status === "DONE" || payload.status === "COMPLETED")
    ? "COMPLETED"
    : (payload.status || "IN_PROGRESS");

  const cleanPayload = {
    weekly_task: payload.weekly_task,
    planned_date: normalizeDateKey(payload.planned_date),
    time_slot: payload.time_slot || "09.00 - 12.00",
    title: payload.title || payload.activity_input,
    output_target: payload.output_target.trim(),
    output_result: payload.output_result || "",
    notes: payload.notes || "",
    status: normStatus,
    progress: normStatus === "COMPLETED" ? 100 : 0,
  };

  const { data } = await api.post("/api/v1/projects/daily-tasks/", cleanPayload);
  return data;
}

/**
 * updateDailyTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls the owner-only Daily Task progress action. Authentication, company scope, timeout, and idempotency are inherited from the shared Axios client.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function updateDailyTask(id: string | number, payload: DailyTaskUpdatePayload) {
  const requestedStatus = payload.status ? DAILY_TASK_STATUS_ALIASES[payload.status] : undefined;
  if (payload.status && !requestedStatus) {
    throw new Error("Status Daily Task tidak dikenali.");
  }

  // Do not spread a UI object here. This endpoint is a domain command, not a
  // generic CRUD endpoint. Keeping the payload allow-listed prevents old page
  // state (such as manual `progress`, task IDs, or hierarchy fields) from
  // leaking into the backend contract.
  const cleanPayload: Record<string, unknown> = {};
  if (payload.title !== undefined) cleanPayload.title = payload.title;
  if (payload.time_slot !== undefined) cleanPayload.time_slot = payload.time_slot;
  if (payload.planned_date !== undefined) cleanPayload.planned_date = payload.planned_date;
  if (requestedStatus) cleanPayload.status = requestedStatus;
  if (payload.output_target !== undefined) cleanPayload.output_target = payload.output_target;
  if (payload.output_result !== undefined) cleanPayload.output_result = payload.output_result;
  if (payload.notes !== undefined) cleanPayload.notes = payload.notes;
  if (payload.is_blocked !== undefined) cleanPayload.is_blocked = payload.is_blocked;
  if (payload.block_reason !== undefined) cleanPayload.block_reason = payload.block_reason;
  const { data } = await api.patch(`/api/v1/projects/daily-tasks/${id}/update-progress`, cleanPayload);
  return data;
}

/**
 * deleteDailyTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/daily-tasks/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteDailyTask(id: string | number) {
  await api.delete(`/api/v1/projects/daily-tasks/${id}/`);
}

/* ── Level 4: Task Transfer Requests ─────────────── */
/**
 * requestTaskTransfer adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls the audited owner transfer action. Authentication, company scope, timeout, and idempotency are inherited from the shared Axios client.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function requestTaskTransfer(payload: {
  daily_task_id: string | number;
  target_user_id: string | number;
  reason: string;
}) {
  const { data } = await api.post(`/api/v1/projects/daily-tasks/${payload.daily_task_id}/request-transfer`, {
    target_user_id: payload.target_user_id,
    reason: payload.reason,
  });
  return data;
}

/** Reassigns a Daily Task through the PM/OM-only audited action. */
export async function directReassignDailyTask(payload: {
  daily_task_id: string | number;
  target_user_id: string | number;
  reason: string;
}) {
  const { data } = await api.post(`/api/v1/projects/daily-tasks/${payload.daily_task_id}/direct-reassign`, {
    target_user_id: payload.target_user_id,
    reason: payload.reason,
  });
  return data;
}

/**
 * getTransferRequests adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/task-transfers/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function getTransferRequests(): Promise<TaskTransfer[]> {
  const { data } = await api.get("/api/v1/projects/task-transfers/");
  return normalizeList<TaskTransfer>(data).rows;
}

/**
 * approveTransfer adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/task-transfers/${id}/approve/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function approveTransfer(id: string | number) {
  const { data } = await api.post(`/api/v1/projects/task-transfers/${id}/approve/`);
  return data;
}

/**
 * rejectTransfer adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/task-transfers/${id}/reject/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function rejectTransfer(id: string | number) {
  const { data } = await api.post(`/api/v1/projects/task-transfers/${id}/reject/`);
  return data;
}

/* ── Financials: Cost Entries, Fundings, Billing ─── */
/**
 * createProjectCostEntry adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/finance/project-cost-entries/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createProjectCostEntry(payload: {
  project: string | number;
  division_id?: string;
  category: string;
  amount: number;
  description?: string;
}) {
  const { data } = await api.post("/api/v1/finance/project-cost-entries/", payload);
  return data;
}

/**
 * deleteProjectCostEntry adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/finance/project-cost-entries/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteProjectCostEntry(id: string | number) {
  await api.delete(`/api/v1/finance/project-cost-entries/${id}/`);
}

/**
 * createFundingRequest adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/finance/project-fundings/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createFundingRequest(payload: {
  project: string | number;
  amount: number;
  source?: string;
  purpose?: string;
}) {
  const { data } = await api.post("/api/v1/finance/project-fundings/", payload);
  return data;
}

/**
 * deleteFundingRequest adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/finance/project-fundings/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteFundingRequest(id: string | number) {
  await api.delete(`/api/v1/finance/project-fundings/${id}/`);
}

/**
 * createBillingProposal adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/finance/billing-proposals/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createBillingProposal(payload: {
  project: string | number;
  amount: number;
  description?: string;
  milestone_percentage?: number;
}) {
  const { data } = await api.post("/api/v1/finance/billing-proposals/", payload);
  return data;
}

/**
 * deleteBillingProposal adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/finance/billing-proposals/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteBillingProposal(id: string | number) {
  await api.delete(`/api/v1/finance/billing-proposals/${id}/`);
}

/**
 * fetchProjectFinancialPerformance adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${projectId}/financial-performance/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchProjectFinancialPerformance(projectId: string | number) {
  const { data } = await api.get(`/api/v1/projects/projects/${projectId}/financial-performance/`);
  return data;
}

/**
 * updateProjectFinancials adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${projectId}/update_financials/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function updateProjectFinancials(projectId: string | number, payload: {
  contract_amount?: number;
  budget_amount?: number;
  target_margin_percent?: number;
}) {
  const { data } = await api.post(`/api/v1/projects/projects/${projectId}/update_financials/`, payload);
  return data;
}

/**
 * fetchProjectFundingRequests adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${projectId}/funding_requests/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchProjectFundingRequests(projectId: string | number) {
  const { data } = await api.get(`/api/v1/projects/projects/${projectId}/funding_requests/`);
  return data;
}

/**
 * submitProjectFundingRequest adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/projects/${projectId}/funding_requests/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function submitProjectFundingRequest(projectId: string | number, payload: {
  amount: number;
  category: "OPERATIONAL" | "MATERIAL" | "LOGISTICS" | "EQUIPMENT" | "OTHER";
  description: string;
}) {
  const { data } = await api.post(`/api/v1/projects/projects/${projectId}/funding_requests/`, payload);
  return data;
}

/**
 * createMilestone adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/milestones/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createMilestone(payload: {
  project: string | number;
  name: string;
  target_date: string;
}) {
  const { data } = await api.post("/api/v1/projects/milestones/", payload);
  return data;
}

/**
 * assignMemberToMainTask adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/main-tasks/${payload.main_task}/assign-members`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function assignMemberToMainTask(payload: {
  main_task: string | number;
  user_ids: (string | number)[];
}) {
  const { data } = await api.post(`/api/v1/projects/main-tasks/${payload.main_task}/assign-members`, {
    user_ids: payload.user_ids,
  });
  return data;
}

/**
 * removeTaskAssignment adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/projects/task-assignments/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function removeTaskAssignment(id: string | number) {
  await api.delete(`/api/v1/projects/task-assignments/${id}/`);
}

/**
 * fetchCompanyUsers adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls the PM-scoped `/api/v1/projects/assignable-users/` catalog. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function fetchCompanyUsers(projectId: string | number): Promise<any[]> {
    const response = await api.get("/api/v1/projects/assignable-users/", { params: { project_id: projectId } });
    const list = normalizeList<any>(response.data).rows;

    // Keep this list strictly company-scoped. An empty list is an honest
    // state when no member is available for assignment; never fabricate
    // people or IDs that do not exist in the active company.
    const seen = new Set<string>();
    const merged: any[] = [];

    list.forEach((u) => {
      const emailOrId = u.email || String(u.id);
      if (!seen.has(emailOrId)) {
        seen.add(emailOrId);
        merged.push({
          id: u.id,
          email: u.email,
          username: u.username || u.email?.split("@")[0],
          full_name: u.full_name || u.name || u.username || u.email,
          role_name: u.role_name || u.role_in_project || "Staff",
          role_in_project: u.role_name || u.role_in_project || "Staff",
          role_code: u.role_code,
          role_level: u.role_level || null,
          department_id: u.department_id || null,
          department_code: u.department_code || null,
          department_name: u.department_name || null,
          department_unit_type: u.department_unit_type || null,
          department: u.department_name
            ? `${u.department_code ? `[${u.department_code}] ` : ""}${u.department_name}`
            : null,
        });
      }
    });

    return merged;
}

export async function getProjectAuthority(projectId: string | number): Promise<ProjectAuthority> {
  const { data } = await api.get(`/api/v1/projects/projects/${projectId}/authority`);
  return data;
}

export async function getProjectSupervisor(projectId: string | number): Promise<ProjectSupervisor | null> {
  const { data } = await api.get(`/api/v1/projects/projects/${projectId}/supervisor`);
  return data;
}

export async function assignProjectSupervisor(projectId: string | number, userId: string | number, reason?: string): Promise<ProjectSupervisor> {
  const { data } = await api.put(`/api/v1/projects/projects/${projectId}/supervisor`, { user_id: userId, reason });
  return data;
}

export async function revokeProjectSupervisor(projectId: string | number, reason?: string): Promise<void> {
  await api.delete(`/api/v1/projects/projects/${projectId}/supervisor`, { data: { reason } });
}

// =============================================================================
// STAFF TIMESHEET & OVERTIME CONTRACTS
// =============================================================================

export interface StaffTimesheet {
  id: string;
  project_id: string | null;
  task_id: string | null;
  work_date: string | null;
  hours: number;
  overtime_hours: number;
  overtime_reason?: string | null;
  work_started_at?: string | null;
  work_ended_at?: string | null;
  last_activity_at?: string | null;
  attendance_source?: "WEB" | "MOBILE_WEB" | string | null;
  overtime_started_at?: string | null;
  overtime_ended_at?: string | null;
  evidence_url?: string | null;
  approval_status: string;
}

export interface CreateStaffTimesheetPayload {
  project_id: string;
  task_id?: string;
  work_date: string;
  hours: number;
  overtime_hours?: number;
  overtime_reason?: string;
  work_started_at: string;
  work_ended_at: string;
  last_activity_at: string;
  attendance_source: "WEB" | "MOBILE_WEB";
  overtime_started_at?: string;
  overtime_ended_at?: string;
  evidence_url?: string;
}

export interface StaffOvertimeSummary {
  thisWeekHours: number;
  thisMonthHours: number;
  pendingHours: number;
  approvedHours: number;
  lastOvertimeDate: string | null;
}

export interface StaffProjectOverview {
  projects: any[];
  assignedProjectIds?: string[];
  mainTasks: any[];
  assignedMainTaskIds?: string[];
  weeklyTasks: any[];
  dailyTasks: any[];
  milestones: any[];
}

export async function getStaffProjectOverview(): Promise<StaffProjectOverview> {
  const res = await api.get("/api/v1/projects/staff/project-overview");
  return res.data?.data ?? res.data;
}

export async function getStaffTimesheets(params?: {
  page?: number;
  page_size?: number;
}): Promise<{ rows: StaffTimesheet[]; count: number }> {
  const res = await api.get("/api/v1/projects/timesheets", { params });
  return normalizeList<StaffTimesheet>(res.data);
}

export async function createStaffTimesheet(
  payload: CreateStaffTimesheetPayload
): Promise<StaffTimesheet> {
  const res = await api.post("/api/v1/projects/timesheets", payload);
  return res.data?.data ?? res.data;
}

export async function getStaffOvertimeSummary(): Promise<StaffOvertimeSummary> {
  const res = await api.get("/api/v1/projects/timesheets/me/overtime-summary");
  return res.data?.data ?? res.data;
}
