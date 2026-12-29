"use client";
import { showConfirm, showPrompt } from "@/components/ui/GlobalDialogProvider";
/**
 * File: frontend-next/app/(app)/projects/ProjectsClient.tsx
 *
 * Purpose: Defines the Next App Router entry and its user-facing responsibility in the Marka+/Arsalynk frontend.
 * Integration: Called by Next routing or parent components; API and browser-state effects are documented on the responsible functions below.
 * Boundary: This file owns presentation/orchestration only and relies on shared context/API modules for identity and persistence.
 */

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import {
  Plus, RefreshCw, Trash2, CheckCircle2, ArrowRight, ChevronDown,
  TrendingUp, Users, ShieldCheck, Play,
  DollarSign, Layers, Clock, Zap,
  Edit, Search, Check, Wallet, FileText, ExternalLink
} from "lucide-react";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { TablePagination, TableSearchBar } from "@/components/ui/TablePagination";
import {
  Project, MainTask, WeeklyTask, DailyTask, TaskTransfer, ProjectAuthority, ProjectSupervisor,
  loadAllProjects, mergeProjectDashboardBundles, createProject, deleteProject, updateProjectDepartment,
  createMainTask, deleteMainTask,
  createWeeklyTask, deleteWeeklyTask, reviewWeeklyTask,
  createDailyTask, updateDailyTask, deleteDailyTask,
  requestTaskTransfer, directReassignDailyTask, getTransferRequests, approveTransfer, rejectTransfer,
  recalculateProjectHealth,
  createMilestone,
  assignMemberToMainTask, removeTaskAssignment, fetchCompanyUsers,
  fetchProjectFinancialPerformance,
  fetchProjectFundingRequests,
  updateProjectFinancials,
  fetchProjectCustomers, getApiErrorDetail,
  fetchProjectPartyOptions, fetchProjectParties, updateProjectParties,
  type ProjectParty, type ProjectPartyOption,
  getProjectAuthority, getProjectSupervisor, assignProjectSupervisor, revokeProjectSupervisor,
  ProjectResourceDocument, fetchProjectResources, createProjectResource, uploadProjectResourceFile, openProjectResource, deleteProjectResource
} from "@/lib/api/project.api";
import { useAuth } from "@/contexts/AuthContext";
import { cn, formatDate, formatMoney, localDateKey } from "@/lib/utils";
import { creationWeeklyPeriod, resolveTargetCalendarWeek } from "@/lib/weekly-dashboard";
import { Modal } from "@/components/ui/Modal";
import { IDRInput } from "@/components/ui/IDRInput";
import toast from "react-hot-toast";
import api from "@/lib/api/axios";
import { feedApi } from "@/lib/api/feed.api";
import { loadDashboardBootstrap } from "@/lib/api/dashboard.api";
import { ProjectTimelineGantt } from "@/components/ui/ProjectTimelineGantt";
import { ProjectMilestoneCard } from "@/components/ui/ProjectMilestoneCard";
import { getCategoryStyle } from "@/lib/ui/semantic-styles";
import { canPerform } from "@/lib/access/capability-contract";
import { getModuleOverride, normalizeRoleCode, type ModulePermission } from "@/lib/access/module-contract";
import { ProjectWbsTree } from "@/components/projects/ProjectWbsTree";
import { useWeeklyPeriodFilter } from "@/components/tasks/useWeeklyPeriodFilter";
import { CollapsibleGuideline } from "@/components/ui/CollapsibleGuideline";
import { compareTaskOutput, outputReviewLabel } from "@/lib/tasks/output-comparison";
import {
  PROJECT_LIFECYCLE_LABELS,
  PROJECT_LIFECYCLE_STAGES,
  getNextProjectLifecycleStage,
  normalizeProjectLifecycleStage,
  type ProjectLifecycleStage,
} from "@/lib/projects/lifecycle";

/**
 * formatRupiah coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function formatRupiah(val?: number): string {
  if (!val && val !== 0) return "Rp 0";
  if (val >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(1)}M`;
  if (val >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1)}jt`;
  return `Rp ${val.toLocaleString("id-ID")}`;
}

const LIFECYCLE_FLOW_STAGES = PROJECT_LIFECYCLE_STAGES.filter((stage) => stage !== "LOST");
const LIFECYCLE_DESCRIPTIONS: Partial<Record<ProjectLifecycleStage, string>> = {
  INCOMING: "Prospek / proyek masuk",
  DISCOVERY: "Kebutuhan & kelayakan awal",
  PITCHING: "Penawaran dan pitching",
  NEGOTIATION: "Negosiasi komersial",
  VERIFIED: "Deal / kontrak terverifikasi",
  RESERVED: "Sumber daya dialokasikan",
  ACTIVE: "Eksekusi dan QA",
  CLOSED: "Serah terima selesai",
};

function allowedLifecycleTargets(stage: ProjectLifecycleStage): ProjectLifecycleStage[] {
  if (stage === "CLOSED" || stage === "LOST") return [];
  const next = getNextProjectLifecycleStage(stage);
  return [...(next ? [next] : []), "LOST"];
}

function canAdvanceLifecycleForRole(stage: ProjectLifecycleStage, roleValue?: string | null): boolean {
  const rawRole = String(roleValue ?? "").trim().toUpperCase().replace(/^ROLE-/, "").replace(/[-_]/g, "");
  const role = rawRole === "EXECUTIVE" ? "DIRECTOR" : rawRole;
  const adminOrDirector = ["SUPERADMIN", "COMPANYADMIN", "DIRECTOR"].includes(role);
  const salesRoles = ["SALES", "CRMLEAD", "PROJECTMANAGER", "PM"];
  const deliveryRoles = ["OPERATIONALMANAGER", "PROJECTMANAGER", "PM", "DIRECTOR"];
  if (["INCOMING", "DISCOVERY", "PITCHING", "NEGOTIATION"].includes(stage)) {
    return adminOrDirector || salesRoles.includes(role);
  }
  if (["VERIFIED", "RESERVED", "ACTIVE"].includes(stage)) {
    return adminOrDirector || deliveryRoles.includes(role);
  }
  return false;
}

function projectClientName(project: Project): string {
  const row = project as any;
  return String(row.customer_name || row.client_name || row.customer?.name || row.client?.name || "").trim();
}

function projectHasActivityInPeriod(project: Project, period: { start: string; end: string; month: string; week: number }): boolean {
  const inRange = (value?: string | null) => {
    const date = String(value || "").slice(0, 10);
    return Boolean(date && date >= period.start && date <= period.end);
  };
  return (project.main_tasks || []).some((main: any) =>
    (main.weekly_tasks || main.weekly_plans || []).some((weekly: any) => {
      const calendar = resolveTargetCalendarWeek({ start_date: weekly.start_date, weeklyTask: weekly });
      const from = String(weekly.start_date || "").slice(0, 10);
      const to = String(weekly.end_date || weekly.start_date || "").slice(0, 10);
      const sameWeeklyPeriod = calendar.calendarMonth === period.month && calendar.calendarWeek === period.week;
      const overlapsExecutionDates = Boolean(from && to && from <= period.end && to >= period.start);
      const hasDailyActivity = (weekly.daily_tasks || []).some((daily: any) =>
        inRange(daily.planned_date || daily.activity_date || daily.date),
      );
      return sameWeeklyPeriod || overlapsExecutionDates || hasDailyActivity;
    }),
  ) || (project.tasks || []).some((task: any) =>
    inRange(task.planned_date || task.activity_date || task.due_date || task.date),
  );
}

/**
 * Renders a stable semantic color for a business category.
 * Known categories have explicit colors; unknown labels use a deterministic
 * palette selection so the same category never changes color between renders.
 */
function CategoryLabel({ label }: { label?: string | null }) {
  if (!label) return null;
  const style = getCategoryStyle(label);
  return <span className={cn("inline-flex items-center rounded-full border px-2.5 py-1 text-3xs font-bold uppercase tracking-wide", style)}>{label.replace(/_/g, " ")}</span>;
}

type DisplayProjectResource = ProjectResourceDocument & {
  automatic?: boolean;
  sourceLabel?: string;
};

const PROJECT_RESOURCE_URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"')\]}]+/gi;

function normalizeProjectResourceUrl(value: string): string | null {
  const cleaned = value.trim().replace(/[.,;:!?]+$/, "");
  const candidate = cleaned.toLowerCase().startsWith("www.") ? `https://${cleaned}` : cleaned;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function projectResourceUrlKey(value: string): string {
  try {
    const parsed = new URL(value);
    const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
    return `${parsed.origin.toLowerCase()}${path}${parsed.search}${parsed.hash}`;
  } catch {
    return value.trim();
  }
}

function collectTaskProjectLinks(project: Project | null, savedResources: ProjectResourceDocument[]): DisplayProjectResource[] {
  if (!project) return [];
  const existingUrls = new Set(savedResources.map((resource) => projectResourceUrlKey(resource.url)));
  const discovered = new Map<string, DisplayProjectResource>();
  const collectFrom = (value: unknown, sourceLabel: string) => {
    if (typeof value !== "string" || !value.trim()) return;
    const matches = value.match(PROJECT_RESOURCE_URL_PATTERN) || [];
    matches.forEach((match) => {
      const url = normalizeProjectResourceUrl(match);
      if (!url) return;
      const key = projectResourceUrlKey(url);
      if (existingUrls.has(key) || discovered.has(key)) return;
      discovered.set(key, {
        id: `auto:${encodeURIComponent(key)}`,
        project_id: String(project.id),
        name: `Tautan dari ${sourceLabel}`,
        url,
        description: `Ditemukan otomatis di ${sourceLabel}.`,
        category: "OTHER",
        automatic: true,
        sourceLabel,
      });
    });
  };

  const mainTasks = project.main_tasks || [];
  mainTasks.forEach((main) => {
    const mainName = main.name || main.title || "Main Task";
    collectFrom(main.name, `Main Task · ${mainName}`);
    collectFrom(main.title, `Main Task · ${mainName}`);
    collectFrom(main.description, `Main Task · ${mainName}`);
    (main.weekly_tasks || main.weekly_plans || []).forEach((weekly) => {
      const weeklyLabel = `Weekly ${weekly.week_number} · ${mainName}`;
      collectFrom(weekly.target_description, weeklyLabel);
      collectFrom(weekly.target_output, weeklyLabel);
      (weekly.daily_tasks || []).forEach((daily) => {
        const dailyName = daily.title || daily.activity_input || "Daily Task";
        const dailyLabel = `Daily Task · ${dailyName}`;
        collectFrom(daily.title, dailyLabel);
        collectFrom(daily.activity_input, dailyLabel);
        collectFrom(daily.description, dailyLabel);
        collectFrom(daily.output_target, dailyLabel);
        collectFrom(daily.output_result, dailyLabel);
        collectFrom(daily.notes, dailyLabel);
      });
    });
  });

  return Array.from(discovered.values());
}

/**
 * ProjectsClient coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
export default function ProjectsClient() {
  const { user, userRole, company } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requestedProjectId = searchParams.get("project");
  const requestedProjectTab = searchParams.get("tab");
  const requestedWeeklyId = searchParams.get("weekly");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | number | null>(requestedProjectId);
  const [activeTab, setActiveTab] = useState(requestedProjectTab || "TREE");
  const [weeklyReviewRequest, setWeeklyReviewRequest] = useState(0);
  useEffect(() => {
    if (!weeklyReviewRequest) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById("project-weekly-approval");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [weeklyReviewRequest]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectClientFilter, setProjectClientFilter] = useState("ALL");
  const [projectWeekFilter, setProjectWeekFilter] = useState("ALL");
  const projectWeeklyCalendar = useWeeklyPeriodFilter(localDateKey());
  const selectedProjectPeriod = projectWeekFilter === "ALL" ? null : projectWeeklyCalendar.period;
  const [projectPipelineView, setProjectPipelineView] = useState<"ALL" | "PRE_PITCHING" | "PITCHING" | "RUNNING">("ALL");
  const projectClients = useMemo(() => Array.from(new Set(projects.map(projectClientName).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, "id-ID")), [projects]);
  const baseSearchedProjects = useMemo(() => {
    const query = projectSearch.trim().toLocaleLowerCase("id-ID");
    return projects.filter((project) => {
      const client = projectClientName(project);
      if (projectClientFilter !== "ALL" && client !== projectClientFilter) return false;
      return !query || [project.name, project.project_name, project.code, project.project_code, project.project_manager_name, project.pm_name, client]
        .some((value) => String(value || "").toLocaleLowerCase("id-ID").includes(query));
    });
  }, [projects, projectSearch, projectClientFilter]);
  const searchedProjects = useMemo(() => {
    if (projectWeekFilter === "ALL") return baseSearchedProjects;
    if (!selectedProjectPeriod) return [];
    return baseSearchedProjects.filter((project) => projectHasActivityInPeriod(project, selectedProjectPeriod));
  }, [baseSearchedProjects, projectWeekFilter, selectedProjectPeriod]);
  const projectWeekCounts = useMemo(() => Object.fromEntries(
    projectWeeklyCalendar.periods.map((period) => [period.week, baseSearchedProjects.filter((project) => projectHasActivityInPeriod(project, period)).length]),
  ), [baseSearchedProjects, projectWeeklyCalendar.periods]);
  const pipelineCounts = useMemo(() => ({
    all: searchedProjects.length,
    running: searchedProjects.filter((project) => normalizeProjectLifecycleStage(project.lifecycle_status) === "ACTIVE").length,
    prePitching: searchedProjects.filter((project) => {
      const stage = normalizeProjectLifecycleStage(project.lifecycle_status);
      return stage === "INCOMING" || stage === "DISCOVERY";
    }).length,
    pitching: searchedProjects.filter((project) => normalizeProjectLifecycleStage(project.lifecycle_status) === "PITCHING").length,
  }), [searchedProjects]);
  const filteredProjects = useMemo(() => searchedProjects.filter((project) => {
    const stage = normalizeProjectLifecycleStage(project.lifecycle_status);
    if (projectPipelineView === "PRE_PITCHING") return stage === "INCOMING" || stage === "DISCOVERY";
    if (projectPipelineView === "PITCHING") return stage === "PITCHING";
    if (projectPipelineView === "RUNNING") return stage === "ACTIVE";
    return true;
  }), [projectPipelineView, searchedProjects]);
  const [assignmentSaving, setAssignmentSaving] = useState(false);
  const [supervisorSaving, setSupervisorSaving] = useState(false);
  const [weeklySaving, setWeeklySaving] = useState(false);
  const [dailySaving, setDailySaving] = useState(false);

  /* Modals */
  const [isCreateProjOpen, setIsCreateProjOpen] = useState(false);
  const [isCreateMainTaskOpen, setIsCreateMainTaskOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isCreateWeeklyOpen, setIsCreateWeeklyOpen] = useState(false);
  const [isCreateDailyOpen, setIsCreateDailyOpen] = useState(false);
  const [isEditDailyOpen, setIsEditDailyOpen] = useState(false);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isMilestoneModalOpen, setIsMilestoneModalOpen] = useState(false);
  const [isHealthModalOpen, setIsHealthModalOpen] = useState(false);
  const [isLifecycleModalOpen, setIsLifecycleModalOpen] = useState(false);
  const [isEditFinancialsOpen, setIsEditFinancialsOpen] = useState(false);
  const [isFundingRequestOpen, setIsFundingRequestOpen] = useState(false);
  const [isProjectPartiesOpen, setIsProjectPartiesOpen] = useState(false);
  const [projectPartyOptions, setProjectPartyOptions] = useState<ProjectPartyOption[]>([]);
  const [projectParties, setProjectParties] = useState<ProjectParty[]>([]);
  const [projectPartiesLoading, setProjectPartiesLoading] = useState(false);
  const [projectPartiesSaving, setProjectPartiesSaving] = useState(false);
  const [projectPartySelection, setProjectPartySelection] = useState({ vendorSupplierIds: [] as string[], partnerIds: [] as string[] });

  /* Real-time Project Financial Performance & Budgeting */
  const [financialPerformance, setFinancialPerformance] = useState<any>(null);
  const [fundingRequestsList, setFundingRequestsList] = useState<any[]>([]);
  const [financialTargetForm, setFinancialTargetForm] = useState({
    contract_amount: "",
    budget_amount: "",
    target_margin_percent: "",
  });
  const [fundingRequestForm, setFundingRequestForm] = useState({
    amount: "",
    category: "",
    description: ""
  });
  const [fundingRequestErrors, setFundingRequestErrors] = useState<Record<string, string>>({});
  const [fundingSaving, setFundingSaving] = useState(false);

  /* Team Users list for Assignment */
  const [companyUsers, setCompanyUsers] = useState<any[]>([]);
  const [projectAuthority, setProjectAuthority] = useState<ProjectAuthority | null>(null);
  const [authorityResolvedProjectId, setAuthorityResolvedProjectId] = useState("");
  const [projectSupervisor, setProjectSupervisor] = useState<ProjectSupervisor | null>(null);
  const [supervisorCandidateId, setSupervisorCandidateId] = useState("");
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<(string | number)[]>([]);

  /* Active Targets for Sub-Level Creation */
  const [activeMainTask, setActiveMainTask] = useState<MainTask | null>(null);
  const [activeWeeklyTask, setActiveWeeklyTask] = useState<WeeklyTask | null>(null);
  const [activeDailyTask, setActiveDailyTask] = useState<DailyTask | null>(null);

  /* Health & Lifecycle States */
  const [healthData, setHealthData] = useState<any>(null);
  const [lifecycleTargetStage, setLifecycleTargetStage] = useState<ProjectLifecycleStage | "">("");
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [lifecyclePoNumber, setLifecyclePoNumber] = useState("");

  /* Form states */
  const [newProjForm, setNewProjForm] = useState({
    name: "", code: "", customer_name: "", department_id: "", vendorSupplierIds: [] as string[], partnerIds: [] as string[], budget_amount: "", description: "",
    planned_start_date: localDateKey(),
    planned_end_date: localDateKey(new Date(Date.now() + 30 * 86400000))
  });
  const [departmentOptions, setDepartmentOptions] = useState<Array<{ id: string; code: string; name: string; unit_type?: string }>>([]);
  const [projectDeptSaving, setProjectDeptSaving] = useState(false);
  const [mainTaskForm, setMainTaskForm] = useState({ title: "", cost_owner_division_id: "", description: "", weight: "", priority: "MEDIUM" as "LOW" | "MEDIUM" | "HIGH" | "URGENT" });
  const [mainTaskErrors, setMainTaskErrors] = useState<Record<string, string>>({});
  const [weeklyForm, setWeeklyForm] = useState({ week_number: "1", target_description: "", start_date: "", end_date: "", assignee_id: "" });
  const [weeklyErrors, setWeeklyErrors] = useState<Record<string, string>>({});
  
  const [dailyForm, setDailyForm] = useState({
    title: "",
    time_slot: "09.00 - 12.00",
    planned_date: localDateKey(),
    output_target: "",
    output_result: "",
    notes: "",
    status: "IN_PROGRESS"
  });

  const [editDailyForm, setEditDailyForm] = useState({
    title: "",
    planned_date: "",
    time_slot: "",
    status: "COMPLETED" as "NOT_STARTED" | "IN_PROGRESS" | "PENDING" | "ON_PROGRESS" | "COMPLETED" | "DONE" | "BLOCKED",
    progress: 100,
    output_target: "",
    output_result: "",
    notes: "",
    is_blocked: false,
    block_reason: ""
  });
  const editOutputComparison = useMemo(
    () => compareTaskOutput(editDailyForm.output_target, editDailyForm.output_result),
    [editDailyForm.output_target, editDailyForm.output_result],
  );
  const [transferReason, setTransferReason] = useState("");
  const [transferTargetUserId, setTransferTargetUserId] = useState("");
  const [checklistItems, setChecklistItems] = useState<any[]>([]);
  const [newChecklistTitle, setNewChecklistTitle] = useState("");
  const [newChecklistDate, setNewChecklistDate] = useState("");

  const [divisionOptions, setDivisionOptions] = useState<any[]>([]);
  const [milestoneForm, setMilestoneForm] = useState({ name: "", target_date: "" });

  /* Personal Workspace Filters & Timer */
  const [personalFilter, setPersonalFilter] = useState("ALL");
  const [personalSearch, setPersonalSearch] = useState("");
  const [personalPage, setPersonalPage] = useState(1);
  const [personalPageSize, setPersonalPageSize] = useState(10);
  const [timerDailyId, setTimerDailyId] = useState<string | number | null>(null);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [transfers, setTransfers] = useState<TaskTransfer[]>([]);
  const [projectResources, setProjectResources] = useState<ProjectResourceDocument[]>([]);
  const [resourceLoading, setResourceLoading] = useState(false);
  const [resourceSaving, setResourceSaving] = useState(false);
  const [resourceInputMode, setResourceInputMode] = useState<"FILE" | "URL">("FILE");
  const [resourceUploadFile, setResourceUploadFile] = useState<File | null>(null);
  const [resourceForm, setResourceForm] = useState({ name: "", url: "", description: "", category: "DOCUMENT" });
  const [resourceSearch, setResourceSearch] = useState("");
  const [resourceCategoryFilter, setResourceCategoryFilter] = useState<string>("ALL");
  const [resourcePage, setResourcePage] = useState(1);
  const [resourcePageSize, setResourcePageSize] = useState(10);

  const selectedProject = projects.find(p => String(p.id) === String(selectedId)) || null;
  const automaticTaskResources = useMemo(
    () => collectTaskProjectLinks(selectedProject, projectResources),
    [selectedProject, projectResources],
  );
  const totalProjectResourceCount = projectResources.length + automaticTaskResources.length;
  const displayedProjectResources = useMemo<DisplayProjectResource[]>(
    () => [...automaticTaskResources, ...projectResources],
    [automaticTaskResources, projectResources],
  );
  const resourceCategoryCounts = useMemo(() => {
    const counts: Record<string, number> = {
      ALL: displayedProjectResources.length,
      DOCUMENT: 0,
      CONTRACT: 0,
      DESIGN: 0,
      REPORT: 0,
      OTHER: 0,
      AUTO_TASK: 0,
    };
    displayedProjectResources.forEach((resource) => {
      if (resource.automatic) {
        counts.AUTO_TASK += 1;
      } else {
        const cat = String(resource.category || "DOCUMENT").toUpperCase();
        if (cat in counts) counts[cat] += 1;
        else counts.OTHER += 1;
      }
    });
    return counts;
  }, [displayedProjectResources]);
  const filteredProjectResources = useMemo(() => {
    const query = resourceSearch.trim().toLocaleLowerCase("id-ID");
    return displayedProjectResources.filter((resource) => {
      if (resourceCategoryFilter === "AUTO_TASK") {
        if (!resource.automatic) return false;
      } else if (resourceCategoryFilter !== "ALL") {
        if (resource.automatic) return false;
        const cat = String(resource.category || "DOCUMENT").toUpperCase();
        if (cat !== resourceCategoryFilter) return false;
      }
      if (!query) return true;
      return [
        resource.name,
        resource.description,
        resource.url,
        resource.category,
        resource.sourceLabel,
        resource.automatic ? "otomatis dari task" : "",
      ]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase("id-ID").includes(query));
    });
  }, [displayedProjectResources, resourceCategoryFilter, resourceSearch]);
  const resourceTotalPages = Math.max(1, Math.ceil(filteredProjectResources.length / resourcePageSize));
  const safeResourcePage = Math.min(Math.max(1, resourcePage), resourceTotalPages);
  const paginatedProjectResources = useMemo(() => {
    const start = (safeResourcePage - 1) * resourcePageSize;
    return filteredProjectResources.slice(start, start + resourcePageSize);
  }, [filteredProjectResources, safeResourcePage, resourcePageSize]);
  const isSourceSynchronizedProject = Boolean(selectedProject && (
    ["CRM", "SALES_ORDER"].includes(String(selectedProject.source_type ?? "").toUpperCase())
    || selectedProject.sales_order_id
  ));
  const pendingWeeklyCount = useMemo(() => (selectedProject?.main_tasks || []).reduce((count, main) => count
    + (main.weekly_tasks || main.weekly_plans || []).filter((weekly) => weekly.status === "PENDING_APPROVAL").length, 0), [selectedProject?.main_tasks]);
  const completedChecklistCount = checklistItems.filter((item) => ['DONE', 'COMPLETED', 'CHECKED', 'APPROVED'].includes(String(item.status).toUpperCase())).length;
  const checklistProgress = checklistItems.length > 0 ? Math.round((completedChecklistCount / checklistItems.length) * 100) : 0;
  const [crmHandoffs, setCrmHandoffs] = useState<any[]>([]);
  const [handoffActionId, setHandoffActionId] = useState<string | null>(null);
  const highlightedHandoffId = searchParams.get("handoff") || "";

  useEffect(() => {
    if (!isEditDailyOpen || !activeDailyTask) return;
    api.get(`/api/v1/projects/control-items/?daily_task_id=${activeDailyTask.id}&page_size=100`)
      .then((response) => setChecklistItems(response.data?.results ?? response.data?.data ?? []))
      .catch(() => setChecklistItems([]));
  }, [activeDailyTask, isEditDailyOpen]);

  const addChecklistItem = async () => {
    if (!activeDailyTask || !selectedProject || !newChecklistTitle.trim()) return;
    await api.post('/api/v1/projects/control-items/', {
      project_id: selectedProject.id,
      daily_task_id: activeDailyTask.id,
      item_type: 'TASK_CHECKLIST',
      title: newChecklistTitle.trim(),
      status: 'PENDING',
      target_date: newChecklistDate || undefined,
    });
    setNewChecklistTitle('');
    setNewChecklistDate('');
    const response = await api.get(`/api/v1/projects/control-items/?daily_task_id=${activeDailyTask.id}&page_size=100`);
    setChecklistItems(response.data?.results ?? response.data?.data ?? []);
    await fetchProjects(true);
  };

  const toggleChecklistItem = async (item: any) => {
    const nextStatus = ['DONE', 'COMPLETED', 'CHECKED', 'APPROVED'].includes(String(item.status).toUpperCase()) ? 'PENDING' : 'COMPLETED';
    await api.patch(`/api/v1/projects/control-items/${item.id}/`, { status: nextStatus });
    setChecklistItems((items) => items.map((current) => current.id === item.id ? { ...current, status: nextStatus } : current));
    await fetchProjects(true);
  };

  /* Track a project once when the active project actually changes. */
  const lastTrackedProjectIdRef = useRef<string | null>(null);
  const selectedProjectId = selectedProject?.id != null ? String(selectedProject.id) : "";
  const selectedAuthority = projectAuthority?.project_id === selectedProjectId ? projectAuthority : null;
  const authorityPending = Boolean(selectedProjectId && authorityResolvedProjectId !== selectedProjectId);
  const selectedProjectTitle = selectedProject
    ? selectedProject.project_name || (selectedProject as any).name || `Proyek #${selectedProject.id}`
    : "";

  useEffect(() => {
    let active = true;
    setResourcePage(1);
    setResourceSearch("");
    setResourceCategoryFilter("ALL");
    if (!selectedProjectId) {
      setProjectResources([]);
      setResourceLoading(false);
      return () => { active = false; };
    }
    setResourceLoading(true);
    fetchProjectResources(selectedProjectId)
      .then((items) => { if (active) setProjectResources(items); })
      .catch((error) => {
        if (active) toast.error(getApiErrorDetail(error, "Gagal memuat resource proyek."));
      })
      .finally(() => { if (active) setResourceLoading(false); });
    return () => { active = false; };
  }, [selectedProjectId]);

  useEffect(() => {
    let active = true;
    if (!selectedProjectId) {
      setProjectParties([]);
      return () => { active = false; };
    }
    setProjectPartiesLoading(true);
    fetchProjectParties(selectedProjectId)
      .then((items) => { if (active) setProjectParties(items); })
      .catch(() => { if (active) setProjectParties([]); })
      .finally(() => { if (active) setProjectPartiesLoading(false); });
    return () => { active = false; };
  }, [selectedProjectId]);

  const openProjectParties = async () => {
    if (!selectedProject) return;
    setIsProjectPartiesOpen(true);
    setProjectPartiesLoading(true);
    try {
      const items = await fetchProjectParties(selectedProject.id);
      setProjectParties(items);
      setProjectPartySelection({
        vendorSupplierIds: items.filter((item) => item.relationship_type === "VENDOR_SUPPLIER").map((item) => item.id),
        partnerIds: items.filter((item) => item.relationship_type === "PARTNER").map((item) => item.id),
      });
    } catch (error) {
      setProjectPartySelection({ vendorSupplierIds: [], partnerIds: [] });
      toast.error(getApiErrorDetail(error, "Gagal memuat rekanan proyek."));
    } finally {
      setProjectPartiesLoading(false);
    }
  };

  const saveProjectParties = async () => {
    if (!selectedProject) return;
    setProjectPartiesSaving(true);
    try {
      const items = await updateProjectParties(selectedProject.id, {
        vendor_supplier_party_ids: projectPartySelection.vendorSupplierIds,
        partner_party_ids: projectPartySelection.partnerIds,
      });
      setProjectParties(items);
      setIsProjectPartiesOpen(false);
      toast.success("Relasi vendor dan partner proyek berhasil diperbarui.");
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menyimpan rekanan proyek."));
    } finally {
      setProjectPartiesSaving(false);
    }
  };

  const handleApproveCrmHandoff = async (handoffId: string) => {
    if (handoffActionId) return;
    setHandoffActionId(handoffId);
    try {
      const { data: res } = await api.post(`/api/v1/projects/crm-handoffs/${handoffId}/approve`, {});
      const createdProj = res?.project ?? res?.data?.project;
      setCrmHandoffs((prev) => prev.filter((h) => String(h.id) !== String(handoffId)));
      toast.success("Permintaan proyek dari CRM berhasil di-ACC dan dibuat atas nama Anda!");
      await fetchProjects(true);
      if (createdProj?.id) {
        selectedIdRef.current = String(createdProj.id);
        setSelectedId(String(createdProj.id));
      }
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal meng-ACC permintaan proyek dari CRM."));
    } finally {
      setHandoffActionId(null);
    }
  };

  const handleRejectCrmHandoff = async (handoffId: string) => {
    if (handoffActionId) return;
    const reason = await showPrompt("Masukkan alasan penolakan permintaan proyek ini:", "Belum siap dikerjakan / data belum lengkap");
    if (reason === null) return;
    setHandoffActionId(handoffId);
    try {
      await api.post(`/api/v1/projects/crm-handoffs/${handoffId}/reject`, { reason: reason.trim() });
      setCrmHandoffs((prev) => prev.filter((h) => String(h.id) !== String(handoffId)));
      toast.success("Permintaan proyek dari CRM telah ditolak.");
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menolak permintaan proyek dari CRM."));
    } finally {
      setHandoffActionId(null);
    }
  };

  const handleCreateProjectResource = async () => {
    if (!selectedProject) return;
    if (resourceInputMode === "FILE") {
      if (!resourceUploadFile) {
        toast.error("Pilih file dokumen terlebih dahulu.");
        return;
      }
      if (resourceUploadFile.size > 200 * 1024 * 1024) {
        toast.error("Ukuran file maksimal 200 MB.");
        return;
      }
      setResourceSaving(true);
      try {
        const resource = await uploadProjectResourceFile(selectedProject.id, {
          name: resourceForm.name.trim() || resourceUploadFile.name,
          description: resourceForm.description.trim(),
          category: resourceForm.category,
          file: resourceUploadFile,
        });
        setProjectResources((items) => [resource, ...items]);
        setResourceForm({ name: "", url: "", description: "", category: "DOCUMENT" });
        setResourceUploadFile(null);
        toast.success("File resource proyek berhasil diunggah.");
      } catch (error) {
        toast.error(getApiErrorDetail(error, "Gagal mengunggah file resource proyek."));
      } finally {
        setResourceSaving(false);
      }
      return;
    }

    if (!resourceForm.name.trim() || !resourceForm.url.trim()) return;
    setResourceSaving(true);
    try {
      const resource = await createProjectResource(selectedProject.id, {
        name: resourceForm.name.trim(),
        url: resourceForm.url.trim(),
        description: resourceForm.description.trim(),
        category: resourceForm.category,
      });
      setProjectResources((items) => [resource, ...items]);
      setResourceForm({ name: "", url: "", description: "", category: "DOCUMENT" });
      toast.success("Resource proyek ditambahkan.");
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menambahkan resource proyek."));
    } finally {
      setResourceSaving(false);
    }
  };

  const handleDeleteProjectResource = async (resource: ProjectResourceDocument) => {
    if (!selectedProject || !await showConfirm(`Hapus resource "${resource.name}" dari proyek ini?`)) return;
    try {
      await deleteProjectResource(selectedProject.id, resource.id);
      setProjectResources((items) => items.filter((item) => item.id !== resource.id));
      toast.success("Resource proyek dihapus.");
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menghapus resource proyek."));
    }
  };

  useEffect(() => {
    if (!selectedProjectId || lastTrackedProjectIdRef.current === selectedProjectId) return;

    lastTrackedProjectIdRef.current = selectedProjectId;
    feedApi.trackRecentItem({
      item_type: "PROJECT",
      object_id: selectedProjectId,
      title: selectedProjectTitle,
      target_url: "/projects",
    }).catch(() => {});
  }, [selectedProjectId, selectedProjectTitle]);

  /* Project Manager & Executive Role Guard */
  // Mutation controls follow the active backend role; identity names and emails are never authorization signals.
  const isActingProjectManager = Boolean(selectedAuthority?.is_acting_project_manager);
  const projectModuleOverride = getModuleOverride(user?.module_access, "PROJECTS");
  const allowsProjectManagement = !projectModuleOverride || (projectModuleOverride.allow_read && projectModuleOverride.allow_write);
  const isPM = useMemo(
    () => allowsProjectManagement && (userRole === "pm" || userRole === "om" || isActingProjectManager || Boolean(selectedAuthority?.can_manage_project)),
    [allowsProjectManagement, isActingProjectManager, userRole, selectedAuthority?.can_manage_project],
  );
  const isExecutive = useMemo(() => userRole === "executive", [userRole]);
  const canCreateProject = useMemo(() => canPerform("project:create", userRole, { enabledModules: user?.enabled_modules, moduleAccess: user?.module_access }), [userRole, user?.enabled_modules, user?.module_access]);
  const canUpdateProject = useMemo(() => canPerform("project:update", userRole, { enabledModules: user?.enabled_modules, moduleAccess: user?.module_access }), [userRole, user?.enabled_modules, user?.module_access]);
  const canManageSelectedProject = allowsProjectManagement && Boolean(selectedAuthority?.can_manage_project);
  const canUpdateSelectedProject = canManageSelectedProject;
  // Semua anggota yang dapat melihat proyek boleh menambah resource; hapus tetap khusus PM/PIC.
  const canAddProjectResource = Boolean(selectedProject) && (!projectModuleOverride || projectModuleOverride.allow_write);
  const canAssignProjectDepartment = allowsProjectManagement && canManageSelectedProject;
  // Financial data (biaya, dana, billing) hanya terlihat untuk role tertentu.
  // Array literal di bawah digunakan sebagai second-layer guard di frontend
  // agar konsisten meski selectedAuthority belum dimuat.
  const FINANCIAL_ROLES = ["executive", "om", "pm", "finance"];
  const canViewFinancials = Boolean(selectedAuthority?.can_view_financials) || FINANCIAL_ROLES.includes(userRole ?? "");

  const [customerOptions, setCustomerOptions] = useState<string[]>([]);

  // Auth profile refreshes may return new array instances with identical
  // values. Primitive keys keep the project loader stable until access really
  // changes, preventing a focus event from remounting the full-page loader.
  const enabledModulesKey = [...(user?.enabled_modules || [])].map(String).sort().join("|");
  const delegatedModulesKey = [...(user?.delegated_modules || [])].map(String).sort().join("|");
  const moduleAccessKey = JSON.stringify([...(user?.module_access || [])].sort((a, b) => a.module_code.localeCompare(b.module_code)));
  const activeRoleCode = user?.active_role_code || "";

  // Stable ref to the current selectedId so fetchProjects can read it without being in its deps
  const selectedIdRef = useRef<string | number | null>(requestedProjectId);
  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  const lastRouteProjectRef = useRef(requestedProjectId);
  useEffect(() => {
    if (lastRouteProjectRef.current !== requestedProjectId) {
      lastRouteProjectRef.current = requestedProjectId;
      if (requestedProjectId) {
        selectedIdRef.current = requestedProjectId;
        setSelectedId(requestedProjectId);
      }
    }
  }, [requestedProjectId]);
  useEffect(() => { if (requestedProjectTab) setActiveTab(requestedProjectTab); }, [requestedProjectTab]);

  const navigateProject = (id: string | number, tab = activeTab) => {
    selectedIdRef.current = id;
    setSelectedId(id);
    setActiveTab(tab);
    const params = new URLSearchParams(searchParams.toString());
    params.set("project", String(id));
    params.set("tab", tab);
    params.delete("weekly");
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  // Request-version counter: prevents a slow response from overwriting a newer one.
  const fetchVersionRef = useRef(0);
  const authorityFetchVersionRef = useRef(0);
  const automaticFetchKeyRef = useRef("");

  const fetchProjects = useCallback(async (silent = false) => {
    const version = ++fetchVersionRef.current;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const enabledModules = enabledModulesKey ? enabledModulesKey.split("|") : [];
      const delegatedModules = delegatedModulesKey ? delegatedModulesKey.split("|") : [];
      const moduleAccess: ModulePermission[] = JSON.parse(moduleAccessKey);
      const operationalUser = ["staff", "supervisor"].includes(userRole || "");
      const personalProjectWorkspace = operationalUser
        && (!delegatedModules.includes("PROJECTS") || getModuleOverride(moduleAccess, "PROJECTS")?.allow_write === false);
      const projectAccess = {
        enabledModules,
        delegatedModules,
        moduleAccess,
        activeRoleCode,
        isSuperAdmin: userRole === "super_admin",
      };
      const projectBundle = (async () => {
        if (!operationalUser || personalProjectWorkspace) {
          return (await loadDashboardBootstrap(["projects"], projectAccess, {
            fresh: silent || Boolean(requestedWeeklyId), projectWorkspace: personalProjectWorkspace ? undefined : 'management',
          })).projects;
        }
        // A supervisor can also have personal assignments outside supervised
        // projects. Fetch both existing scopes; per-project authority still
        // controls management actions, including Weekly approval.
        const [personal, management] = await Promise.allSettled([
          loadDashboardBootstrap(["projects"], projectAccess, { fresh: silent || Boolean(requestedWeeklyId) }),
          loadDashboardBootstrap(["projects"], projectAccess, { fresh: silent || Boolean(requestedWeeklyId), projectWorkspace: 'management' }),
        ]);
        if (personal.status === 'rejected') throw personal.reason;
        if (management.status === 'rejected' && management.reason?.response?.status !== 403) throw management.reason;
        const personalBundle = personal.value.projects;
        if (!personalBundle) throw new Error('Data task personal tidak tersedia.');
        return mergeProjectDashboardBundles(management.status === 'fulfilled' ? management.value.projects : undefined, personalBundle);
      })().then(async bundle => {
        // PM reviews every Weekly submission on projects they created/manage;
        // review scope must not depend on whether the PM is its assignee.
        // Supervisors retain their existing project-scoped review workspace.
        const reviewerRole = normalizeRoleCode(activeRoleCode);
        if (!['ROLE-SUPERVISOR', 'ROLE-PM'].includes(reviewerRole)) return bundle;
        const response = await api.get('/api/v1/projects/weekly-tasks/review-workspace');
        const merged = mergeProjectDashboardBundles(bundle, response.data);
        // Review records own the current decision and creator metadata even
        // when a cached personal projection contains the same weekly ID.
        const reviewRows = new Map<string, any>(response.data.weeklyTasks.map((weekly: any) => [String(weekly.id), weekly]));
        merged.weeklyTasks = merged.weeklyTasks.map(weekly => reviewRows.get(String(weekly.id)) ?? weekly);
        return merged;
      });
      const projectData = projectBundle.then((bundle) => loadAllProjects(enabledModules, bundle, {
          delegatedModules,
          moduleAccess,
          activeRoleCode,
          isSuperAdmin: userRole === "super_admin",
        }));
      const auxiliaryData = Promise.allSettled([
        getTransferRequests(),
        api.get('/api/v1/master-data/departments').then((response) => {
          const rows = response.data?.results ?? response.data?.data ?? response.data ?? [];
          return Array.isArray(rows) ? rows : [];
        }),
        fetchProjectCustomers(),
        api.get('/api/v1/core/organizations/?status=ACTIVE&page_size=200').then((response) => {
          const rows = response.data?.results ?? response.data?.data ?? [];
          return Array.isArray(rows)
            ? rows.filter((division: any) => String(division.status ?? '').toUpperCase() === 'ACTIVE')
            : [];
        }),
        fetchProjectPartyOptions(),
        api.get('/api/v1/projects/crm-handoffs').then((response) => {
          const rows = response.data?.results ?? response.data?.data ?? [];
          return Array.isArray(rows) ? rows : [];
        }).catch(() => []),
      ]);
      // Render the primary project/WBS dataset as soon as it is ready. Slow
      // supporting lookups must never hold the entire workspace behind a
      // full-page loading state (especially across a high-latency host).
      const data = await projectData;

      // Guard against race conditions: if a newer fetch was initiated, discard this stale response completely!
      if (version !== fetchVersionRef.current) return;
      setProjects(data);

      // Read current selectedId via ref (not dep) to preserve selection across silent refreshes
      const currentSelectedId = selectedIdRef.current;
      // A selected project is never replaced by the first row on a refresh/tab change.
      const targetId = currentSelectedId ?? data[0]?.id ?? null;

      if (targetId) {
        selectedIdRef.current = targetId;
        setSelectedId(targetId);
      }

      void auxiliaryData.then((auxiliary) => {
        if (version !== fetchVersionRef.current) return;
        const valueOrEmpty = (result: PromiseSettledResult<any>) => result.status === "fulfilled" ? result.value : [];
        const transferList = valueOrEmpty(auxiliary[0]);
        const rawDepts = valueOrEmpty(auxiliary[1]);
        const custList = valueOrEmpty(auxiliary[2]);
        const divisions = valueOrEmpty(auxiliary[3]);
        const relatedPartyOptions = valueOrEmpty(auxiliary[4]);
        const handoffList = valueOrEmpty(auxiliary[5]);
        setCrmHandoffs(Array.isArray(handoffList) ? handoffList : []);
        const normalizedDepts = (Array.isArray(rawDepts) ? rawDepts : [])
          .filter((d: any) => d && d.id && d.is_active !== false)
          .map((d: any) => ({
            id: String(d.id),
            code: String(d.code || d.department_code || d.cost_center_code || "DEPT"),
            name: String(d.name || d.department_name || d.cost_center_name || d.id),
            unit_type: String(d.unit_type || "DEPARTMENT"),
          }));
        setDepartmentOptions(normalizedDepts);

        const mergedDivisions = [
          ...(Array.isArray(divisions) ? divisions : []),
          ...normalizedDepts
            .filter((d) => !(Array.isArray(divisions) ? divisions : []).some((div: any) => String(div.id) === d.id))
            .map((d) => ({
              id: d.id,
              organization_code: d.code,
              organization_name: `${d.code} — ${d.name}`,
              name: d.name,
            })),
        ];

        const divisionNameById = new Map<string, string>([
          ...(Array.isArray(divisions) ? divisions : []).map((division: any): [string, string] => [
            String(division.id),
            String(division.organization_name ?? division.name ?? division.id),
          ]),
          ...normalizedDepts.map((d): [string, string] => [d.id, `${d.code} — ${d.name}`]),
        ]);
        const deptById = new Map(normalizedDepts.map((d) => [d.id, d]));

        setProjects((prev) =>
          prev.map((project) => {
            const deptId = project.department_id || project.cost_center_id || null;
            const matchedDept = deptId ? deptById.get(String(deptId)) : undefined;
            return {
              ...project,
              department_id: deptId,
              cost_center_id: project.cost_center_id ?? null,
              department_code: matchedDept?.code ?? project.department_code ?? null,
              department_name: matchedDept?.name ?? project.department_name ?? null,
              main_tasks: (project.main_tasks || []).map((mainTask) => ({
                ...mainTask,
                cost_owner_division_name: mainTask.cost_owner_division_id
                  ? divisionNameById.get(String(mainTask.cost_owner_division_id)) ?? String(mainTask.cost_owner_division_id)
                  : undefined,
              })),
            };
          }),
        );
        if (custList?.length) setCustomerOptions(custList);
        setTransfers(transferList);
        setDivisionOptions(mergedDivisions);
        setProjectPartyOptions(Array.isArray(relatedPartyOptions) ? relatedPartyOptions : []);
      });
    } catch (error) {
      if (version === fetchVersionRef.current) {
        toast.error(getApiErrorDetail(error, "Data proyek belum dapat disinkronkan. Periksa akses dan koneksi, lalu coba lagi."));
      }
    } finally {
      if (version === fetchVersionRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
    // selectedId intentionally excluded: read via ref to avoid re-creating this callback on selection change
  }, [activeRoleCode, delegatedModulesKey, enabledModulesKey, moduleAccessKey, requestedWeeklyId, userRole]);

/**
 * openAssignModal coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const [assignDeptFilter, setAssignDeptFilter] = useState<"PROJECT_DEPT" | "ALL">("ALL");
  const [assignUserSearch, setAssignUserSearch] = useState("");

  const openAssignModal = (main: MainTask) => {
    if (!selectedAuthority?.can_assign_team) {
      toast.error("Anda tidak memiliki kewenangan assignment pada project ini.");
      return;
    }
    setActiveMainTask(main);
    setAssignUserSearch("");
    const effectiveDeptId =
      projectSupervisor?.department_id ||
      selectedProject?.department_id ||
      selectedProject?.cost_center_id ||
      null;
    const hasDeptUsers = effectiveDeptId
      ? companyUsers.some((u) => String(u.department_id || "") === String(effectiveDeptId))
      : false;
    setAssignDeptFilter(effectiveDeptId && hasDeptUsers ? "PROJECT_DEPT" : "ALL");
/**
 * currentAssigned coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
    const currentAssigned = (main.assignments || [])
      .map(a => a.assignee || a.assignee_id)
      .filter((id): id is string | number => id !== null && id !== undefined && id !== "");
    setSelectedAssigneeIds(currentAssigned);
    setIsAssignModalOpen(true);
  };

/**
 * handleAssignMember coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleAssignMember = async () => {
    if (!selectedAuthority?.can_assign_team) {
      toast.error("Anda tidak memiliki kewenangan assignment pada project ini.");
      return;
    }
    if (!activeMainTask) return;
    if (assignmentSaving) return;
    setAssignmentSaving(true);
    try {
      await assignMemberToMainTask({
        main_task: activeMainTask.id,
        user_ids: selectedAssigneeIds,
      });
      toast.success("Penugasan anggota tim berhasil disimpan.");
      setIsAssignModalOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menyimpan penugasan anggota."));
    } finally {
      setAssignmentSaving(false);
    }
  };

  useEffect(() => {
    const automaticFetchKey = [
      activeRoleCode,
      delegatedModulesKey,
      enabledModulesKey,
      moduleAccessKey,
      company || "",
      userRole,
      requestedWeeklyId ? `${requestedProjectId}:${requestedWeeklyId}` : "",
    ].join("::");
    if (automaticFetchKeyRef.current === automaticFetchKey) return;
    automaticFetchKeyRef.current = automaticFetchKey;
    fetchProjects();
  }, [activeRoleCode, company, delegatedModulesKey, enabledModulesKey, moduleAccessKey, fetchProjects, requestedProjectId, requestedWeeklyId, userRole]);

  useEffect(() => {
    const onHandoffUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ project?: { id?: string } }>;
      void fetchProjects(true).then(() => {
        const createdId = custom.detail?.project?.id;
        if (createdId) {
          selectedIdRef.current = String(createdId);
          setSelectedId(String(createdId));
        }
      });
    };
    window.addEventListener("crm-handoff-updated", onHandoffUpdated);
    return () => window.removeEventListener("crm-handoff-updated", onHandoffUpdated);
  }, [fetchProjects]);

  useEffect(() => {
    const projectId = selectedProjectId;
    const version = ++authorityFetchVersionRef.current;
    setProjectAuthority(null);
    setAuthorityResolvedProjectId("");
    setProjectSupervisor(null);
    setCompanyUsers([]);
    setSupervisorCandidateId("");
    if (!projectId) return;

    Promise.all([getProjectAuthority(projectId), getProjectSupervisor(projectId)])
      .then(async ([authority, supervisor]) => {
        if (version !== authorityFetchVersionRef.current) return;
        setProjectAuthority(authority);
        setProjectSupervisor(supervisor);
        if (supervisor?.department_id) {
          setProjects((prev) =>
            prev.map((p) =>
              String(p.id) === String(projectId) && !p.department_id
                ? {
                    ...p,
                    department_id: supervisor.department_id ?? null,
                    department_code: supervisor.department_code ?? p.department_code ?? null,
                    department_name: supervisor.department_name ?? p.department_name ?? null,
                  }
                : p,
            ),
          );
        }
        if (authority.can_assign_team || authority.can_delegate_supervisor) {
          const users = await fetchCompanyUsers(projectId);
          if (version === authorityFetchVersionRef.current) setCompanyUsers(users);
        }
      })
      .catch((error) => {
        if (version === authorityFetchVersionRef.current) {
          setProjectAuthority(null);
          setProjectSupervisor(null);
          toast.error(getApiErrorDetail(error, "Gagal memuat kewenangan project."));
        }
      })
      .finally(() => {
        if (version === authorityFetchVersionRef.current) {
          setAuthorityResolvedProjectId(projectId);
        }
      });
  }, [selectedProjectId, activeRoleCode, moduleAccessKey]);

  const handleAssignSupervisor = async () => {
    if (!selectedId || !supervisorCandidateId || !selectedAuthority?.can_delegate_supervisor) return;
    setSupervisorSaving(true);
    try {
      const supervisor = await assignProjectSupervisor(selectedId, supervisorCandidateId);
      setProjectSupervisor(supervisor);
      setProjects((prev) =>
        prev.map((p) =>
          String(p.id) === String(selectedId)
            ? {
                ...p,
                cost_center_id: supervisor?.department_id ?? null,
                department_id: supervisor?.department_id ?? null,
                department_code: supervisor?.department_code ?? null,
                department_name: supervisor?.department_name ?? null,
              }
            : p,
        ),
      );
      toast.success(
        supervisor?.department_name
          ? `Project Supervisor ditetapkan. Departemen proyek ditarik otomatis dari SPV: [${supervisor.department_code || "DEPT"}] ${supervisor.department_name}.`
          : "Project Supervisor berhasil ditetapkan.",
      );
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menetapkan Project Supervisor."));
    } finally {
      setSupervisorSaving(false);
    }
  };

  const handleRevokeSupervisor = async () => {
    if (!selectedId || !selectedAuthority?.can_delegate_supervisor || !projectSupervisor) return;
    if (!await showConfirm(`Cabut Project Supervisor ${projectSupervisor.full_name}?`)) return;
    setSupervisorSaving(true);
    try {
      const prevSpvDeptId = projectSupervisor.department_id;
      await revokeProjectSupervisor(selectedId);
      setProjectSupervisor(null);
      setSupervisorCandidateId("");
      setProjects((prev) =>
        prev.map((p) =>
          String(p.id) === String(selectedId) && p.department_id === prevSpvDeptId
            ? {
                ...p,
                cost_center_id: null,
                department_id: null,
                department_code: null,
                department_name: null,
              }
            : p,
        ),
      );
      toast.success("Project Supervisor berhasil dicabut.");
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal mencabut Project Supervisor."));
    } finally {
      setSupervisorSaving(false);
    }
  };

  useEffect(() => {
    if (!selectedId || !canViewFinancials) {
      setFinancialPerformance(null);
      setFundingRequestsList([]);
      return;
    }
    let cancelled = false;
    setFinancialPerformance(null);
    setFundingRequestsList([]);
    Promise.allSettled([
      fetchProjectFinancialPerformance(selectedId),
      fetchProjectFundingRequests(selectedId)
    ]).then(([perfRes, fundingRes]) => {
      if (cancelled) return;
      if (perfRes.status === "fulfilled") setFinancialPerformance(perfRes.value);
      if (fundingRes.status === "fulfilled") setFundingRequestsList(Array.isArray(fundingRes.value) ? fundingRes.value : []);
    });
    return () => { cancelled = true; };
  }, [canViewFinancials, selectedId]);

  useEffect(() => {
    if (selectedProject) {
      setFinancialTargetForm({
        contract_amount: selectedProject.contract_amount != null ? String(selectedProject.contract_amount) : "",
        budget_amount: selectedProject.budget_amount != null ? String(selectedProject.budget_amount) : "",
        target_margin_percent: selectedProject.target_margin_percent != null ? String(selectedProject.target_margin_percent) : "",
      });
    }
  }, [selectedProject]);

/**
 * handleUpdateFinancialTargets coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: calls the referenced HTTP adapter and maps success/failure into component state.
 */
  const handleUpdateFinancialTargets = async () => {
    if (!selectedProject) return;
    const contractAmount = Number(financialTargetForm.contract_amount);
    const budgetAmount = Number(financialTargetForm.budget_amount);
    const targetMarginPercent = Number(financialTargetForm.target_margin_percent);
    if (![contractAmount, budgetAmount, targetMarginPercent].every(Number.isFinite)
      || contractAmount < 0
      || budgetAmount < 0
      || targetMarginPercent < 0
      || targetMarginPercent > 100) {
      toast.error("Nilai finansial tidak valid. Nominal tidak boleh negatif dan margin harus 0–100%.");
      return;
    }
    try {
      await updateProjectFinancials(selectedProject.id, {
        contract_amount: contractAmount,
        budget_amount: budgetAmount,
        target_margin_percent: targetMarginPercent,
      });

      toast.success("Target finansial dan anggaran proyek berhasil diperbarui.");
      setIsEditFinancialsOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Target keuangan proyek belum dapat diperbarui. Periksa status proyek dan hak akses."));
    }
  };

/**
 * handleCreateFundingRequest coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: calls the referenced HTTP adapter and maps success/failure into component state.
 */
  const handleCreateFundingRequest = async () => {
    if (!selectedProject) return;
    const errors: Record<string, string> = {};
    const amount = Number(fundingRequestForm.amount);
    const description = fundingRequestForm.description.trim();
    if (!fundingRequestForm.category) errors.category = "Kategori pengeluaran wajib dipilih.";
    if (!fundingRequestForm.amount || !Number.isFinite(amount) || amount <= 0) {
      errors.amount = "Jumlah dana wajib diisi dan harus lebih dari Rp0.";
    }
    if (!description) errors.description = "Keterangan / alasan permintaan dana wajib diisi.";
    setFundingRequestErrors(errors);
    if (Object.keys(errors).length > 0) {
      toast.error(Object.values(errors)[0]);
      return;
    }
    if (fundingSaving) return;
    setFundingSaving(true);
    try {
      const category = fundingRequestForm.category as "OPERATIONAL" | "MATERIAL" | "LOGISTICS" | "EQUIPMENT" | "OTHER";
      const response = await api.post("/api/v1/requests", {
        request_type: "FUND_REQUEST",
        title: `${category} · ${description}`.slice(0, 60),
        description,
        amount,
        budget_category: category,
        project_id: selectedProject.id,
        is_draft: false,
      });

      const request = response.data?.data ?? response.data;
      toast.success(`Permintaan dana ${request.request_number || request.id} sebesar ${formatRupiah(amount)} berhasil diajukan ke Finance.`);
      setFundingRequestForm({ amount: "", category: "", description: "" });
      setFundingRequestErrors({});
      setIsFundingRequestOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal mengajukan permintaan dana proyek"));
    } finally {
      setFundingSaving(false);
    }
  };

  /* Timer interval */
  useEffect(() => {
    let interval: any = null;
    if (timerDailyId) {
      interval = setInterval(() => setTimerSeconds(s => s + 1), 1000);
    } else {
      setTimerSeconds(0);
    }
    return () => clearInterval(interval);
  }, [timerDailyId]);

  const mainTasks = useMemo(() => {
    const tasks = selectedProject?.main_tasks || [];
    if (userRole !== "staff" || isActingProjectManager || user?.id == null) return tasks;
    const activeUserId = String(user.id);
    return tasks.filter((mainTask) =>
      (mainTask.assignments || []).some((assignment) =>
        String(assignment.assignee_id ?? assignment.assignee ?? "") === activeUserId
      ) || (mainTask.weekly_tasks || mainTask.weekly_plans || []).some((weekly: any) =>
        String(weekly.assignee_id ?? weekly.assignee ?? "") === activeUserId
      )
    );
  }, [isActingProjectManager, selectedProject?.main_tasks, user?.id, userRole]);

  /* 1. Real Gantt Tasks from Live Project WBS */
  const realGanttTasks = useMemo(() => {
    if (!mainTasks || mainTasks.length === 0) return [];
    return mainTasks.map((mt: any, idx: number) => {
      const weeklyTasks = mt.weekly_tasks || mt.weekly_plans || [];
/**
 * startWeek coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
      let startWeek = (idx % 6) + 1;
      let endWeek = Math.min(8, startWeek + 2);

      if (weeklyTasks.length > 0) {
        const weekNums = weeklyTasks.map((w: any) => Number(w.week_number) || 1);
        startWeek = Math.max(1, Math.min(...weekNums));
        endWeek = Math.min(8, Math.max(...weekNums));
      }

      const totalDaily = weeklyTasks.reduce((acc: number, w: any) => acc + (w.daily_tasks?.length || 0), 0);
      const completedDaily = weeklyTasks.reduce((acc: number, w: any) => acc + (w.daily_tasks?.filter((d: any) => d.status === "COMPLETED" || d.status === "DONE")?.length || 0), 0);
      const calculatedProgress = totalDaily > 0 ? Math.round((completedDaily / totalDaily) * 100) : (mt.progress || 0);

      const assigneeName = mt.assignee_name || mt.assignments?.[0]?.assignee_name || (selectedProject as any)?.pm_name || (selectedProject as any)?.manager_name || "Tim Proyek";

      return {
        id: mt.id,
        name: mt.title || mt.name || `Main Task #${idx + 1}`,
        startWeek: Math.max(1, Math.min(8, startWeek)),
        endWeek: Math.max(startWeek, Math.min(8, endWeek)),
        progress: calculatedProgress,
        assignee: assigneeName,
        status: (calculatedProgress >= 100 ? "DONE" : calculatedProgress > 0 ? "IN_PROGRESS" : "PENDING") as any,
      };
    });
  }, [mainTasks, selectedProject]);

  /* 3. Real Milestones from Live Project Data */
  const realMilestones = useMemo(() => {
    const rawMilestones = selectedProject?.milestones || [];
    return rawMilestones.map((m: any, idx: number) => {
      const isPassed = m.is_passed || m.status === "PASSED" || m.status === "COMPLETED";
      const points = m.description
        ? m.description.split("\n").filter((p: string) => p.trim())
        : [
            `Target Penyelesaian: ${m.target_date || "Sesuai Jadwal Proyek"}`,
            `Status Verifikasi Termin: ${m.status || "PENDING"}`,
          ];

      return {
        id: m.id || idx + 1,
        stepNumber: idx + 1,
        title: m.name || m.title || `Milestone Tahap ${idx + 1}`,
        points: points.length > 0 ? points : [`Pencapaian target ${m.name}`],
        isActive: !isPassed && idx === 0,
        status: isPassed ? "COMPLETED" : (m.status || "PENDING"),
      };
    });
  }, [selectedProject]);

  /* Aggregate All Tasks */
  const allPersonalTasks = useMemo(() => {
    const list: {
      projectId: string | number;
      projectName: string;
      projectCode: string;
      mainTaskId: string | number;
      mainTaskName: string;
      weeklyId: string | number;
      weekNumber: number;
      weeklyTarget: string;
      daily: DailyTask;
    }[] = [];

    projects.forEach(p => {
      (p.main_tasks || []).forEach(m => {
        (m.weekly_tasks || m.weekly_plans || []).forEach(w => {
          (w.daily_tasks || []).forEach(d => {
            list.push({
              projectId: p.id,
              projectName: p.project_name || p.name || `Proyek ${p.id}`,
              projectCode: p.project_code || p.code || "PRJ",
              mainTaskId: m.id,
              mainTaskName: m.name || m.title || "Main Task",
              weeklyId: w.id,
              weekNumber: w.week_number || 1,
              weeklyTarget: w.target_description || "Target Mingguan",
              daily: d
            });
          });
        });
      });
    });

    return list;
  }, [projects]);

  const filteredPersonalTasks = useMemo(() => {
    return allPersonalTasks.filter(item => {
      const matchSearch = personalSearch ? (
        (item.daily.title || "").toLowerCase().includes(personalSearch.toLowerCase()) ||
        item.projectName.toLowerCase().includes(personalSearch.toLowerCase()) ||
        item.mainTaskName.toLowerCase().includes(personalSearch.toLowerCase())
      ) : true;

      if (!matchSearch) return false;
      if (personalFilter === "ALL") return true;
      if (personalFilter === "ACTIVE") return item.daily.status === "ON_PROGRESS" || item.daily.status === "PENDING";
      if (personalFilter === "COMPLETED") return item.daily.status === "COMPLETED" || item.daily.status === "DONE";
      if (personalFilter === "BLOCKED") return item.daily.status === "BLOCKED" || item.daily.is_blocked;
      return true;
    });
  }, [allPersonalTasks, personalFilter, personalSearch]);

/**
 * handleAddMainTask coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleAddMainTask = async () => {
    if (!selectedProject) return;
    const errors: Record<string, string> = {};
    const title = mainTaskForm.title.trim();
    const weight = Number(mainTaskForm.weight);
    if (!title) errors.title = "Judul Paket Kerja Utama wajib diisi.";
    if (!mainTaskForm.weight || !Number.isFinite(weight) || weight < 1 || weight > 100) {
      errors.weight = "Bobot kontribusi wajib berada antara 1 sampai 100.";
    }
    setMainTaskErrors(errors);
    if (Object.keys(errors).length > 0) {
      toast.error(Object.values(errors)[0]);
      return;
    }
    try {
      await createMainTask({
        project: selectedProject.id,
        title,
        description: mainTaskForm.description.trim(),
        weight,
        priority: mainTaskForm.priority,
        cost_owner_division_id: mainTaskForm.cost_owner_division_id || undefined,
      });
      toast.success("Main Task (Level 1) berhasil ditambahkan!", { icon: "🌳" });
      setMainTaskForm({ title: "", cost_owner_division_id: "", description: "", weight: "", priority: "MEDIUM" });
      setMainTaskErrors({});
      setIsCreateMainTaskOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal membuat main task"));
    }
  };

/**
 * handleAddWeeklyPlan coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleAddWeeklyPlan = async () => {
    if (!selectedProject || !activeMainTask) return;
    const errors: Record<string, string> = {};
    const weekNumber = Number(weeklyForm.week_number);
    const targetDescription = weeklyForm.target_description.trim();
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 52) {
      errors.week_number = "Nomor minggu wajib berada antara 1 sampai 52.";
    }
    if (!weeklyForm.assignee_id) errors.assignee_id = "PIC mingguan wajib dipilih dari assignee Main Task.";
    if (!weeklyForm.start_date) errors.start_date = "Tanggal mulai wajib diisi.";
    if (!weeklyForm.end_date) errors.end_date = "Tanggal selesai wajib diisi.";
    if (weeklyForm.start_date && weeklyForm.end_date && weeklyForm.end_date < weeklyForm.start_date) {
      errors.end_date = "Tanggal selesai tidak boleh lebih awal dari tanggal mulai.";
    }
    if (!targetDescription) errors.target_description = "Target Pekerjaan Mingguan wajib diisi.";
    const validAssigneeIds = new Set((activeMainTask.assignments || []).map((assignment) => String(assignment.assignee_id ?? assignment.assignee ?? "")));
    if (weeklyForm.assignee_id && !validAssigneeIds.has(String(weeklyForm.assignee_id))) {
      errors.assignee_id = "PIC harus merupakan assignee Main Task yang sama.";
    }
    setWeeklyErrors(errors);
    if (Object.keys(errors).length > 0) {
      const missingLabels = [
        errors.week_number && "Minggu Ke",
        errors.assignee_id && "PIC Mingguan",
        errors.start_date && "Start Date",
        errors.end_date && "End Date",
        errors.target_description && "Target Pekerjaan Mingguan",
      ].filter(Boolean);
      toast.error(`Mohon periksa field wajib: ${missingLabels.join(", ")}.`);
      return;
    }
    if (weeklySaving) return;
    setWeeklySaving(true);
    try {
      const createdWeekly = await createWeeklyTask({
        main_task: activeMainTask.id,
        week_number: weekNumber,
        target_description: targetDescription,
        start_date: weeklyForm.start_date,
        end_date: weeklyForm.end_date,
        assignee_id: weeklyForm.assignee_id,
      });
      const optimisticWeekly: WeeklyTask = {
        id: createdWeekly?.id,
        main_task: activeMainTask.id,
        project: selectedProject.id,
        week_number: Number(weeklyForm.week_number),
        target_description: targetDescription,
        target_output: targetDescription,
        start_date: weeklyForm.start_date || "",
        end_date: weeklyForm.end_date || "",
        assignee_id: weeklyForm.assignee_id,
        assignee_name: createdWeekly?.assignee_name || "",
        status: createdWeekly?.status || "PLANNED",
        progress: 0,
        daily_tasks: [],
      };
      setProjects((current) => current.map((project) => ({
        ...project,
        main_tasks: (project.main_tasks || []).map((main) =>
          String(main.id) === String(activeMainTask.id)
            ? {
                ...main,
                weekly_tasks: [...(main.weekly_tasks || main.weekly_plans || []), optimisticWeekly],
                weekly_plans: [...(main.weekly_tasks || main.weekly_plans || []), optimisticWeekly],
              }
            : main,
        ),
      })));
      toast.success(createdWeekly?.status === 'PENDING_APPROVAL' ? "Target mingguan diajukan dan menunggu approval PM / SPV." : `Target minggu #${weeklyForm.week_number} berhasil dibuat.`);
      setWeeklyForm({ week_number: "1", target_description: "", start_date: "", end_date: "", assignee_id: "" });
      setWeeklyErrors({});
      setIsCreateWeeklyOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal membuat target mingguan."));
    } finally {
      setWeeklySaving(false);
    }
  };

/**
 * handleAddDailyTask coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleAddDailyTask = async () => {
    if (!activeWeeklyTask || !dailyForm.title.trim()) {
      toast.error("Mohon isi judul task / aktivitas");
      return;
    }
    if (!dailyForm.output_target.trim()) {
      toast.error("Output Target wajib diisi agar hasil pekerjaan dapat dibandingkan.");
      return;
    }
    if (dailyForm.status === "COMPLETED" && !dailyForm.output_result.trim()) {
      toast.error("Output Hasil wajib diisi untuk task yang langsung diselesaikan.");
      return;
    }
    if (dailySaving) return;
    setDailySaving(true);
    try {
      await createDailyTask({
        weekly_task: activeWeeklyTask.id,
        planned_date: dailyForm.planned_date || localDateKey(),
        time_slot: dailyForm.time_slot || "09.00 - 12.00",
        title: dailyForm.title.trim(),
        activity_input: dailyForm.title.trim(),
        output_target: dailyForm.output_target.trim(),
        output_result: dailyForm.output_result.trim(),
        notes: dailyForm.notes.trim(),
        status: dailyForm.status
      });
      toast.success("Aktivitas harian berhasil dicatat.");
      setDailyForm({
        title: "",
        time_slot: "09.00 - 12.00",
        planned_date: localDateKey(),
        output_target: "",
        output_result: "",
        notes: "",
        status: "IN_PROGRESS"
      });
      setIsCreateDailyOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal mencatat aktivitas harian."));
    } finally {
      setDailySaving(false);
    }
  };

/**
 * handleSaveEditDaily coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleSaveEditDaily = async () => {
    if (!activeDailyTask) return;
    if (!editDailyForm.title.trim() || !editDailyForm.time_slot.trim()) { toast.error("Aktivitas dan slot waktu wajib diisi."); return; }
    if (["COMPLETED", "DONE"].includes(editDailyForm.status) && !editDailyForm.output_result.trim()) {
      toast.error("Output Hasil wajib diisi sebelum Daily Task dapat diselesaikan.");
      return;
    }
    if (["COMPLETED", "DONE"].includes(editDailyForm.status) && !editDailyForm.output_target.trim()) {
      toast.error("Output Target wajib diisi sebelum Daily Task dapat diselesaikan.");
      return;
    }
    try {
      await updateDailyTask(activeDailyTask.id, {
        title: editDailyForm.title.trim(),
        time_slot: editDailyForm.time_slot.trim(),
        ...(editDailyForm.planned_date ? { planned_date: editDailyForm.planned_date.slice(0, 10) } : {}),
        status: editDailyForm.status,
        ...(!activeDailyTask.output_target?.trim() ? { output_target: editDailyForm.output_target.trim() } : {}),
        output_result: editDailyForm.output_result,
        notes: editDailyForm.notes,
        is_blocked: editDailyForm.is_blocked,
        block_reason: editDailyForm.block_reason
      });
      toast.success("Aktivitas harian dan progres berhasil diperbarui.");
      setIsEditDailyOpen(false);
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal memperbarui aktivitas harian."));
    }
  };

/**
 * handleQuickToggleDaily coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleQuickToggleDaily = async (daily: DailyTask, isAllowed = true) => {
    if (!isAllowed) {
      toast.error("Akses Ditolak: Anda tidak memiliki wewenang pada task ini!");
      return;
    }
    const isDone = daily.status === "COMPLETED" || daily.status === "DONE";
    if (!isDone && !String(daily.output_result || "").trim()) {
      toast.error("Isi Output Hasil terlebih dahulu sebelum menandai task selesai.");
      return;
    }
    const nextStatus = isDone ? "ON_PROGRESS" : "COMPLETED";
    const nextProg = isDone ? 50 : 100;
    const prevStatus = daily.status;
    const prevProg = daily.progress;

    setProjects(prevProjects =>
      prevProjects.map(p => ({
        ...p,
        main_tasks: (p.main_tasks || []).map(m => ({
          ...m,
          weekly_tasks: (m.weekly_tasks || m.weekly_plans || []).map(w => ({
            ...w,
            daily_tasks: (w.daily_tasks || []).map(d =>
              String(d.id) === String(daily.id) ? { ...d, status: nextStatus, progress: nextProg } : d
            )
          }))
        }))
      }))
    );
    toast.success(isDone ? "Status task dikembalikan ke aktif." : "Task telah diselesaikan.");

    try {
      await updateDailyTask(daily.id, {
        status: nextStatus
      });
    } catch (error) {
      setProjects(prevProjects =>
        prevProjects.map(p => ({
          ...p,
          main_tasks: (p.main_tasks || []).map(m => ({
            ...m,
            weekly_tasks: (m.weekly_tasks || m.weekly_plans || []).map(w => ({
              ...w,
              daily_tasks: (w.daily_tasks || []).map(d =>
                String(d.id) === String(daily.id) ? { ...d, status: prevStatus, progress: prevProg } : d
              )
            }))
          }))
        }))
      );
      toast.error(`${getApiErrorDetail(error, "Status task belum dapat disimpan.")} Perubahan di layar sudah dikembalikan.`);
    }
  };

/**
 * handleSendTransfer coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleSendTransfer = async () => {
    if (!activeDailyTask || !transferTargetUserId || !transferReason.trim()) return;
    try {
      const payload = {
        daily_task_id: activeDailyTask.id,
        target_user_id: transferTargetUserId,
        reason: transferReason.trim()
      };
      if (selectedAuthority?.can_direct_reassign) {
        await directReassignDailyTask(payload);
        toast.success("Daily Task berhasil dialihkan.");
      } else {
        await requestTaskTransfer(payload);
        toast.success("Permohonan alih tugas berhasil diajukan ke PM.");
      }
      setIsTransferModalOpen(false);
      setTransferReason("");
      setTransferTargetUserId("");
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Alih tugas belum dapat diajukan. Periksa alasan, penerima, dan status tugas."));
    }
  };

/**
 * handleCreateProject coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleCreateProject = async () => {
    if (!newProjForm.name.trim() || !newProjForm.code.trim() || !newProjForm.customer_name.trim()) {
      toast.error("Nama proyek, kode proyek, dan pelanggan wajib diisi.");
      return;
    }
    try {
      const res = await createProject({
        name: newProjForm.name.trim(),
        code: newProjForm.code.trim(),
        customer_name: newProjForm.customer_name.trim(),
        department_id: newProjForm.department_id || null,
        cost_center_id: newProjForm.department_id || null,
        vendor_supplier_party_ids: newProjForm.vendorSupplierIds,
        partner_party_ids: newProjForm.partnerIds,
        budget_amount: Number(newProjForm.budget_amount) || 0,
        planned_start_date: newProjForm.planned_start_date,
        planned_end_date: newProjForm.planned_end_date,
        description: newProjForm.description.trim()
      });
      toast.success(`Proyek "${newProjForm.name}" berhasil dibuat.`);
      setIsCreateProjOpen(false);
      setNewProjForm({
        name: "", code: "", customer_name: "", department_id: "", vendorSupplierIds: [], partnerIds: [], budget_amount: "", description: "",
        planned_start_date: localDateKey(),
        planned_end_date: localDateKey(new Date(Date.now() + 30 * 86400000))
      });
      await fetchProjects(true);
      if (res?.id) navigateProject(res.id);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Proyek belum dapat dibuat. Periksa kode yang mungkin sudah digunakan, data pelanggan, dan hak akses."));
    }
  };

  const handleAssignProjectDepartment = async (nextDepartmentId: string | null) => {
    if (!selectedProject || projectDeptSaving) return;
    setProjectDeptSaving(true);
    try {
      const updated = await updateProjectDepartment(selectedProject.id, nextDepartmentId);
      const matched = nextDepartmentId
        ? departmentOptions.find((d) => String(d.id) === String(nextDepartmentId))
        : undefined;
      setProjects((prev) =>
        prev.map((p) =>
          String(p.id) === String(selectedProject.id)
            ? {
                ...p,
                cost_center_id: updated?.cost_center_id ?? nextDepartmentId ?? null,
                department_id: updated?.department_id ?? nextDepartmentId ?? null,
                department_code: updated?.department_code ?? matched?.code ?? null,
                department_name: updated?.department_name ?? matched?.name ?? null,
              }
            : p,
        ),
      );
      toast.success(
        matched
          ? `Proyek ditempatkan ke Departemen [${matched.code}] ${matched.name}.`
          : "Penempatan departemen proyek dilepas.",
      );
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal mengubah departemen proyek."));
    } finally {
      setProjectDeptSaving(false);
    }
  };

/**
 * handleDeleteProject coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleDeleteProject = async () => {
    if (!selectedProject) return;
    if (!await showConfirm(`Hapus proyek "${selectedProject.project_name}" beserta seluruh paket kerja WBS?`)) return;
    try {
      await deleteProject(selectedProject.id);
      toast.success("Proyek berhasil dihapus.");
      await fetchProjects(true);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Proyek belum dapat dihapus. Periksa status proyek dan data pekerjaan yang masih terkait."));
    }
  };

/**
 * handleRecalculateHealth coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleRecalculateHealth = async () => {
    if (!selectedProject) return;
    try {
      const res = await recalculateProjectHealth(selectedProject.id);
      setHealthData(res);
      setIsHealthModalOpen(true);
      toast.success("Kesehatan EVM proyek berhasil dihitung.");
      await fetchProjects(true);
    } catch (error) {
      setHealthData(null);
      toast.error(getApiErrorDetail(error, "Kesehatan proyek belum dapat dihitung. Periksa data anggaran dan progres, lalu coba lagi."));
    }
  };

/**
 * handleAdvanceLifecycle coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: calls the referenced HTTP adapter and maps success/failure into component state.
 */
  const handleAdvanceLifecycle = async () => {
    if (!selectedProject) return;
    if (!lifecycleTargetStage) return;

    try {
      await api.post(`/api/v1/projects/projects/${selectedProject.id}/advance-stage/`, {
        stage: lifecycleTargetStage,
        reason: lifecycleTargetStage === "LOST" ? lifecycleReason.trim() : undefined,
        po_contract_number: lifecycleTargetStage === "VERIFIED" ? lifecyclePoNumber.trim() : undefined,
      });

      toast.success(`Lifecycle proyek diperbarui ke ${PROJECT_LIFECYCLE_LABELS[lifecycleTargetStage]}.`);
      setIsLifecycleModalOpen(false);
      setLifecycleTargetStage("");
      setLifecycleReason("");
      setLifecyclePoNumber("");
      await fetchProjects(true);
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || e?.response?.data?.message || "Gagal memperbarui lifecycle proyek.");
    }
  };

  if (loading || authorityPending) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-3">
          <RefreshCw size={28} className="text-brand-green animate-spin" />
          <span className="text-sm font-semibold text-text-primary">
            {loading ? "Menyinkronkan Workspace Proyek & WBS…" : "Memverifikasi kewenangan proyek…"}
          </span>
        </div>
      </div>
    );
  }

  const currentLifecycleStage = normalizeProjectLifecycleStage(selectedProject?.lifecycle_status);
  const currentStepIdx = LIFECYCLE_FLOW_STAGES.indexOf(currentLifecycleStage as Exclude<ProjectLifecycleStage, "LOST">);
  const lifecycleTargets = allowedLifecycleTargets(currentLifecycleStage);
  const roleCanAdvanceLifecycle = allowsProjectManagement && canAdvanceLifecycleForRole(
    currentLifecycleStage,
    isActingProjectManager ? "PM" : (user?.active_role_code || userRole),
  );

  return (
    <div className="workspace-container flex min-w-0 w-full max-w-full flex-col gap-5">

      {/* ── Project Workspace Header, Selector & Filters ── */}
      <section className="flex min-w-0 flex-col gap-3.5 rounded-[24px] border border-[#E2E8F0] bg-white p-4 shadow-sm sm:p-5" aria-label="Filter dan navigasi proyek">
        <div className="grid min-w-0 gap-3 border-b border-[#E2E8F0] pb-4 md:grid-cols-[minmax(0,1fr)_minmax(280px,1fr)] md:items-start">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#111827] sm:text-[28px]">My Workspace</h1>
            <p className="mt-1 text-xs text-text-secondary">Kelola paket kerja hingga tugas harian dalam satu tempat.</p>
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row md:justify-end">
            <label htmlFor="project-search" className="sr-only">Cari proyek berdasarkan nama, kode, atau PM</label>
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search size={16} className="absolute left-3 top-3 text-text-secondary" aria-hidden="true" />
              <input id="project-search" type="search" value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} placeholder="Cari nama, kode, atau PM..." className="h-10 w-full rounded-full border border-gray-200 bg-gray-50 py-2.5 pl-9 pr-3 text-xs text-text-primary outline-none transition focus:border-[#0876CD] focus:bg-white focus:ring-2 focus:ring-[#0876CD]/15" />
            </div>
            <button type="button" onClick={() => router.push("/tasks#task-management")} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-[#0876CD] px-4 text-xs font-bold text-white shadow-sm transition hover:bg-[#203F9C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0876CD]/40 focus-visible:ring-offset-2">
              Lihat Weekly Task <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(260px,1fr)_minmax(0,1fr)] md:items-start">
          <div className="min-w-0">
            <label htmlFor="project-selector" className="sr-only">Pilih Proyek</label>
            <SearchableSelect
              value={String(selectedId ?? "")}
              onChange={(val) => navigateProject(val)}
              placeholder="Pilih proyek..."
              searchPlaceholder="Cari kode atau nama proyek..."
              options={(() => {
                const list = filteredProjects.map((proj) => {
                  const code = proj.project_code || proj.code || "PRJ";
                  const name = proj.project_name || proj.name || "Proyek";
                  return {
                    value: String(proj.id),
                    label: `[${code}] ${name}`,
                    sublabel: proj.status || undefined,
                  };
                });
                if (selectedProject && !filteredProjects.some((p) => String(p.id) === String(selectedProject.id))) {
                  list.unshift({
                    value: String(selectedProject.id),
                    label: `Aktif: [${selectedProject.project_code || selectedProject.code || "PRJ"}] ${selectedProject.project_name || selectedProject.name}`,
                    sublabel: selectedProject.status || undefined,
                  });
                }
                return list;
              })()}
            />
            <p className="mt-1.5 text-2xs text-text-secondary">{filteredProjects.length} proyek pada tampilan ini dari {projects.length} total · Pencarian tidak mengubah proyek yang sedang dibuka</p>
          </div>
          <div className="flex min-w-0 items-center gap-2 md:justify-end">
            <span className="text-2xs font-semibold text-text-secondary">Client:</span>
            <div className="no-scrollbar flex min-w-0 items-center gap-2 overflow-x-auto">
            {["ALL", ...projectClients].map((client) => {
              const selected = projectClientFilter === client;
              return <button key={client} type="button" aria-pressed={selected} onClick={() => setProjectClientFilter(client)} className={cn("inline-flex min-h-9 shrink-0 items-center rounded-full border px-3 py-1.5 text-xs font-semibold transition", selected ? "border-[#0876CD] bg-[#EEF3FF] text-[#0876CD]" : "border-gray-200 bg-white text-text-secondary hover:border-[#B8C8F5] hover:bg-gray-50 hover:text-text-primary")}>{client === "ALL" ? "Semua Client" : client}</button>;
            })}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-2xs font-semibold text-text-secondary">Bulan
            <input aria-label="Bulan filter Weekly proyek" type="month" value={projectWeeklyCalendar.month} onChange={(event) => { projectWeeklyCalendar.changeMonth(event.target.value); setProjectWeekFilter("SELECTED"); }} className="h-10 min-w-0 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-text-primary outline-none focus:border-[#0876CD] focus:ring-2 focus:ring-[#0876CD]/15" />
          </label>
          <label htmlFor="project-week-filter" className="flex items-center gap-2 text-2xs font-semibold text-text-secondary">Weekly
            <select id="project-week-filter" value={projectWeekFilter === "ALL" ? "ALL" : String(projectWeeklyCalendar.week)} disabled={projectWeeklyCalendar.loading || Boolean(projectWeeklyCalendar.error)} onChange={(event) => { if (event.target.value === "ALL") setProjectWeekFilter("ALL"); else { projectWeeklyCalendar.setWeek(Number(event.target.value)); setProjectWeekFilter("SELECTED"); } }} className="h-10 min-w-0 max-w-full rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-text-primary outline-none focus:border-[#0876CD] focus:ring-2 focus:ring-[#0876CD]/15">
              <option value="ALL">Semua minggu</option>
              {projectWeeklyCalendar.periods.map((period) => <option key={period.id} value={period.week}>Weekly {period.week} ({formatDate(period.start)} – {formatDate(period.end)})</option>)}
            </select>
          </label>
          <span className="text-2xs text-text-secondary">Menampilkan aktivitas pada periode terpilih.</span>
        </div>

        <details className="group rounded-xl border border-gray-200 bg-gray-50/60">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-semibold text-text-secondary marker:hidden hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0876CD]/30">
            <span>Filter dan alat proyek lainnya</span>
            <ChevronDown size={15} className="shrink-0 text-[#0876CD] transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="flex flex-col gap-3 border-t border-gray-200 p-3">
        <div className="flex flex-col gap-2">
          {projectWeeklyCalendar.error ? (
            <div role="alert" className="flex items-center gap-2 text-2xs text-red-700">
              <span>{projectWeeklyCalendar.error}</span>
              <button type="button" onClick={projectWeeklyCalendar.retry} className="font-semibold underline">Coba lagi</button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Navigasi cepat Weekly proyek">
              <span className="text-2xs font-semibold text-text-secondary">Pilih Weekly proyek:</span>
              {projectWeeklyCalendar.periods.map((period) => {
                const isSelected = projectWeekFilter !== "ALL" && projectWeeklyCalendar.period?.id === period.id;
                return <button
                  key={period.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => { projectWeeklyCalendar.setWeek(period.week); setProjectWeekFilter("SELECTED"); }}
                  className={cn(
                    "flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                    isSelected ? "border-[#0876CD] bg-[#EEF3FF] text-[#0876CD]" : "border-text-tertiary bg-white text-text-secondary hover:bg-gray-50",
                  )}
                >
                  <span>Weekly {period.week}</span>
                  <span className="text-2xs opacity-75">({formatDate(period.start)} – {formatDate(period.end)})</span>
                  <span className={cn("rounded-full px-1.5 py-0.5 text-2xs font-bold", isSelected ? "bg-[#0876CD] text-white" : "bg-black/5")}>{projectWeekCounts[period.week] ?? 0}</span>
                </button>;
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter pipeline proyek">
            {([
              { key: "ALL", label: "Semua Proyek", count: pipelineCounts.all },
              { key: "PRE_PITCHING", label: "Belum Pitching", count: pipelineCounts.prePitching },
              { key: "PITCHING", label: "Sedang Pitching", count: pipelineCounts.pitching },
              { key: "RUNNING", label: "Proyek Running", count: pipelineCounts.running },
            ] as const).map((view) => (
              <button
                key={view.key}
                type="button"
                aria-pressed={projectPipelineView === view.key}
                onClick={() => setProjectPipelineView(view.key)}
                className={cn(
                  "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                  projectPipelineView === view.key
                    ? "border-[#0876CD] bg-[#EEF3FF] text-[#0876CD]"
                    : "border-text-tertiary bg-white text-text-secondary hover:bg-gray-50 hover:text-text-primary"
                )}
              >
                {view.label}
                <span className="rounded-full bg-black/5 px-1.5 py-0.5 text-2xs">{view.count}</span>
              </button>
            ))}
          </div>
          <p className="text-2xs text-text-secondary">Belum Pitching mencakup Incoming dan Discovery. Sedang Pitching hanya mencakup tahap Pitching. Proyek Running mencakup lifecycle ACTIVE; status operasional seperti ON_HOLD tetap ditampilkan terpisah. Filter ini memakai record proyek yang sama.</p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-3 [&>button]:min-h-9 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:text-left [&>button>svg]:shrink-0">
          {canCreateProject && (
            <button
              onClick={() => setIsCreateProjOpen(true)}
              className="btn-primary py-1.5 px-3 text-xs gap-1.5 whitespace-nowrap bg-[#0876CD] hover:bg-[#203F9C]"
            >
              <Plus size={14} /> Proyek Baru
            </button>
          )}

          {isExecutive && !canUpdateProject && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-[#163D64] border border-blue-200 text-2xs font-bold tracking-tight shadow-2xs">
              Executive Overseer · View Only
            </span>
          )}
          {/* Tombol Target Finansial (Hanya PM/OM/Finance Operasional) */}
          {canUpdateSelectedProject && canViewFinancials && (
            <button
              onClick={() => setIsEditFinancialsOpen(true)}
              className="btn-secondary text-xs gap-1.5 py-1.5 px-3 border border-[#B8C8F5] bg-[#EEF3FF] text-[#0876CD] hover:bg-[#E4ECFF] whitespace-nowrap shadow-xs font-semibold"
            >
              <TrendingUp size={14} /> Target Finansial Proyek
            </button>
          )}

          {/* Tombol Funding Request / Pengajuan Dana (Hanya PM/OM Operasional) */}
          {canUpdateSelectedProject && canViewFinancials && (
            <button
              onClick={() => setIsFundingRequestOpen(true)}
              className="btn-primary text-xs gap-1.5 py-1.5 px-3 bg-[#0876CD] text-white hover:bg-[#203F9C] whitespace-nowrap font-semibold shadow-xs"
            >
              <Wallet size={14} /> Pengajuan Dana
            </button>
          )}

          {canUpdateSelectedProject && (
            <button
              onClick={handleRecalculateHealth}
              className="btn-outline py-1.5 px-3 text-xs gap-1.5 text-[#0876CD] border-[#B8C8F5] hover:bg-[#EEF3FF] whitespace-nowrap"
            >
              <Zap size={14} className="text-amber-500 fill-amber-500" /> Hitung Health (EVM)
            </button>
          )}

          <button
            onClick={() => fetchProjects(true)}
            disabled={refreshing}
            className="btn-ghost py-1.5 px-2.5 text-xs gap-1"
            title="Segarkan data proyek"
          >
            <RefreshCw size={13} className={cn(refreshing && "animate-spin")} />
          </button>

          {selectedAuthority?.can_delete_project && (
            <button
              onClick={handleDeleteProject}
              className="btn-ghost py-1.5 px-2.5 text-xs gap-1 text-red-600 hover:bg-red-50 hover:border-red-200"
              title="Hapus Proyek (Hanya PM)"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
          </div>
        </details>
      </section>

      {selectedProject && pendingWeeklyCount > 0 && allowsProjectManagement && (selectedAuthority?.can_review_weekly_tasks ?? selectedAuthority?.can_manage_weekly_tasks) && (
        <section aria-label="Persetujuan target mingguan" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <ShieldCheck size={19} className="shrink-0 text-[#0876CD]" aria-hidden="true" />
            <p className="text-sm font-semibold text-text-primary"><span className="text-[#0876CD]">{pendingWeeklyCount}</span> target mingguan menunggu persetujuan</p>
          </div>
          <button type="button" onClick={() => {
            navigateProject(selectedProject.id, "TREE");
            setWeeklyReviewRequest((request) => request + 1);
          }} className="btn-primary shrink-0 gap-2 px-3 py-1.5 text-xs">
            <ShieldCheck size={14} /> Tinjau Pengajuan
          </button>
        </section>
      )}

      {/* ── Workspace Navigation ── */}
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white p-1.5 shadow-sm no-scrollbar">
        {(userRole === "staff" && !canManageSelectedProject ? [
          { key: "TREE", label: "Task Terkait Saya", icon: Layers, count: mainTasks.length },
          ...(selectedProject ? [{ key: "RESOURCES", label: "Resource Proyek", icon: FileText, count: totalProjectResourceCount }] : []),
        ] : [
          { key: "TREE", label: "Hierarki Task", icon: Layers, count: mainTasks.length },
          { key: "WORKSPACE", label: "My Workplace", icon: Users, count: allPersonalTasks.length },
          ...(selectedProject ? [{ key: "RESOURCES", label: "Resources", icon: FileText, count: totalProjectResourceCount }] : []),
          { key: "TRANSFERS", label: "Requests", icon: RefreshCw, count: transfers.length },
          { key: "MILESTONES", label: "Milestones", icon: ShieldCheck, count: selectedProject?.milestones?.length },
          ...(canViewFinancials ? [{ key: "FINANCIAL", label: "Financials", icon: DollarSign }] : []),
        ]).map((tab) => (
          <button
            key={tab.key}
            onClick={() => selectedId != null ? navigateProject(selectedId, tab.key) : setActiveTab(tab.key)}
            className={cn(
              "flex items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold transition-all sm:px-4",
              activeTab === tab.key
                ? "bg-[#0876CD] text-white shadow-sm"
                : "text-text-secondary hover:bg-[#EEF3FF] hover:text-[#0876CD]"
            )}
          >
            <tab.icon size={14} />
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className={cn("rounded-full px-1.5 py-0.5 text-2xs", activeTab === tab.key ? "bg-white/20" : "bg-gray-200")}>{tab.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* ── Project Hero Banner & Financial KPIs ── */}
      {selectedProject && (userRole !== "staff" || canManageSelectedProject) && (
        <div className="card relative overflow-hidden rounded-[24px] border-0 bg-[#0876CD] p-5 text-white shadow-card-lg sm:p-6 lg:p-7">
          <div className="relative z-10 flex flex-col justify-between gap-5 md:flex-row md:items-center lg:gap-8">
            <div className="flex min-w-0 max-w-3xl flex-col gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-2xs font-bold px-2 py-0.5 rounded bg-white/20 text-white tracking-wider">
                  {selectedProject.project_code}
                </span>
                  <span className="text-2xs font-bold px-2 py-0.5 rounded bg-white/15 text-white">
                  Lifecycle: {PROJECT_LIFECYCLE_LABELS[currentLifecycleStage]}
                </span>
                <span className="text-2xs font-bold px-2 py-0.5 rounded bg-white/15 text-white">
                  Operasional: {selectedProject.status || "-"}
                </span>
                <CategoryLabel label={(selectedProject as any).source_type} />
                <span className="text-2xs text-white/80 flex items-center gap-1">
                  PM: <b>{selectedProject.pm_name || "Project Manager Assigned"}</b>
                </span>
                <span className="text-2xs font-bold px-2 py-0.5 rounded bg-white/20 text-white">
                  Departemen:{" "}
                  {selectedProject.department_name || projectSupervisor?.department_name
                    ? `${
                        selectedProject.department_code || projectSupervisor?.department_code
                          ? `[${selectedProject.department_code || projectSupervisor?.department_code}] `
                          : ""
                      }${selectedProject.department_name || projectSupervisor?.department_name}${
                        projectSupervisor?.department_id &&
                        (!selectedProject.cost_center_id ||
                          String(selectedProject.cost_center_id) === String(projectSupervisor.department_id))
                          ? " (Relasi SPV)"
                          : ""
                      }`
                    : "Belum Ditempatkan"}
                </span>
                {selectedAuthority?.is_acting_project_manager && (
                  <span className="text-2xs font-bold rounded bg-amber-300 px-2 py-0.5 text-amber-950">
                    Project Supervisor / Acting PM
                  </span>
                )}
              </div>

              <h2 className="break-words text-2xl font-extrabold tracking-tight text-white sm:text-3xl lg:text-[34px]">
                {selectedProject.project_name}
              </h2>
              <p className="text-xs text-white/80 line-clamp-2">
                {selectedProject.description || "Tidak ada catatan deskripsi proyek."}
              </p>
              {isSourceSynchronizedProject && (
                <p className="mt-2 inline-flex items-center rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-2xs font-semibold text-white/90">
                  Data komersial tersinkron dari CRM / Sales Order · hanya dapat diubah dari modul sumber
                </p>
              )}

              <div className="flex items-center gap-4 text-2xs text-white/70 mt-1">
                <span>Mulai: <b>{selectedProject.planned_start_date || "-"}</b></span>
                <span>Target selesai: <b>{selectedProject.planned_end_date || "-"}</b></span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-2xs text-white/80">
                <span className="font-semibold">Vendor / Partner:</span>
                {projectPartiesLoading ? <span>Memuat...</span> : projectParties.length ? projectParties.map((party) => (
                  <span key={`${party.relationship_type}-${party.id}`} className="rounded-full bg-white/15 px-2 py-0.5">
                    {party.display_name || party.legal_name} · {party.relationship_type === "PARTNER" ? "Partner" : "Vendor"}
                  </span>
                )) : <span>Belum ditautkan</span>}
              </div>

              {canAssignProjectDepartment && (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-3 py-2 text-xs text-white">
                  <span className="text-2xs font-bold uppercase tracking-wider text-white/90">
                    Departemen Proyek (PM / GM):
                  </span>
                  <div className="min-w-[240px] text-slate-800">
                    <SearchableSelect
                      disabled={projectDeptSaving}
                      value={String(
                        selectedProject.department_id ||
                          selectedProject.cost_center_id ||
                          projectSupervisor?.department_id ||
                          "",
                      )}
                      onChange={(val) => void handleAssignProjectDepartment(val || null)}
                      placeholder="-- Biarkan NULL / Ikuti Relasi SPV --"
                      emptyOptionLabel="-- Biarkan NULL / Ikuti Relasi SPV --"
                      searchPlaceholder="Cari departemen / divisi..."
                      options={departmentOptions.map((dept) => ({
                        value: String(dept.id),
                        label: `[${dept.unit_type === "DIVISION" ? "DIVISI" : "DEPT"}] ${dept.code} — ${dept.name}`,
                      }))}
                    />
                  </div>
                  {projectDeptSaving && <span className="text-2xs text-white/80">Menyimpan…</span>}
                </div>
              )}
            </div>

            {/* Rollup Progress */}
            <div className="flex w-full flex-col items-stretch gap-2 rounded-2xl bg-white/10 p-4 backdrop-blur-sm md:w-[220px] md:shrink-0">
              <span className="text-2xs font-semibold text-white/80 uppercase tracking-wider">Agregat Progres Proyek</span>
              <div className="text-right text-3xl font-black leading-none text-white sm:text-4xl">{selectedProject.progress}%</div>
              <div className="w-full bg-white/20 h-2 rounded-full overflow-hidden">
                <div className="h-full rounded-full bg-[#8ED8FF] transition-all duration-500" style={{ width: `${selectedProject.progress}%` }} />
              </div>
              {selectedAuthority?.can_manage_wbs ? (
                <button
                  onClick={() => setIsCreateMainTaskOpen(true)}
                  className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-bold text-[#0876CD] shadow-sm transition-all hover:bg-[#EEF3FF]"
                >
                  <Plus size={14} /> Tambah Main Task
                </button>
              ) : (
                <span className="mt-2 text-3xs font-medium text-white/80 bg-white/10 px-2.5 py-1 rounded-lg">
                  Wewenang PM
                </span>
              )}
              {canManageSelectedProject && (
                <button
                  type="button"
                  onClick={openProjectParties}
                  className="w-full rounded-xl border border-white/30 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20"
                >
                  Kelola Vendor / Partner
                </button>
              )}
            </div>
          </div>

        </div>
      )}

      {selectedProject && userRole === "staff" && !canManageSelectedProject && (
        <section className="card rounded-2xl border border-text-tertiary bg-white p-5" aria-labelledby="staff-project-progress-title">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <span className="text-2xs font-bold uppercase tracking-wider text-brand-green">Progress Proyek Terkait</span>
              <h1 id="staff-project-progress-title" className="mt-1 truncate text-lg font-extrabold text-text-primary">
                {selectedProject.project_name}
              </h1>
              <p className="mt-1 text-xs text-text-secondary">
                Hanya progress, task yang ditugaskan kepada Anda, dan timeline pelaksanaan yang ditampilkan.
              </p>
            </div>
            <div className="min-w-[220px] rounded-xl bg-brand-light-green/50 p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-text-secondary">
                <span>Progress</span>
                <strong className="text-lg text-brand-deep-green">{selectedProject.progress}%</strong>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white">
                <div className="h-full rounded-full bg-brand-green transition-all" style={{ width: `${selectedProject.progress}%` }} />
              </div>
            </div>
          </div>
        </section>
      )}

      <details className="group overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 marker:hidden hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0876CD]/30 sm:px-5">
          <span className="min-w-0"><span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-[#0876CD]">Informasi tambahan</span><span className="mt-0.5 block truncate text-sm font-bold text-text-primary">Tahapan, timeline, dan ringkasan proyek</span></span>
          <ChevronDown size={17} className="shrink-0 text-[#0876CD] transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="flex flex-col gap-5 border-t border-gray-100 p-4 sm:p-5">
      {selectedProject && (userRole !== "staff" || canManageSelectedProject) && (
        <section aria-label="Ringkasan proyek" className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <span className="block text-2xs text-text-secondary">Progress Fisik Rollup</span>
            <span className="mt-1 block text-lg font-bold text-text-primary">{selectedProject.progress}%</span>
            <span className="text-2xs text-text-secondary">Agregat WBS</span>
          </div>
          {canViewFinancials ? (
            <>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <span className="block text-2xs text-text-secondary">Total Budget Anggaran</span>
                <span className="mt-1 block text-lg font-bold text-text-primary">{formatRupiah(selectedProject.budget)}</span>
                <span className="text-2xs text-text-secondary">Disetujui</span>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <span className="block text-2xs text-text-secondary">Actual Cost (Riil)</span>
                <span className="mt-1 block text-lg font-bold text-text-primary">{formatRupiah(selectedProject.actual_cost)}</span>
                <span className="text-2xs text-text-secondary">Biaya terpakai</span>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <span className="block text-2xs text-text-secondary">Sisa Budget (Variance)</span>
                <span className="mt-1 block text-lg font-bold text-blue-700">{formatRupiah((selectedProject.budget || 0) - (selectedProject.actual_cost || 0))}</span>
                <span className="text-2xs text-text-secondary">Under Budget</span>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <span className="block text-2xs text-text-secondary">Total Paket Kerja (WBS)</span>
                <span className="mt-1 block text-lg font-bold text-text-primary">{mainTasks.length}</span>
                <span className="text-2xs text-text-secondary">Main Tasks</span>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <span className="block text-2xs text-text-secondary">Tugas Personal Saya</span>
                <span className="mt-1 block text-lg font-bold text-text-primary">{allPersonalTasks.length}</span>
                <span className="text-2xs text-text-secondary">Cross-Project Tasks</span>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <span className="block text-2xs text-text-secondary">Health Proyek</span>
                <span className="mt-1 block text-lg font-bold text-blue-700">{selectedProject.health_score || "NORMAL"}</span>
                <span className="text-2xs text-text-secondary">Status Operasional</span>
              </div>
            </>
          )}
        </section>
      )}
      {selectedProject && selectedAuthority && (projectSupervisor || selectedAuthority.can_delegate_supervisor || selectedAuthority.is_acting_project_manager) && (
        <section className="card rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <span className="text-2xs font-bold uppercase tracking-wider text-amber-700">Project Supervisor (SPV) & Relasi Departemen</span>
              <div className="mt-1 text-sm font-bold text-text-primary">
                {projectSupervisor ? projectSupervisor.full_name : "Belum ditetapkan"}
              </div>
              {projectSupervisor ? (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-2xs text-text-secondary">
                  <span>{projectSupervisor.email} · Acting Project Manager</span>
                  <span className="rounded-md border border-amber-300 bg-amber-100/80 px-2 py-0.5 font-bold text-amber-900">
                    Departemen SPV:{" "}
                    {projectSupervisor.department_name
                      ? `${projectSupervisor.department_code ? `[${projectSupervisor.department_code}] ` : ""}${projectSupervisor.department_name}`
                      : "Belum ditempatkan oleh Company Admin"}
                  </span>
                </div>
              ) : (
                <div className="mt-0.5 text-2xs text-text-secondary">
                  Memilih SPV akan otomatis menarik Departemen yang digunakan pada proyek dan manajemen anggota tim.
                </div>
              )}
            </div>
            {selectedAuthority.can_delegate_supervisor && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="input min-w-[260px] text-xs"
                  value={supervisorCandidateId}
                  onChange={(event) => setSupervisorCandidateId(event.target.value)}
                >
                  <option value="">Pilih Staff / Supervisor (Tarik Departemen)</option>
                  {companyUsers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.full_name} ({member.role_level === "SPV" ? "SPV" : member.role_name || member.role_in_project}) —{" "}
                      {member.department_name
                        ? `[${member.department_code || "DEPT"}] ${member.department_name}`
                        : "Tanpa Departemen (NULL)"}
                    </option>
                  ))}
                </select>
                <button
                  className="btn-primary py-1.5 px-3 text-xs disabled:opacity-50"
                  disabled={!supervisorCandidateId || supervisorSaving}
                  onClick={handleAssignSupervisor}
                >
                  {projectSupervisor ? "Change Supervisor" : "Assign Supervisor"}
                </button>
                {projectSupervisor && (
                  <button
                    className="btn-ghost py-1.5 px-3 text-xs text-red-600 disabled:opacity-50"
                    disabled={supervisorSaving}
                    onClick={handleRevokeSupervisor}
                  >
                    Revoke Supervisor
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── Lifecycle Stage Flow ── */}
      {selectedProject && <div className="card p-4 rounded-2xl flex flex-col gap-3">
        <div className="flex justify-between items-center flex-wrap gap-2">
          <div>
            <h3 className="text-xs font-bold text-text-primary">Project Lifecycle Stage Flow</h3>
            <p className="text-2xs text-text-secondary">Tahap bisnis proyek dari incoming, discovery, pitching, hingga penutupan.</p>
          </div>
          {lifecycleTargets.length > 0 && roleCanAdvanceLifecycle && (
            <button
              onClick={() => {
                const nextStage = getNextProjectLifecycleStage(currentLifecycleStage);
                setLifecycleTargetStage(nextStage || "");
                setLifecycleReason("");
                setLifecyclePoNumber("");
                setIsLifecycleModalOpen(true);
              }}
              className="btn-primary py-1.5 px-3 text-xs gap-1.5 bg-brand-deep-green"
            >
              <Zap size={14} /> Majukan Stage Lifecycle
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 mt-1">
          {LIFECYCLE_FLOW_STAGES.map((stage, idx) => {
            const isPassed = currentStepIdx > idx;
            const isCurrent = currentStepIdx === idx;
            return (
              <div
                key={stage}
                className={cn(
                  "p-3 rounded-xl border transition-all flex flex-col justify-between min-h-[72px]",
                  isCurrent ? "bg-brand-light-green/80 border-brand-green shadow-sm" :
                  isPassed ? "bg-brand-light-green/60 border-brand-primary-soft text-brand-deep-green" :
                  "bg-gray-50 border-gray-100 text-gray-400 opacity-60"
                )}
              >
                <div>
                  <span className="text-3xs font-extrabold uppercase tracking-wider block opacity-75">STEP {idx + 1}</span>
                  <span className="text-xs font-bold block mt-0.5">{PROJECT_LIFECYCLE_LABELS[stage]}</span>
                </div>
                <span className="text-2xs opacity-75 mt-1 block truncate">{LIFECYCLE_DESCRIPTIONS[stage]}</span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2 text-2xs text-text-secondary">
          <span>Tahap lifecycle saat ini: <strong className="text-text-primary">{PROJECT_LIFECYCLE_LABELS[currentLifecycleStage]}</strong></span>
          <span className={cn("rounded-full px-2.5 py-1 font-semibold", String(selectedProject.status || "").toUpperCase() === "ON_HOLD" ? "bg-amber-50 text-amber-800" : "bg-gray-100 text-gray-700")}>
            Status operasional: {selectedProject.status || "-"}
          </span>
          {currentLifecycleStage === "LOST" && <span className="rounded-full bg-red-50 px-2.5 py-1 font-semibold text-red-700">Proyek Lost</span>}
        </div>
      </div>}

      {/* ── Visual Analytics & Executive Control Widgets (1:1 Figma Design) ── */}
      <div className="flex flex-col gap-6 w-full">
        {/* Widget 1: Timeline Gantt (W1-W8 Full Width Live Project Data) */}
        <ProjectTimelineGantt
          projectName={selectedProject?.project_name}
          tasks={realGanttTasks}
        />

        {/* Widget 3: Project List & Milestone Stepper (Full Width Live Project Data) */}
        {(userRole !== "staff" || isActingProjectManager) && <ProjectMilestoneCard
          selectedProjectId={selectedId ?? ""}
          onSelectProject={(id) => navigateProject(id)}
          milestones={realMilestones}
          projects={projects.map((p) => ({
            id: String(p.id),
            name: p.project_name || (p as any).name || `Proyek #${p.id}`,
            code: p.project_code || (p as any).code,
            lifecycle_status: p.lifecycle_status,
            status: p.status,
          }))}
        />}
      </div>
        </div>
      </details>

      {/* ══════════════════════════════════════════════════════════════
          TAB 1: HIERARKI TASK (FULL 3-TIER WBS TREE BREAKDOWN)
         ══════════════════════════════════════════════════════════════ */}
      {activeTab === "TREE" && (
        <ProjectWbsTree
          key={`${selectedProject?.id ?? ""}:${weeklyReviewRequest}`}
          mainTasks={mainTasks}
          focusWeeklyId={requestedWeeklyId}
          isPM={isPM}
          canManageWbs={allowsProjectManagement && Boolean(selectedAuthority?.can_manage_wbs)}
          canAssignTeam={allowsProjectManagement && Boolean(selectedAuthority?.can_assign_team)}
          canManageWeeklyTasks={allowsProjectManagement && Boolean(selectedAuthority?.can_manage_weekly_tasks)}
          canReviewWeeklyTasks={allowsProjectManagement && Boolean(selectedAuthority?.can_review_weekly_tasks ?? selectedAuthority?.can_manage_weekly_tasks)}
          onReviewWeeklyTask={async (weeklyId, decision) => {
            try {
              await reviewWeeklyTask(weeklyId, decision);
              toast.success(decision === "APPROVE" ? "Weekly Task disetujui." : "Weekly Task ditolak.");
              await fetchProjects(true);
            } catch (error) { toast.error(getApiErrorDetail(error, "Gagal mereview Weekly Task.")); }
          }}
          currentUserId={String(user?.id || "")}
          userRole={userRole}
          onCreateMainTaskClick={() => setIsCreateMainTaskOpen(true)}
          onAssignClick={(main) => openAssignModal(main)}
          onRemoveAssignment={async (main, assignmentId) => {
            try {
              await removeTaskAssignment(assignmentId);
              toast.success("Penugasan dihapus");
              await fetchProjects(true);
            } catch (error) {
              toast.error(getApiErrorDetail(error, "Gagal menghapus penugasan."));
            }
          }}
          onCreateWeeklyClick={(main) => {
            setActiveMainTask(main);
            const defaultAssigneeId = selectedAuthority?.can_manage_weekly_tasks
              ? main.assignments?.[0]?.assignee || main.assignments?.[0]?.assignee_id || ""
              : user?.id || "";
            const suggestedPeriod = creationWeeklyPeriod();
            setWeeklyForm({
              week_number: String((main.weekly_tasks || main.weekly_plans || []).length + 1),
              target_description: "",
              start_date: suggestedPeriod.start,
              end_date: suggestedPeriod.end,
              assignee_id: String(defaultAssigneeId)
            });
            setIsCreateWeeklyOpen(true);
          }}
          onDeleteMainTask={async (mainId, name) => {
            const mainTask = (selectedProject?.main_tasks || []).find(
              (item) => String(item.id) === String(mainId),
            );
            const weeklyTaskCount = (mainTask?.weekly_tasks || mainTask?.weekly_plans || []).length;
            const assignmentCount = (mainTask?.assignments || []).length;
            if (weeklyTaskCount > 0 || assignmentCount > 0) {
              toast.error(
                `Main Task masih memiliki ${weeklyTaskCount} Weekly Task dan ${assignmentCount} assignment. Hapus relasi tersebut terlebih dahulu.`,
              );
              return;
            }
            if (!await showConfirm(`Hapus Main Task "${name}"? Tindakan ini tidak dapat dibatalkan.`)) return;
            try {
              await deleteMainTask(mainId);
              toast.success("Main Task dihapus");
            } catch (error: any) {
              if (error?.response?.status === 404) {
                toast.error("Main Task sudah tidak tersedia. Data proyek sedang disegarkan.");
              } else {
                toast.error(getApiErrorDetail(error, "Main Task tidak dapat dihapus."));
              }
            } finally {
              await fetchProjects(true);
            }
          }}
          onCreateDailyClick={(weekly) => {
            setActiveWeeklyTask(weekly);
            setDailyForm({
              title: "",
              time_slot: "09.00 - 12.00",
              planned_date: localDateKey(),
              output_target: "",
              output_result: "",
              notes: "",
              status: "IN_PROGRESS"
            });
            setIsCreateDailyOpen(true);
          }}
          onDeleteWeeklyTask={async (weeklyId, weekNum) => {
            const weeklyTask = (selectedProject?.main_tasks || [])
              .flatMap((main) => main.weekly_tasks || main.weekly_plans || [])
              .find((item) => String(item.id) === String(weeklyId));
            const dailyTaskCount = (weeklyTask?.daily_tasks || []).length;
            if (dailyTaskCount > 0) {
              toast.error(
                `Weekly Task masih memiliki ${dailyTaskCount} Daily Task. Hapus Daily Task terlebih dahulu.`,
              );
              return;
            }
            if (!await showConfirm(`Hapus Target Mingguan #${weekNum}? Tindakan ini tidak dapat dibatalkan.`)) return;
            try {
              await deleteWeeklyTask(weeklyId);
              toast.success("Weekly Task dihapus");
            } catch (error: any) {
              if (error?.response?.status === 404) {
                toast.error("Weekly Task sudah tidak tersedia. Data proyek sedang disegarkan.");
              } else {
                toast.error(getApiErrorDetail(error, "Weekly Task tidak dapat dihapus."));
              }
            } finally {
              await fetchProjects(true);
            }
          }}
          onToggleDailyStatus={(daily, canManage) => handleQuickToggleDaily(daily, canManage)}
          onEditDailyClick={(daily) => {
            setActiveDailyTask(daily);
            setEditDailyForm({
              title: daily.title || daily.activity_input || "",
              planned_date: daily.planned_date?.slice(0, 10) || "",
              time_slot: daily.time_slot || "",
              status: daily.status,
              progress: daily.progress || 0,
              output_target: daily.output_target || "",
              output_result: daily.output_result || "",
              notes: daily.notes || "",
              is_blocked: !!daily.is_blocked,
              block_reason: daily.block_reason || ""
            });
            setIsEditDailyOpen(true);
          }}
          onTransferDailyClick={(daily) => {
            setActiveDailyTask(daily);
            setTransferTargetUserId("");
            setIsTransferModalOpen(true);
          }}
          onDeleteDailyTask={async (dailyId, title) => {
            if (!await showConfirm(`Hapus aktivitas "${title}"? Tindakan ini tidak dapat dibatalkan.`)) return;
            try {
              await deleteDailyTask(dailyId);
              toast.success("Aktivitas harian dihapus");
            } catch (error: any) {
              if (error?.response?.status === 404) {
                toast.error("Daily Task sudah tidak tersedia. Data proyek sedang disegarkan.");
              } else {
                toast.error(getApiErrorDetail(error, "Daily Task tidak dapat dihapus."));
              }
            } finally {
              await fetchProjects(true);
            }
          }}
        />
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB 2: WORKSPACE PERSONAL SAYA
         ══════════════════════════════════════════════════════════════ */}
      {activeTab === "WORKSPACE" && (
        <div className="flex flex-col gap-4">

          {/* Timesheet Stopwatch Header */}
          <div className="card p-5 rounded-2xl bg-white border border-text-tertiary">
            <div className="flex justify-between items-center flex-wrap gap-3">
              <div>
                <h3 className="text-sm font-bold text-text-primary flex items-center gap-2">
                  <Clock size={18} className="text-brand-green" /> Stopwatch & Timesheet Harian
                </h3>
                <p className="text-xs text-text-secondary mt-0.5">
                  Merekam waktu sesi pengerjaan tugas riil untuk disinkronkan ke timesheet.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-2xl font-mono font-black text-brand-deep-green px-3 py-1 bg-gray-50 rounded-xl border">
                  {Math.floor(timerSeconds / 60).toString().padStart(2, "0")}:
                  {(timerSeconds % 60).toString().padStart(2, "0")}
                </div>

                {timerDailyId ? (
                  <button
                    onClick={() => {
                      toast.success(`Waktu tercatat: ${Math.round(timerSeconds / 60)} menit tersimpan ke Timesheet!`);
                      setTimerDailyId(null);
                    }}
                    className="btn-primary py-1.5 px-3 text-xs gap-1.5 bg-red-600 hover:bg-red-700"
                  >
                    Hentikan stopwatch
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setTimerDailyId("active");
                      toast("Stopwatch aktif.");
                    }}
                    className="btn-primary py-1.5 px-3 text-xs gap-1.5 bg-brand-deep-green"
                  >
                    <Play size={13} /> Mulai Stopwatch
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Search and Filters for Personal Tasks */}
          <div className="card p-4 rounded-2xl bg-white border border-text-tertiary flex items-center justify-between flex-wrap gap-3">
            <TableSearchBar
              query={personalSearch}
              onQueryChange={(val) => {
                setPersonalSearch(val);
                setPersonalPage(1);
              }}
              onSearchSubmit={() => setPersonalPage(1)}
              onReset={() => {
                setPersonalSearch("");
                setPersonalPage(1);
              }}
              placeholder="Cari dalam semua task harian saya…"
              totalItems={allPersonalTasks.length}
              filteredCount={filteredPersonalTasks.length}
            />

            <div className="flex items-center gap-1.5 overflow-x-auto">
              {[
                { id: "ALL", label: `Semua (${allPersonalTasks.length})` },
                { id: "ACTIVE", label: "Aktif / Berjalan" },
                { id: "COMPLETED", label: "Selesai" },
                { id: "BLOCKED", label: "Terkendala" },
              ].map(f => (
                <button
                  key={f.id}
                  onClick={() => setPersonalFilter(f.id)}
                  className={cn(
                    "px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap transition-all",
                    personalFilter === f.id
                      ? "bg-brand-deep-green text-white shadow-xs"
                      : "bg-gray-100 text-text-secondary hover:bg-gray-200"
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Master Table of All Personal Tasks Across Projects */}
          <div className="card rounded-2xl border border-text-tertiary bg-white overflow-hidden">
            {filteredPersonalTasks.length === 0 ? (
              <div className="p-12 text-center text-xs text-text-secondary">
                Tidak ada aktivitas harian yang sesuai filter saat ini.
              </div>
            ) : (
              <>
              <div className="table-scroll-wrapper">
                <table className="w-full data-table text-xs text-left min-w-[640px]">
                  <thead>
                    <tr className="bg-gray-50 text-text-secondary text-2xs uppercase tracking-wider">
                      <th className="py-2.5 px-3.5 font-bold">Proyek & WBS Paket</th>
                      <th className="py-2.5 px-3.5 font-bold">Tanggal & Waktu</th>
                      <th className="py-2.5 px-3.5 font-bold">Aktivitas / Task</th>
                      <th className="py-2.5 px-3.5 font-bold">Output Hasil</th>
                      <th className="py-2.5 px-3.5 font-bold">Status</th>
                      <th className="py-2.5 px-3.5 font-bold text-right">Aksi Cepat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPersonalTasks
                      .slice((personalPage - 1) * personalPageSize, personalPage * personalPageSize)
                      .map(({ projectName, projectCode, mainTaskName, weekNumber, daily }) => {
                      const isDone = daily.status === "COMPLETED" || daily.status === "DONE";
                      const isBlocked = daily.is_blocked || daily.status === "BLOCKED";
                      const isDailyOwner = String(daily.owner_id || (daily as any).owner || "") === String(user?.id);

                      return (
                        <tr key={daily.id} className={cn("hover:bg-brand-light-green/20 border-b border-gray-100", isBlocked && "bg-red-50/50")}>
                          <td className="py-3 px-3.5 align-top">
                            <span className="text-2xs font-extrabold px-1.5 py-0.5 rounded bg-brand-light-green text-brand-deep-green mr-1.5">
                              {projectCode}
                            </span>
                            <strong className="text-xs text-text-primary block mt-0.5">{projectName}</strong>
                            <span className="text-2xs text-text-secondary block mt-0.5">
                              {mainTaskName} &bull; <b className="text-indigo-600">W#{weekNumber}</b>
                            </span>
                          </td>

                          <td className="py-3 px-3.5 align-top whitespace-nowrap font-medium text-text-primary">
                            <div>{daily.planned_date}</div>
                            <span className="text-2xs text-text-secondary">{daily.time_slot}</span>
                          </td>

                          <td className="py-3 px-3.5 align-top max-w-[260px]">
                            <div className="flex items-start gap-2">
                              <button
                                onClick={() => handleQuickToggleDaily(daily, isDailyOwner)}
                                disabled={!isDailyOwner}
                                className={cn(
                                  "w-4 h-4 rounded mt-0.5 flex items-center justify-center border transition-all flex-shrink-0",
                                  !isDailyOwner && "cursor-not-allowed opacity-40 bg-gray-100",
                                  isDone ? "bg-brand-green border-brand-green text-white" : "border-gray-300 hover:border-brand-green"
                                )}
                                title={!isDailyOwner ? "Hanya pemilik task yang dapat memperbarui progres" : (isDone ? "Tandai belum selesai" : "Tandai selesai")}
                              >
                                {isDone && <Check size={11} strokeWidth={3} />}
                              </button>
                              <div>
                                <strong className={cn("text-xs font-bold block text-text-primary", isDone && "line-through text-text-secondary")}>
                                  {daily.title || daily.activity_input}
                                </strong>
                                {daily.notes && (
                                  <span className="text-2xs text-text-secondary block mt-0.5 italic">{daily.notes}</span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3.5 align-top max-w-[200px] text-brand-deep-green">
                            {daily.output_result || <span className="text-text-secondary italic text-2xs">-</span>}
                          </td>

                          <td className="py-3 px-3.5 align-top whitespace-nowrap">
                            <span className={cn(
                              "badge text-2xs font-bold",
                              isDone ? "badge-success" : isBlocked ? "badge-danger" : "badge-info"
                            )}>
                              {daily.status} ({daily.progress}%)
                            </span>
                          </td>

                          <td className="py-3 px-3.5 align-top text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {isDailyOwner && (
                                <button
                                  onClick={() => {
                                    setActiveDailyTask(daily);
                                    setEditDailyForm({
                                      title: daily.title || daily.activity_input || "",
                                      planned_date: daily.planned_date?.slice(0, 10) || "",
                                      time_slot: daily.time_slot || "",
                                      status: daily.status,
                                      progress: daily.progress || 0,
                                      output_target: daily.output_target || "",
                                      output_result: daily.output_result || "",
                                      notes: daily.notes || "",
                                      is_blocked: !!daily.is_blocked,
                                      block_reason: daily.block_reason || ""
                                    });
                                    setIsEditDailyOpen(true);
                                  }}
                                  className="btn-outline py-0.5 px-2 text-2xs gap-1 text-indigo-600 border-indigo-200 hover:bg-indigo-50"
                                >
                                  <Edit size={11} /> Update
                                </button>
                              )}

                              {(isDailyOwner || selectedAuthority?.can_direct_reassign) && (
                                <button
                                  onClick={() => {
                                    setActiveDailyTask(daily);
                                    setTransferTargetUserId("");
                                    setIsTransferModalOpen(true);
                                  }}
                                  className="p-1 rounded text-amber-600 hover:bg-amber-50"
                                  title={selectedAuthority?.can_direct_reassign ? "Alihkan Task" : "Ajukan Alih Tugas"}
                                >
                                  <RefreshCw size={12} />
                                </button>
                              )}
                              {isDailyOwner && <button type="button" onClick={async () => {
                                if (!await showConfirm(`Hapus Daily Task "${daily.title || daily.activity_input}"?`)) return;
                                try { await deleteDailyTask(daily.id); toast.success("Daily Task dihapus."); await fetchProjects(true); }
                                catch (error) { toast.error(getApiErrorDetail(error, "Gagal menghapus Daily Task.")); }
                              }} className="p-1 rounded text-text-secondary hover:text-red-600" title="Hapus Daily Task"><Trash2 size={12} /></button>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="px-4 pb-3">
                <TablePagination
                  page={Math.min(personalPage, Math.max(1, Math.ceil(filteredPersonalTasks.length / personalPageSize)))}
                  totalPages={Math.max(1, Math.ceil(filteredPersonalTasks.length / personalPageSize))}
                  pageSize={personalPageSize}
                  totalItems={filteredPersonalTasks.length}
                  onPageChange={setPersonalPage}
                  onPageSizeChange={(size) => {
                    setPersonalPageSize(size);
                    setPersonalPage(1);
                  }}
                />
              </div>
              </>
            )}
          </div>

        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB 3: TRANSFER REQUESTS
         ══════════════════════════════════════════════════════════════ */}
      {activeTab === "TRANSFERS" && (
        <div className="card p-5 rounded-2xl bg-white border border-text-tertiary flex flex-col gap-3">
          <h3 className="text-sm font-bold text-text-primary flex items-center gap-2">
            <RefreshCw size={16} className="text-amber-500" /> Permohonan Alih Tugas (Task Delegation)
          </h3>
          <p className="text-xs text-text-secondary">Daftar permohonan pemindahan penugasan antar anggota tim.</p>

          {transfers.length === 0 ? (
            <div className="p-8 text-center text-xs text-text-secondary">
              Tidak ada permohonan alih tugas yang pending saat ini.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {transfers.map((tr) => (
                <div key={tr.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <strong className="text-xs text-text-primary block">{tr.task_title || "Task Transfer"}</strong>
                    <span className="text-2xs text-text-secondary">Alasan: {tr.reason || "Beban kerja tinggi / kendala teknis"}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedAuthority?.can_review_task_transfer && tr.status === "PENDING" ? (
                      <>
                        <button
                          onClick={async () => {
                            try {
                              await approveTransfer(tr.id);
                              toast.success("Transfer tugas disetujui!");
                              await fetchProjects(true);
                            } catch (error) {
                              toast.error(getApiErrorDetail(error, "Alih tugas belum dapat disetujui. Periksa hak akses dan status terbaru."));
                            }
                          }}
                          className="btn-primary py-1 px-3 text-xs bg-brand-green"
                        >
                          Setujui
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              await rejectTransfer(tr.id);
                              toast.success("Transfer tugas ditolak");
                              await fetchProjects(true);
                            } catch (error) {
                              toast.error(getApiErrorDetail(error, "Alih tugas belum dapat ditolak. Periksa hak akses dan status terbaru."));
                            }
                          }}
                          className="btn-ghost py-1 px-3 text-xs text-red-600"
                        >
                          Tolak
                        </button>
                      </>
                    ) : (
                      <span className="badge text-2xs">{tr.status}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB 4: MILESTONES & GATES
         ══════════════════════════════════════════════════════════════ */}
      {activeTab === "MILESTONES" && (
        <div className="card p-5 rounded-2xl bg-white border border-text-tertiary flex flex-col gap-4">
          <div className="flex justify-between items-center">
            <div>
              <h3 className="text-sm font-bold text-text-primary">Daftar Milestone Proyek Aktif</h3>
              <p className="text-2xs text-text-secondary">Pencapaian target termin dan verifikasi mutu proyek terpilih.</p>
            </div>
            {selectedAuthority?.can_manage_milestones && (
              <button
                onClick={() => setIsMilestoneModalOpen(true)}
                className="btn-primary py-1.5 px-3 text-xs gap-1.5"
              >
                <Plus size={14} /> Tambah Milestone
              </button>
            )}
          </div>

          <div className="divide-y divide-gray-100">
            {(!selectedProject?.milestones || selectedProject.milestones.length === 0) ? (
              <div className="p-8 text-center text-xs text-text-secondary">
                Belum ada milestone tercatat pada proyek ini.
              </div>
            ) : (
              selectedProject.milestones.map((m) => (
                <div key={m.id} className="py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 size={16} className={cn(m.is_passed ? "text-brand-green" : "text-gray-300")} />
                    <div>
                      <strong className="text-xs text-text-primary block">{m.name}</strong>
                      <span className="text-2xs text-text-secondary">Target: {m.target_date || "-"}</span>
                    </div>
                  </div>
                  <span className={cn("badge text-2xs", m.is_passed ? "badge-success" : "badge-info")}>
                    {m.status || (m.is_passed ? "PASSED" : "PENDING")}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB 5: FINANCIAL & COSTING, LABA RUGI, REVENUE, BUDGETING
         ══════════════════════════════════════════════════════════════ */}
      {activeTab === "FINANCIAL" && (
        <div className="flex flex-col gap-5">
          <div className="card rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-extrabold tracking-wide text-slate-900">
                    <DollarSign size={18} className="text-[#163D64]" /> Analisis Laba Rugi (P&L) & Realisasi Finansial Proyek
                  </h3>
                  <span className={cn(
                    "badge text-2xs font-extrabold px-2 py-0.5 rounded-full",
                    financialPerformance?.financial_health_status === "PROFITABLE" ? "bg-blue-50 text-blue-700 border border-blue-200" :
                    financialPerformance?.financial_health_status === "AT_RISK" ? "bg-amber-50 text-amber-700 border border-amber-200" :
                    "bg-red-50 text-red-700 border border-red-200"
                  )}>
                    {financialPerformance?.financial_health_status || "ANALYZING"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Perhitungan real-time pendapatan kontrak, progres penagihan, beban biaya aktual terpakai, dan sisa margin keuntungan.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {isPM && (
                  <button
                    onClick={() => setIsEditFinancialsOpen(true)}
                    className="btn-outline gap-1.5 border-[#BAE6FD] px-3 py-1 text-xs text-[#163D64] hover:bg-[#E7F2FF]"
                  >
                    <Edit size={12} /> Edit Target Finansial & Budget
                  </button>
                )}
                <button
                  onClick={() => setIsFundingRequestOpen(true)}
                  className="btn-primary gap-1.5 bg-[#163D64] px-3 py-1 text-xs font-bold hover:bg-[#203D91]"
                >
                  <Plus size={12} /> + Ajukan Permintaan Dana (Budgeting)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <span className="block text-xs font-medium text-slate-600">Target Revenue (Nilai Kontrak)</span>
                <span className="mt-1 block text-base font-extrabold text-slate-900">
                  {formatRupiah(Number(financialPerformance?.expected_revenue ?? selectedProject?.contract_amount ?? 0))}
                </span>
                <span className="mt-1 block text-2xs font-medium text-[#163D64]">
                  Invoiced: {formatRupiah(Number(financialPerformance?.invoiced_revenue ?? 0))}
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <span className="block text-xs font-medium text-slate-600">Total Anggaran (Budget Baseline)</span>
                <span className="mt-1 block text-base font-extrabold text-slate-900">
                  {formatRupiah(Number(financialPerformance?.planned_budget ?? selectedProject?.budget_amount ?? selectedProject?.budget ?? 0))}
                </span>
                <span className="mt-1 block text-2xs font-medium text-cyan-700">
                  Utilisasi: {financialPerformance?.budget_utilization_percent ?? 0}%
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <span className="block text-xs font-medium text-slate-600">Actual Cost (Biaya Riil Terpakai)</span>
                <span className="mt-1 block text-base font-extrabold text-amber-700">
                  {formatRupiah(Number(financialPerformance?.actual_cost ?? selectedProject?.actual_cost ?? 0))}
                </span>
                <span className="mt-1 block text-2xs text-slate-500">
                  Tenaga Kerja, Material & Alat
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <span className="block text-xs font-medium text-slate-600">Proyeksi Laba Bersih (Gross Margin)</span>
                <span className={cn(
                  "mt-1 block text-base font-extrabold",
                  Number(financialPerformance?.actual_gross_profit ?? 0) >= 0 ? "text-blue-700" : "text-red-600"
                )}>
                  {formatRupiah(Number(financialPerformance?.actual_gross_profit ?? 0))}
                </span>
                <span className="mt-1 block text-2xs text-slate-600">
                  Margin: <b>{financialPerformance?.actual_margin_percent ?? 0}%</b> (Target: {financialPerformance?.target_margin_percent ?? 0}%)
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="card p-4 rounded-2xl border border-text-tertiary bg-white shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <div>
                  <h3 className="text-xs font-bold text-text-primary">Permintaan Dana Proyek</h3>
                  <span className="text-3xs text-text-secondary">Funding / Budgeting Request ke Finance</span>
                </div>
                <button onClick={() => setIsFundingRequestOpen(true)} className="btn-primary py-0.5 px-2 text-2xs gap-1">
                  <Plus size={11} /> Ajukan
                </button>
              </div>
              <div className="divide-y divide-gray-100 max-h-[320px] overflow-y-auto">
                {fundingRequestsList.length === 0 ? (
                  <div className="p-6 text-center text-2xs text-text-secondary">Belum ada pengajuan dana operasional.</div>
                ) : (
                  fundingRequestsList.map((f: any) => (
                    <div key={f.id} className="py-2.5 flex justify-between items-start text-xs">
                      <div>
                        <span className="font-bold text-text-primary block">{f.description || f.purpose || "Permintaan Anggaran"}</span>
                        <div className="mt-1 flex flex-wrap items-center gap-2"><CategoryLabel label={f.expense_type || f.category || "OPERATIONAL"} /><span className="text-2xs text-text-secondary">{f.expense_date || f.created_at || "-"}</span><span className="font-mono text-[9px] text-text-secondary" title={f.id}>{f.request_number || f.id}</span></div>
                      </div>
                      <div className="text-right">
                        <strong className="text-brand-deep-green block">{formatRupiah(Number(f.amount))}</strong>
                        <span className={cn("badge text-3xs font-bold", f.status === "APPROVED" || f.status === "DISBURSED" ? "badge-success" : "badge-info")}>
                          {f.status || "SUBMITTED"}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card p-4 rounded-2xl border border-text-tertiary bg-white shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <div>
                  <h3 className="text-xs font-bold text-text-primary">Catatan Biaya Riil (Actual Cost)</h3>
                  <span className="text-3xs text-text-secondary">Pengeluaran & Belanja Lapangan</span>
                </div>
                <span className="text-3xs text-text-secondary">Dicatat melalui modul Finance</span>
              </div>
              <div className="divide-y divide-gray-100 max-h-[320px] overflow-y-auto">
                {(!selectedProject?.cost_entries || selectedProject.cost_entries.length === 0) ? (
                  <div className="p-6 text-center text-2xs text-text-secondary">Belum ada pengeluaran biaya tercatat.</div>
                ) : (
                  selectedProject.cost_entries.map(c => (
                    <div key={c.id} className="py-2.5 flex justify-between items-center text-xs">
                      <div>
                        <span className="font-bold text-text-primary block">{c.description || c.category}</span>
                        <div className="mt-1"><CategoryLabel label={c.category} /></div>
                      </div>
                      <strong className="text-brand-deep-green">{formatRupiah(Number(c.amount))}</strong>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card p-4 rounded-2xl border border-text-tertiary bg-white shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <div>
                  <h3 className="text-xs font-bold text-text-primary">Billing & Termin Invoice</h3>
                  <span className="text-3xs text-text-secondary">Klaim Pembayaran Customer</span>
                </div>
                <span className="text-3xs text-text-secondary">Diajukan melalui modul Finance</span>
              </div>
              <div className="divide-y divide-gray-100 max-h-[320px] overflow-y-auto">
                {(!selectedProject?.billing_proposals || selectedProject.billing_proposals.length === 0) ? (
                  <div className="p-6 text-center text-2xs text-text-secondary">Belum ada billing termin tercatat.</div>
                ) : (
                  selectedProject.billing_proposals.map(b => (
                    <div key={b.id} className="py-2.5 flex justify-between items-center text-xs">
                      <div>
                        <span className="font-bold text-text-primary block">{b.description || "Proposal Termin"}</span>
                        <span className="text-2xs text-text-secondary">Milestone: {b.milestone_percentage || 0}%</span>
                      </div>
                      <strong className="text-brand-deep-green">{formatRupiah(Number(b.amount))}</strong>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === "RESOURCES" && selectedProject && (
        <section className="card rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-text-primary flex items-center gap-2"><FileText size={17} /> Resource Proyek</h3>
              <p className="mt-1 text-xs text-text-secondary">Dokumen dan tautan yang disimpan khusus untuk {selectedProject.project_name || selectedProject.name || "proyek ini"}.</p>
            </div>
            <span className="rounded-full bg-gray-100 px-2.5 py-1 text-2xs font-bold text-text-secondary">{totalProjectResourceCount} resource</span>
          </div>
          <p className="-mt-2 text-2xs text-text-secondary">Tautan pada deskripsi, target, dan output Main Task, Weekly Task, serta Daily Task akan muncul otomatis di sini.</p>

          {canAddProjectResource && (
            <div className="rounded-xl border border-text-tertiary bg-gray-50/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-text-primary">Tambahkan dokumen atau tautan</div>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-2xs font-bold">
                  <button
                    type="button"
                    onClick={() => setResourceInputMode("FILE")}
                    className={cn(
                      "rounded-md px-3 py-1 transition",
                      resourceInputMode === "FILE" ? "bg-[#163D64] text-white" : "text-slate-600 hover:text-[#0876CD]"
                    )}
                  >
                    Upload File
                  </button>
                  <button
                    type="button"
                    onClick={() => setResourceInputMode("URL")}
                    className={cn(
                      "rounded-md px-3 py-1 transition",
                      resourceInputMode === "URL" ? "bg-[#163D64] text-white" : "text-slate-600 hover:text-[#0876CD]"
                    )}
                  >
                    Tautan URL
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <input
                  className="input text-xs"
                  placeholder={resourceInputMode === "FILE" ? "Nama dokumen (opsional, default nama file)" : "Nama dokumen *"}
                  value={resourceForm.name}
                  onChange={(event) => setResourceForm((value) => ({ ...value, name: event.target.value }))}
                />
                <select className="input text-xs" value={resourceForm.category} onChange={(event) => setResourceForm((value) => ({ ...value, category: event.target.value }))}>
                  <option value="DOCUMENT">Dokumen</option>
                  <option value="CONTRACT">Kontrak</option>
                  <option value="DESIGN">Desain / Teknis</option>
                  <option value="REPORT">Laporan</option>
                  <option value="OTHER">Lainnya</option>
                </select>
                {resourceInputMode === "FILE" ? (
                  <label className="md:col-span-2 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#0876CD]/50 bg-white px-4 py-4 text-center transition hover:bg-blue-50/40">
                    <input
                      type="file"
                      className="hidden"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.png,.jpg,.jpeg,.webp,.zip,.rar"
                      onChange={(event) => {
                        const file = event.target.files?.[0] || null;
                        setResourceUploadFile(file);
                        if (file && !resourceForm.name.trim()) {
                          setResourceForm((prev) => ({ ...prev, name: file.name }));
                        }
                      }}
                    />
                    <span className="text-xs font-semibold text-[#163D64]">
                      {resourceUploadFile
                        ? `${resourceUploadFile.name} (${(resourceUploadFile.size / 1024).toFixed(1)} KB)`
                        : "Klik untuk memilih file dokumen (PDF, Office, Gambar, ZIP — maks. 200 MB)"}
                    </span>
                    <span className="mt-1 text-3xs text-text-secondary">
                      {resourceUploadFile ? "Klik lagi untuk mengganti file" : "File disimpan aman & hanya dapat diakses anggota proyek ini."}
                    </span>
                  </label>
                ) : (
                  <input className="input text-xs md:col-span-2" type="url" placeholder="URL dokumen (Drive, SharePoint, atau tautan HTTPS) *" value={resourceForm.url} onChange={(event) => setResourceForm((value) => ({ ...value, url: event.target.value }))} />
                )}
                <textarea className="input text-xs md:col-span-2" rows={2} placeholder="Keterangan (opsional)" value={resourceForm.description} onChange={(event) => setResourceForm((value) => ({ ...value, description: event.target.value }))} />
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  disabled={
                    resourceSaving ||
                    (resourceInputMode === "FILE"
                      ? !resourceUploadFile
                      : !resourceForm.name.trim() || !resourceForm.url.trim())
                  }
                  onClick={handleCreateProjectResource}
                  className="btn-primary py-2 px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {resourceSaving ? "Menyimpan..." : resourceInputMode === "FILE" ? "Upload File Resource" : "Tambahkan Resource"}
                </button>
              </div>
            </div>
          )}

          {!resourceLoading && totalProjectResourceCount > 0 && (
            <div className="flex flex-col gap-3 rounded-xl border border-text-tertiary bg-slate-50/70 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Klasifikasi Resource Proyek">
                  {[
                    { id: "ALL", label: "Semua" },
                    { id: "DOCUMENT", label: "Dokumen" },
                    { id: "CONTRACT", label: "Kontrak" },
                    { id: "DESIGN", label: "Desain / Teknis" },
                    { id: "REPORT", label: "Laporan" },
                    { id: "OTHER", label: "Lainnya" },
                    { id: "AUTO_TASK", label: "Otomatis dari Task" },
                  ].map((tab) => {
                    const count = resourceCategoryCounts[tab.id] ?? 0;
                    const isActive = resourceCategoryFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => {
                          setResourceCategoryFilter(tab.id);
                          setResourcePage(1);
                        }}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all",
                          isActive
                            ? "bg-[#163D64] text-white shadow-xs"
                            : "border border-slate-200 bg-white text-slate-600 hover:border-[#0876CD]/40 hover:bg-blue-50/60 hover:text-[#0876CD]"
                        )}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                            isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                          )}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <TableSearchBar
                  query={resourceSearch}
                  onQueryChange={(val) => {
                    setResourceSearch(val);
                    setResourcePage(1);
                  }}
                  onSearchSubmit={() => setResourcePage(1)}
                  onReset={() => {
                    setResourceSearch("");
                    setResourcePage(1);
                  }}
                  placeholder="Cari nama dokumen, URL, atau keterangan..."
                  totalItems={displayedProjectResources.length}
                  filteredCount={filteredProjectResources.length}
                />
              </div>
            </div>
          )}

          {resourceLoading ? (
            <div className="py-8 text-center text-xs text-text-secondary">Memuat resource proyek...</div>
          ) : totalProjectResourceCount === 0 ? (
            <div className="rounded-xl border border-dashed border-text-tertiary py-10 text-center text-xs text-text-secondary">Belum ada dokumen atau tautan untuk proyek ini.</div>
          ) : filteredProjectResources.length === 0 ? (
            <div className="rounded-xl border border-dashed border-text-tertiary py-10 text-center text-xs text-text-secondary">
              <p>Tidak ada resource yang cocok dengan klasifikasi atau kata pencarian saat ini.</p>
              <button
                type="button"
                onClick={() => {
                  setResourceCategoryFilter("ALL");
                  setResourceSearch("");
                  setResourcePage(1);
                }}
                className="mt-2 font-semibold text-[#0876CD] hover:underline"
              >
                Reset filter & pencarian
              </button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-text-tertiary bg-white">
              <div className="divide-y divide-gray-100">
                {paginatedProjectResources.map((resource) => (
                  <div key={resource.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 transition-colors hover:bg-slate-50/70">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="rounded-lg bg-brand-light-green p-2 text-brand-deep-green"><FileText size={16} /></span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-text-primary">{resource.name}</span>
                          {resource.automatic ? (
                            <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-3xs font-bold uppercase tracking-wide text-blue-700">Otomatis dari task</span>
                          ) : <CategoryLabel label={resource.category || "DOCUMENT"} />}
                        </div>
                        {resource.description && <p className="mt-1 text-2xs text-text-secondary">{resource.description}</p>}
                        <p className="mt-1 max-w-2xl truncate text-2xs text-text-tertiary">{resource.url}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          openProjectResource(resource.url, resource.name).catch((error) => {
                            toast.error(getApiErrorDetail(error, "Gagal membuka resource proyek."));
                          });
                        }}
                        className="btn-outline inline-flex items-center gap-1.5 py-1.5 px-2.5 text-xs"
                      >
                        <ExternalLink size={12} /> Buka
                      </button>
                      {canManageSelectedProject && !resource.automatic && <button type="button" title="Hapus resource" onClick={() => handleDeleteProjectResource(resource)} className="btn-ghost p-2 text-red-600"><Trash2 size={14} /></button>}
                    </div>
                  </div>
                ))}
              </div>
              <div className="px-4 pb-3">
                <TablePagination
                  page={safeResourcePage}
                  totalPages={resourceTotalPages}
                  pageSize={resourcePageSize}
                  totalItems={filteredProjectResources.length}
                  onPageChange={setResourcePage}
                  onPageSizeChange={(size) => {
                    setResourcePageSize(size);
                    setResourcePage(1);
                  }}
                />
              </div>
            </div>
          )}
        </section>
      )}

      {/* ── Modals ── */}
      <Modal
        isOpen={isCreateMainTaskOpen}
        onClose={() => {
          setIsCreateMainTaskOpen(false);
          setMainTaskErrors({});
        }}
        title="Buat Main Task / Paket Kerja Utama"
        subtitle={`Struktur WBS Level 1 — Proyek: ${selectedProject?.project_name}`}
        size="lg"
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Divisi Pemilik Biaya</label>
            <SearchableSelect
              value={mainTaskForm.cost_owner_division_id}
              onChange={(val) => setMainTaskForm({ ...mainTaskForm, cost_owner_division_id: val })}
              placeholder="Belum ditentukan"
              emptyOptionLabel="Belum ditentukan"
              searchPlaceholder="Cari divisi..."
              options={divisionOptions.map((division) => ({
                value: String(division.id),
                label: division.organization_name ?? division.name,
              }))}
            />
          </div>
          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Judul Paket Kerja Utama (Main Task) *</label>
            <input
              type="text"
              placeholder="Contoh: Desain 3D, Storyboard, Pengadaan Komponen"
              value={mainTaskForm.title}
              onChange={e => {
                setMainTaskForm({ ...mainTaskForm, title: e.target.value });
                setMainTaskErrors((current) => ({ ...current, title: "" }));
              }}
              className={cn("input text-xs", mainTaskErrors.title && "border-red-500 focus:border-red-500")}
              autoFocus
            />
            {mainTaskErrors.title && <p className="mt-1 text-2xs text-red-600">{mainTaskErrors.title}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Bobot Kontribusi Proyek (%) *</label>
              <input
                type="number"
                min="1"
                max="100"
                placeholder="1–100"
                value={mainTaskForm.weight}
                onChange={e => {
                  setMainTaskForm({ ...mainTaskForm, weight: e.target.value });
                  setMainTaskErrors((current) => ({ ...current, weight: "" }));
                }}
                className={cn("input text-xs", mainTaskErrors.weight && "border-red-500 focus:border-red-500")}
              />
              {mainTaskErrors.weight && <p className="mt-1 text-2xs text-red-600">{mainTaskErrors.weight}</p>}
            </div>
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Prioritas Eksekusi</label>
              <select
                value={mainTaskForm.priority}
                onChange={e => setMainTaskForm({ ...mainTaskForm, priority: e.target.value as "LOW" | "MEDIUM" | "HIGH" | "URGENT" })}
                className="input text-xs"
              >
                <option value="LOW">LOW (Rendah)</option>
                <option value="MEDIUM">MEDIUM (Normal)</option>
                <option value="HIGH">HIGH (Tinggi)</option>
                <option value="URGENT">URGENT (Kritis)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Ruang Lingkup Pekerjaan (Scope Description)</label>
            <textarea
              rows={2}
              placeholder="Jelaskan ruang lingkup dan batasan pekerjaan pada paket kerja utama ini..."
              value={mainTaskForm.description}
              onChange={e => setMainTaskForm({ ...mainTaskForm, description: e.target.value })}
              className="input text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => { setIsCreateMainTaskOpen(false); setMainTaskErrors({}); }} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button onClick={handleAddMainTask} className="btn-primary py-1.5 px-4 text-xs bg-brand-deep-green hover:bg-brand-green">
              Simpan Main Task
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isAssignModalOpen}
        onClose={() => setIsAssignModalOpen(false)}
        title="Tugaskan Anggota ke Main Task (PM / SPV Delegation)"
        subtitle={`Paket Kerja: ${activeMainTask?.name || activeMainTask?.title}`}
        size="md"
      >
        {(() => {
          const activeProjectDeptId =
            projectSupervisor?.department_id ||
            selectedProject?.department_id ||
            selectedProject?.cost_center_id ||
            null;
          const activeProjectDeptCode =
            projectSupervisor?.department_code ||
            selectedProject?.department_code ||
            null;
          const activeProjectDeptName =
            projectSupervisor?.department_name ||
            selectedProject?.department_name ||
            null;

          const sortedUsers = [...companyUsers].sort((a, b) => {
            const aInDept =
              activeProjectDeptId && String(a.department_id || "") === String(activeProjectDeptId)
                ? 0
                : 1;
            const bInDept =
              activeProjectDeptId && String(b.department_id || "") === String(activeProjectDeptId)
                ? 0
                : 1;
            if (aInDept !== bInDept) return aInDept - bInDept;
            return String(a.full_name || "").localeCompare(String(b.full_name || ""));
          });

          const visibleUsers =
            assignDeptFilter === "PROJECT_DEPT" && activeProjectDeptId
              ? sortedUsers.filter(
                  (u) =>
                    String(u.department_id || "") === String(activeProjectDeptId) ||
                    selectedAssigneeIds.map(String).includes(String(u.id)),
                )
              : sortedUsers;

          const query = assignUserSearch.trim().toLowerCase();
          const filteredVisibleUsers = query
            ? visibleUsers.filter(
                (u) =>
                  String(u.full_name || "").toLowerCase().includes(query) ||
                  String(u.email || "").toLowerCase().includes(query) ||
                  String(u.department_name || "").toLowerCase().includes(query) ||
                  String(u.role_in_project || "").toLowerCase().includes(query),
              )
            : visibleUsers;

          return (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-2xs font-bold uppercase tracking-wider text-[#0876CD]">
                      Departemen Proyek / SPV Aktif
                    </span>
                    <div className="mt-0.5 font-bold text-text-primary">
                      {activeProjectDeptName
                        ? `${activeProjectDeptCode ? `[${activeProjectDeptCode}] ` : ""}${activeProjectDeptName}`
                        : "Belum ada Departemen (Pilih SPV atau tetapkan Departemen)"}
                    </div>
                  </div>
                  {activeProjectDeptId && (
                    <div className="flex items-center gap-1 rounded-lg border border-blue-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => setAssignDeptFilter("PROJECT_DEPT")}
                        className={cn(
                          "rounded-md px-2 py-1 text-2xs font-bold transition",
                          assignDeptFilter === "PROJECT_DEPT"
                            ? "bg-[#0876CD] text-white"
                            : "text-text-secondary hover:text-text-primary",
                        )}
                      >
                        Departemen SPV/Proyek
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssignDeptFilter("ALL")}
                        className={cn(
                          "rounded-md px-2 py-1 text-2xs font-bold transition",
                          assignDeptFilter === "ALL"
                            ? "bg-[#0876CD] text-white"
                            : "text-text-secondary hover:text-text-primary",
                        )}
                      >
                        Semua ({companyUsers.length})
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="relative">
                <Search size={14} className="absolute left-3 top-2.5 text-text-secondary" />
                <input
                  type="text"
                  placeholder="Cari staff berdasarkan nama, email, atau divisi..."
                  value={assignUserSearch}
                  onChange={(e) => setAssignUserSearch(e.target.value)}
                  className="input pl-8 py-1.5 text-xs w-full"
                />
              </div>

              <p className="text-xs text-text-secondary">
                Pilih satu atau lebih anggota tim yang ditugaskan untuk mengeksekusi paket kerja ini ({selectedAssigneeIds.length} dipilih):
              </p>

              <div className="max-h-60 overflow-y-auto border border-text-tertiary rounded-xl p-2 flex flex-col gap-2 bg-gray-50/60">
                {filteredVisibleUsers.length === 0 && (
                  <div className="p-3 text-center text-xs text-text-secondary">
                    <p>
                      {query
                        ? `Tidak ada anggota yang cocok dengan kata kunci "${assignUserSearch}".`
                        : "Tidak ada anggota pada filter departemen ini."}
                    </p>
                    {assignDeptFilter === "PROJECT_DEPT" && companyUsers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => { setAssignDeptFilter("ALL"); setAssignUserSearch(""); }}
                        className="mt-1.5 text-xs font-bold text-[#0876CD] underline"
                      >
                        Tampilkan semua anggota company ({companyUsers.length})
                      </button>
                    )}
                  </div>
                )}
                {filteredVisibleUsers.map((u) => {
                  const uId = String(u.id);
                  const isChecked = selectedAssigneeIds.map(String).includes(uId);
                  const isSameDept =
                    Boolean(activeProjectDeptId) &&
                    String(u.department_id || "") === String(activeProjectDeptId);

                  return (
                    <label
                      key={u.id}
                      className={cn(
                        "flex items-center gap-3 p-2.5 rounded-xl border transition-all cursor-pointer bg-white",
                        isChecked
                          ? "border-brand-green bg-brand-light-green/30 ring-1 ring-brand-green/30"
                          : isSameDept
                            ? "border-blue-200 hover:border-blue-300"
                            : "border-gray-200 hover:border-gray-300",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedAssigneeIds((prev) => [...prev, u.id]);
                          } else {
                            setSelectedAssigneeIds((prev) => prev.filter((id) => String(id) !== uId));
                          }
                        }}
                        className="w-4 h-4 rounded text-brand-green accent-brand-green cursor-pointer"
                      />
                      <div className="w-8 h-8 rounded-full bg-brand-light-green flex items-center justify-center flex-shrink-0 text-brand-deep-green font-bold text-xs">
                        {(u.full_name || u.username || "U")[0].toUpperCase()}
                      </div>
                      <div className="flex flex-col min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <strong className="text-xs text-text-primary truncate">
                            {u.full_name || u.username}
                          </strong>
                          <span className="badge badge-info text-3xs font-semibold">
                            {u.role_level === "SPV" ? "SPV" : u.role_in_project || "STAFF"}
                          </span>
                          <span
                            className={cn(
                              "rounded-md px-1.5 py-0.5 text-3xs font-bold",
                              isSameDept
                                ? "border border-blue-200 bg-blue-50 text-blue-800"
                                : u.department_name
                                  ? "border border-gray-200 bg-gray-100 text-gray-700"
                                  : "border border-amber-200 bg-amber-50 text-amber-800",
                            )}
                          >
                            {u.department_name
                              ? `${u.department_code ? `[${u.department_code}] ` : ""}${u.department_name}`
                              : "Tanpa Dept (NULL)"}
                          </span>
                        </div>
                        <span className="text-2xs text-text-secondary truncate">{u.email}</span>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2 mt-2">
                <button onClick={() => setIsAssignModalOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">
                  Batal
                </button>
                <button
                  disabled={assignmentSaving}
                  onClick={handleAssignMember}
                  className="btn-primary py-1.5 px-4 text-xs bg-brand-deep-green hover:bg-brand-green disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {assignmentSaving ? "Menyimpan..." : `Simpan Penugasan (${selectedAssigneeIds.length} Anggota)`}
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal
        isOpen={isCreateWeeklyOpen}
        onClose={() => {
          setIsCreateWeeklyOpen(false);
          setWeeklyErrors({});
        }}
        title="Turunkan ke Target Mingguan (Weekly Task)"
        subtitle={`Level 2 Breakdown — Main Task: ${activeMainTask?.name || activeMainTask?.title}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Minggu Ke (Week Number) *</label>
              <input
                type="number"
                min="1"
                max="52"
                value={weeklyForm.week_number}
                onChange={e => {
                  setWeeklyForm({ ...weeklyForm, week_number: e.target.value });
                  setWeeklyErrors((current) => ({ ...current, week_number: "" }));
                }}
                className={cn("input text-xs", weeklyErrors.week_number && "border-red-500 focus:border-red-500")}
              />
              {weeklyErrors.week_number && <p className="mt-1 text-2xs text-red-600">{weeklyErrors.week_number}</p>}
            </div>
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Assignee / PIC Mingguan *</label>
              <select
                value={weeklyForm.assignee_id}
                disabled={!selectedAuthority?.can_manage_weekly_tasks}
                onChange={e => {
                  setWeeklyForm({ ...weeklyForm, assignee_id: e.target.value });
                  setWeeklyErrors((current) => ({ ...current, assignee_id: "" }));
                }}
                className={cn("input text-xs", weeklyErrors.assignee_id && "border-red-500 focus:border-red-500")}
              >
                <option value="">— Pilih assignee Main Task —</option>
                {activeMainTask?.assignments && activeMainTask.assignments.length > 0 ? (
                  activeMainTask.assignments.map(a => (
                    <option key={a.id} value={String(a.assignee || a.assignee_id || "")}>
                      {a.assignee_name || a.user_name} (assignee terpilih)
                    </option>
                  ))
                ) : null}

              </select>
              {(!activeMainTask?.assignments || activeMainTask.assignments.length === 0) && (
                <p className="mt-1 text-2xs text-amber-700">Assign Staff ke Main Task terlebih dahulu.</p>
              )}
              {weeklyErrors.assignee_id && <p className="mt-1 text-2xs text-red-600">{weeklyErrors.assignee_id}</p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Start Date *</label>
              <input
                type="date"
                value={weeklyForm.start_date}
                onChange={e => {
                  setWeeklyForm({ ...weeklyForm, start_date: e.target.value });
                  setWeeklyErrors((current) => ({ ...current, start_date: "", end_date: "" }));
                }}
                className={cn("input text-xs", weeklyErrors.start_date && "border-red-500 focus:border-red-500")}
              />
              {weeklyErrors.start_date && <p className="mt-1 text-2xs text-red-600">{weeklyErrors.start_date}</p>}
            </div>
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">End Date *</label>
              <input
                type="date"
                value={weeklyForm.end_date}
                min={weeklyForm.start_date || undefined}
                onChange={e => {
                  setWeeklyForm({ ...weeklyForm, end_date: e.target.value });
                  setWeeklyErrors((current) => ({ ...current, end_date: "" }));
                }}
                className={cn("input text-xs", weeklyErrors.end_date && "border-red-500 focus:border-red-500")}
              />
              {weeklyErrors.end_date && <p className="mt-1 text-2xs text-red-600">{weeklyErrors.end_date}</p>}
            </div>
          </div>
          <p className="-mt-2 text-2xs text-text-secondary">Rentang awal disarankan otomatis saat form dibuka. Silakan sesuaikan tanggal pelaksanaan; klasifikasi Weekly mengikuti rentang ini.</p>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Target Pekerjaan Mingguan *</label>
            <textarea
              rows={2}
              placeholder="Contoh: Menyelesaikan skema tabel dan API endpoints..."
              value={weeklyForm.target_description}
              onChange={e => {
                setWeeklyForm({ ...weeklyForm, target_description: e.target.value });
                setWeeklyErrors((current) => ({ ...current, target_description: "" }));
              }}
              className={cn("input text-xs", weeklyErrors.target_description && "border-red-500 focus:border-red-500")}
            />
            {weeklyErrors.target_description && <p className="mt-1 text-2xs text-red-600">{weeklyErrors.target_description}</p>}
          </div>

          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => { setIsCreateWeeklyOpen(false); setWeeklyErrors({}); }} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button disabled={weeklySaving} onClick={handleAddWeeklyPlan} className="btn-primary py-1.5 px-4 text-xs bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed">
              {weeklySaving ? "Menyimpan..." : selectedAuthority?.can_manage_weekly_tasks ? "Simpan Target Mingguan" : "Ajukan Target Mingguan"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isCreateDailyOpen}
        onClose={() => setIsCreateDailyOpen(false)}
        title="Tambah Aktivitas / Tugas Harian (Daily Task)"
        subtitle={`Struktur Proyek Harian (Level 3) — Target: Minggu #${activeWeeklyTask?.week_number}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Tanggal Pelaksanaan *</label>
              <input
                type="date"
                value={dailyForm.planned_date}
                onChange={e => setDailyForm({ ...dailyForm, planned_date: e.target.value })}
                className="input text-xs"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Waktu (Rentang Jam) *</label>
              <input
                type="text"
                placeholder="Contoh: 09.00 - 12.00"
                value={dailyForm.time_slot}
                onChange={e => setDailyForm({ ...dailyForm, time_slot: e.target.value })}
                className="input text-xs"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">
              Input (Aktivitas yang Dikerjakan) *
            </label>
            <textarea
              rows={2}
              placeholder="Tuliskan aktivitas atau tugas yang dikerjakan pada sesi ini..."
              value={dailyForm.title}
              onChange={e => setDailyForm({ ...dailyForm, title: e.target.value })}
              className="input text-xs"
              autoFocus
            />
          </div>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Output Target *</label>
            <textarea
              rows={2}
              placeholder="Tuliskan deliverable yang wajib dihasilkan dari aktivitas ini..."
              value={dailyForm.output_target}
              onChange={e => setDailyForm({ ...dailyForm, output_target: e.target.value })}
              className="input text-xs"
            />
            <p className="mt-1 text-3xs text-text-secondary">Digunakan sebagai acuan perbandingan dengan Output Hasil.</p>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="text-xs font-bold text-text-primary">
                Output (Hasil yang Didapat / Deliverable)
              </label>
              <span className="text-3xs text-text-secondary bg-gray-100 px-2 py-0.5 rounded">{dailyForm.status === "COMPLETED" ? "Wajib" : "Diisi saat tersedia"}</span>
            </div>
            <textarea
              rows={2}
              placeholder="Tuliskan hasil aktual untuk dibandingkan dengan Output Target..."
              value={dailyForm.output_result}
              onChange={e => setDailyForm({ ...dailyForm, output_result: e.target.value })}
              className="input text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">Status Awal</label>
              <select
                value={dailyForm.status}
                onChange={e => setDailyForm({ ...dailyForm, status: e.target.value })}
                className="input text-xs"
              >
                <option value="IN_PROGRESS">On Progress (Sedang Dikerjakan)</option>
                <option value="NOT_STARTED">Not done yet (Belum Dimulai)</option>
                <option value="COMPLETED">Selesai (Completed 100%)</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1">
                Catatan / Keterangan <span className="text-text-secondary font-normal">(Opsional)</span>
              </label>
              <input
                type="text"
                placeholder="Catatan opsional..."
                value={dailyForm.notes}
                onChange={e => setDailyForm({ ...dailyForm, notes: e.target.value })}
                className="input text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => setIsCreateDailyOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button disabled={dailySaving} onClick={handleAddDailyTask} className="btn-primary py-1.5 px-4 text-xs bg-brand-green hover:bg-brand-deep-green font-bold disabled:opacity-60 disabled:cursor-not-allowed">
              {dailySaving ? "Menyimpan..." : "Simpan Aktivitas Harian"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isEditDailyOpen}
        onClose={() => setIsEditDailyOpen(false)}
        title="Task Details"
        subtitle={`${activeDailyTask?.title || activeDailyTask?.activity_input || "Daily Task"} · ${selectedProject?.project_name || "Project"}`}
        maxWidth="4xl"
      >
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-semibold">Aktivitas Harian<input value={editDailyForm.title} onChange={event => setEditDailyForm({ ...editDailyForm, title: event.target.value })} className="input mt-1 text-xs" /></label>
          <label className="text-xs font-semibold">Tanggal<input type="date" value={editDailyForm.planned_date} onChange={event => setEditDailyForm({ ...editDailyForm, planned_date: event.target.value })} className="input mt-1 text-xs" /></label>
          <label className="text-xs font-semibold">Slot Waktu<input value={editDailyForm.time_slot} onChange={event => setEditDailyForm({ ...editDailyForm, time_slot: event.target.value })} className="input mt-1 text-xs" /></label>
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(280px,.75fr)]">
          <div className="lg:col-start-2 lg:row-start-1">
            <div className="mb-3 rounded-xl border border-blue-100 bg-blue-50/60 p-3">
              <div className="text-2xs font-bold uppercase tracking-wide text-blue-700">Output Target</div>
              {activeDailyTask?.output_target?.trim() ? (
                <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-text-primary">{activeDailyTask.output_target}</p>
              ) : (
                <><textarea rows={2} value={editDailyForm.output_target} onChange={e => setEditDailyForm({ ...editDailyForm, output_target: e.target.value })} placeholder="Task lama: isi target output sekali untuk mengaktifkan perbandingan." className="mt-1 w-full resize-none rounded-lg border border-blue-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-green" /><p className="mt-1 text-3xs text-blue-700">Target akan dikunci setelah disimpan.</p></>
              )}
            </div>
            <label className="text-xs font-bold text-text-primary block mb-1">Output (Hasil yang Didapat / Deliverable)</label>
            <textarea
              rows={2}
              placeholder="Hasil konkret atau luaran yang didapatkan..."
              value={editDailyForm.output_result}
              onChange={e => setEditDailyForm({ ...editDailyForm, output_result: e.target.value })}
              className="input text-xs"
            />
            {editDailyForm.output_result.trim() && editDailyForm.output_target.trim() && (
              <div className={cn(
                "mt-2 flex items-center justify-between rounded-lg px-3 py-2 text-2xs font-bold",
                editOutputComparison.category === "SUFFICIENTLY_ALIGNED" ? "bg-blue-100 text-[#163D64]" :
                editOutputComparison.category === "NEEDS_REVIEW" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"
              )}>
                <span>{outputReviewLabel(editOutputComparison.category)}</span>
                <span>{editOutputComparison.score}% kemiripan</span>
              </div>
            )}
          </div>

          <section className="rounded-xl border border-[#d7ddd5] bg-white p-5 lg:col-start-1 lg:row-span-4 lg:row-start-1">
            <div className="flex items-end justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-[#435247]">Progress Achievement</div>
                <p className="mt-0.5 text-2xs text-text-secondary">Dikompilasi otomatis dari checklist capaian.</p>
              </div>
              <div className="text-sm font-semibold text-[#435247] tabular-nums">{checklistProgress}%</div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E7F2FF]" role="progressbar" aria-valuenow={checklistProgress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-[#0876CD] transition-all duration-300" style={{ width: `${checklistProgress}%` }} />
            </div>

            <div className="mt-4 space-y-1">
              {checklistItems.map((item) => {
                const done = ['DONE', 'COMPLETED', 'CHECKED', 'APPROVED'].includes(String(item.status).toUpperCase());
                return <button type="button" key={item.id} onClick={() => toggleChecklistItem(item)} className="group flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left hover:bg-[#f8fbf4]">
                  <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border', done ? 'border-[#789d50] bg-[#789d50] text-white' : 'border-[#789d50] bg-white')}>
                    {done && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className={cn('min-w-0 flex-1 text-xs', done ? 'text-[#667068]' : 'text-[#435247]')}>{item.title}</span>
                  {item.target_date && <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#E7F2FF] px-3 py-1 text-2xs font-medium text-[#163D64]">
                    {new Date(item.target_date).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })}<Clock size={11} />
                  </span>}
                </button>;
              })}
              {checklistItems.length === 0 && <div className="rounded-lg border border-dashed border-[#cdd9c5] py-5 text-center text-xs text-text-secondary">Belum ada checklist capaian.</div>}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 border-t border-[#e5e9e3] pt-4 sm:grid-cols-[1fr_150px_auto]">
              <input value={newChecklistTitle} onChange={(event) => setNewChecklistTitle(event.target.value)} placeholder="Nama capaian baru" className="input text-xs" />
              <input type="date" value={newChecklistDate} onChange={(event) => setNewChecklistDate(event.target.value)} className="input text-xs" aria-label="Tanggal target checklist" />
              <button type="button" onClick={addChecklistItem} disabled={!newChecklistTitle.trim()} className="btn-primary px-4 text-xs disabled:cursor-not-allowed disabled:opacity-50">Tambah</button>
            </div>
          </section>

          <div className="rounded-xl border border-[#d7ddd5] bg-[#fafcf8] p-4 lg:col-start-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#435247]">Status Pekerjaan</div>
                <p className="mt-1 text-2xs text-text-secondary">
                  {checklistItems.length > 0 ? "Status normal mengikuti checklist secara otomatis." : "Status menjadi selesai saat task ditandai selesai."}
                </p>
              </div>
              <span className={cn(
                "shrink-0 rounded-full px-3 py-1 text-2xs font-semibold",
                editDailyForm.status === "BLOCKED" ? "bg-red-100 text-red-700" : checklistProgress >= 100 ? "bg-[#E7F2FF] text-[#163D64]" : "bg-[#E7F2FF] text-[#163D64]"
              )}>
                {editDailyForm.status === "BLOCKED" ? "Blocked" : checklistProgress >= 100 ? "Completed" : checklistProgress > 0 ? "In Progress" : "Not Started"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setEditDailyForm({ ...editDailyForm, status: editDailyForm.status === "BLOCKED" ? "ON_PROGRESS" : "BLOCKED", is_blocked: editDailyForm.status !== "BLOCKED", block_reason: editDailyForm.status === "BLOCKED" ? "" : editDailyForm.block_reason })}
              className={cn("mt-3 text-2xs font-semibold", editDailyForm.status === "BLOCKED" ? "text-brand-deep-green" : "text-red-600")}
            >
              {editDailyForm.status === "BLOCKED" ? "Tandai kendala selesai" : "Laporkan task terkendala"}
            </button>
          </div>

          <div className="lg:col-start-2">
            <label className="text-xs font-bold text-text-primary block mb-1">Catatan Tambahan</label>
            <input
              type="text"
              placeholder="Catatan atau keterangan progress..."
              value={editDailyForm.notes}
              onChange={e => setEditDailyForm({ ...editDailyForm, notes: e.target.value })}
              className="input text-xs"
            />
          </div>

          {editDailyForm.status === "BLOCKED" && (
            <div className="p-3 bg-red-50 rounded-xl border border-red-200 lg:col-start-2">
              <label className="text-xs font-bold text-red-700 block mb-1">Kendala yang Dihadapi (Block Reason) *</label>
              <input
                type="text"
                placeholder="Contoh: Menunggu approval revisi atau alat rusak..."
                value={editDailyForm.block_reason}
                onChange={e => setEditDailyForm({ ...editDailyForm, block_reason: e.target.value, is_blocked: true })}
                className="input text-xs border-red-300"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#e5e9e3] pt-4 lg:col-span-2">
            <button onClick={() => setIsEditDailyOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button onClick={handleSaveEditDaily} className="btn-primary py-1.5 px-4 text-xs bg-brand-green hover:bg-brand-deep-green font-bold">
              Simpan Perubahan Aktivitas
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isTransferModalOpen}
        onClose={() => {
          setIsTransferModalOpen(false);
          setTransferTargetUserId("");
          setTransferReason("");
        }}
        title={selectedAuthority?.can_direct_reassign ? "Alihkan Daily Task" : "Ajukan Alih Tugas (Task Transfer)"}
        subtitle={`Task: ${activeDailyTask?.title}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs text-text-secondary">
            {selectedAuthority?.can_direct_reassign
              ? "Pilih anggota aktif sebagai pemilik baru. Perubahan ini akan dicatat sebagai reassignment oleh PM/OM."
              : "Pilih anggota tujuan dan ajukan permohonan kepada Project Manager untuk ditinjau."}
          </p>
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Anggota Tujuan *</label>
            <SearchableSelect
              value={transferTargetUserId}
              onChange={(val) => setTransferTargetUserId(val)}
              placeholder="Pilih anggota aktif"
              searchPlaceholder="Cari nama atau email anggota..."
              options={companyUsers
                .filter(member => String(member.id) !== String(activeDailyTask?.owner_id || (activeDailyTask as any)?.owner || ""))
                .map(member => ({
                  value: String(member.id),
                  label: member.full_name || member.username || member.email,
                  sublabel: member.email,
                }))}
            />
          </div>
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Alasan Pengalihan Tugas *</label>
            <textarea
              rows={3}
              placeholder="Jelaskan alasan pengalihan tugas..."
              value={transferReason}
              onChange={e => setTransferReason(e.target.value)}
              className="input text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => {
              setIsTransferModalOpen(false);
              setTransferTargetUserId("");
              setTransferReason("");
            }} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button
              onClick={handleSendTransfer}
              disabled={!transferTargetUserId || !transferReason.trim()}
              className="btn-primary py-1.5 px-4 text-xs bg-amber-600 hover:bg-amber-700 disabled:opacity-50"
            >
              {selectedAuthority?.can_direct_reassign ? "Alihkan Task" : "Kirim Permohonan"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isCreateProjOpen}
        onClose={() => setIsCreateProjOpen(false)}
        title="Buat Proyek Baru"
        subtitle="Daftarkan proyek dan inisiasi WBS manajemen"
        size="md"
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Nama Proyek *</label>
            <input
              type="text"
              placeholder="Contoh: Implementasi Sistem Otomasi Pabrik"
              value={newProjForm.name}
              onChange={e => setNewProjForm({ ...newProjForm, name: e.target.value })}
              className="input text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-secondary block mb-1">Kode Proyek</label>
              <input
                type="text"
                placeholder="PRJ-AUTO-01"
                value={newProjForm.code}
                onChange={e => setNewProjForm({ ...newProjForm, code: e.target.value })}
                className="input text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-text-secondary">Klien / Customer *</label>
                {newProjForm.customer_name.trim() && !customerOptions.includes(newProjForm.customer_name.trim()) && (
                  <span className="text-3xs font-extrabold text-brand-deep-green bg-brand-light-green border border-brand-primary-soft px-1.5 py-0.5 rounded-md">
                    + Klien Baru (Otomatis Disimpan)
                  </span>
                )}
              </div>
              <input
                type="text"
                list="client-suggestions"
                placeholder="Pilih dari database atau ketik klien baru..."
                value={newProjForm.customer_name}
                onChange={e => setNewProjForm({ ...newProjForm, customer_name: e.target.value })}
                className="input text-xs"
              />
              <datalist id="client-suggestions">
                {customerOptions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
          </div>
          <div>
            <label htmlFor="new-project-department" className="text-xs font-bold text-text-secondary block mb-1">
              Departemen / Divisi Pengelola Proyek (Diatur oleh PM / GM)
            </label>
            <SearchableSelect
              value={newProjForm.department_id}
              onChange={(val) => setNewProjForm({ ...newProjForm, department_id: val })}
              placeholder="-- Pilih Departemen / Divisi Proyek --"
              emptyOptionLabel="-- Pilih Departemen / Divisi Proyek --"
              searchPlaceholder="Cari departemen atau divisi..."
              options={departmentOptions.map((dept) => ({
                value: String(dept.id),
                label: `[${dept.unit_type === "DIVISION" ? "DIVISI" : "DEPT"}] ${dept.code} — ${dept.name}`,
              }))}
            />
          </div>
          <p className="text-2xs text-text-secondary">Vendor/Supplier dan Partner opsional. Tambahkan rekanan terlebih dahulu di Master Rekanan jika belum tersedia.</p>
          <div className="grid grid-cols-2 gap-3">
            {([
              { label: "Vendor / Supplier (opsional)", key: "vendorSupplierIds" as const, types: ["SUPPLIER", "VENDOR"] },
              { label: "Partner (opsional)", key: "partnerIds" as const, types: ["PARTNER"] },
            ]).map((group) => {
              const options = projectPartyOptions.filter((party) => group.types.includes(String(party.party_type).toUpperCase()));
              return (
                <fieldset key={group.key} className="rounded-lg border border-text-tertiary p-2">
                  <legend className="px-1 text-xs font-bold text-text-secondary">{group.label}</legend>
                  <div className="max-h-28 space-y-1 overflow-y-auto">
                    {options.length ? options.map((party) => {
                      const checked = newProjForm[group.key].includes(party.id);
                      return (
                        <label key={party.id} className="flex items-start gap-2 text-xs font-medium text-text-primary">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => setNewProjForm((form) => ({
                              ...form,
                              [group.key]: event.target.checked
                                ? [...form[group.key], party.id]
                                : form[group.key].filter((id) => id !== party.id),
                            }))}
                          />
                          <span>{party.display_name || party.legal_name}{party.party_code ? ` · ${party.party_code}` : ""}</span>
                        </label>
                      );
                    }) : <p className="text-2xs text-text-tertiary">Belum ada rekanan aktif bertipe ini.</p>}
                  </div>
                </fieldset>
              );
            })}
          </div>
          <div>
            <label htmlFor="new-project-budget" className="text-xs font-bold text-text-secondary block mb-1">Total Anggaran (Rp)</label>
            <IDRInput
              id="new-project-budget"
              placeholder="Masukkan total anggaran"
              value={newProjForm.budget_amount}
              onChange={budget_amount => setNewProjForm({ ...newProjForm, budget_amount })}
              className="input text-xs"
              showPrefix={false}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-text-secondary block mb-1">Tanggal Mulai</label>
              <input
                type="date"
                value={newProjForm.planned_start_date}
                onChange={e => setNewProjForm({ ...newProjForm, planned_start_date: e.target.value })}
                className="input text-xs"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-text-secondary block mb-1">Target Selesai</label>
              <input
                type="date"
                value={newProjForm.planned_end_date}
                onChange={e => setNewProjForm({ ...newProjForm, planned_end_date: e.target.value })}
                className="input text-xs"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Deskripsi Proyek</label>
            <textarea
              rows={2}
              value={newProjForm.description}
              onChange={e => setNewProjForm({ ...newProjForm, description: e.target.value })}
              className="input text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => setIsCreateProjOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button onClick={handleCreateProject} className="btn-primary py-1.5 px-4 text-xs">Simpan Proyek</button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isProjectPartiesOpen}
        onClose={() => !projectPartiesSaving && setIsProjectPartiesOpen(false)}
        title="Rekanan Tambahan Proyek"
        subtitle={`Klien: ${selectedProject ? projectClientName(selectedProject) || "-" : "-"}. Vendor/Supplier dan Partner bersifat opsional.`}
        size="md"
      >
        <div className="flex flex-col gap-4 p-1">
          {projectPartiesLoading ? <p className="text-xs text-text-secondary">Memuat relasi rekanan proyek...</p> : (
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                { label: "Vendor / Supplier", key: "vendorSupplierIds" as const, types: ["SUPPLIER", "VENDOR"] },
                { label: "Partner", key: "partnerIds" as const, types: ["PARTNER"] },
              ]).map((group) => {
                const options = projectPartyOptions.filter((party) => group.types.includes(String(party.party_type).toUpperCase()));
                return (
                  <fieldset key={group.key} className="rounded-xl border border-text-tertiary p-3">
                    <legend className="px-1 text-xs font-bold text-text-primary">{group.label} (Opsional)</legend>
                    <div className="max-h-56 space-y-2 overflow-y-auto">
                      {options.length ? options.map((party) => {
                        const checked = projectPartySelection[group.key].includes(party.id);
                        return (
                          <label key={party.id} className="flex items-start gap-2 text-xs text-text-primary">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(event) => setProjectPartySelection((selection) => ({
                                ...selection,
                                [group.key]: event.target.checked
                                  ? [...selection[group.key], party.id]
                                  : selection[group.key].filter((id) => id !== party.id),
                              }))}
                            />
                            <span>{party.display_name || party.legal_name}{party.party_code ? ` · ${party.party_code}` : ""}</span>
                          </label>
                        );
                      }) : <p className="text-2xs text-text-tertiary">Belum ada rekanan aktif bertipe ini.</p>}
                    </div>
                  </fieldset>
                );
              })}
            </div>
          )}
          <p className="text-2xs text-text-secondary">Perubahan ini menambah atau melepas relasi Vendor/Supplier dan Partner. Data Klien proyek tidak berubah.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setIsProjectPartiesOpen(false)} disabled={projectPartiesSaving} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button type="button" onClick={saveProjectParties} disabled={projectPartiesLoading || projectPartiesSaving} className="btn-primary py-1.5 px-4 text-xs">
              {projectPartiesSaving ? "Menyimpan..." : "Simpan Relasi"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isHealthModalOpen}
        onClose={() => setIsHealthModalOpen(false)}
        title="Diagnostik Kesehatan Proyek (EVM Analyzer)"
        subtitle={`Proyek: ${selectedProject?.project_name}`}
        size="md"
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="card p-3 bg-gray-50 rounded-xl">
              <span className="text-2xs text-text-secondary">Schedule Performance (SPI)</span>
              <div className="text-xl font-bold text-brand-deep-green mt-1">{healthData?.spi || "1.00"}</div>
              <span className="text-3xs text-text-secondary mt-0.5 block">{healthData?.sv || "Sesuai Jadwal"}</span>
            </div>
            <div className="card p-3 bg-gray-50 rounded-xl">
              <span className="text-2xs text-text-secondary">Cost Performance (CPI)</span>
              <div className="text-xl font-bold text-brand-green mt-1">{healthData?.cpi || "1.02"}</div>
              <span className="text-3xs text-text-secondary mt-0.5 block">{healthData?.cv || "On Budget"}</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-brand-light-green/60 border border-brand-green/30 text-xs">
            <span className="font-bold text-brand-deep-green block mb-1">Rekomendasi Diagnostik Otomatis:</span>
            <p className="text-text-primary text-2xs leading-relaxed">
              {healthData?.recommendation || "Kinerja proyek berada dalam koridor aman."}
            </p>
          </div>
          <button onClick={() => setIsHealthModalOpen(false)} className="btn-primary w-full justify-center py-2 text-xs">
            Tutup Diagnostik
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={isLifecycleModalOpen}
        onClose={() => setIsLifecycleModalOpen(false)}
        title="Perbarui Lifecycle Proyek"
        subtitle={`Tahap saat ini: ${PROJECT_LIFECYCLE_LABELS[currentLifecycleStage]}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          <label className="text-xs font-bold text-text-primary" htmlFor="lifecycle-target-stage">Tahap tujuan</label>
          <select
            id="lifecycle-target-stage"
            className="input text-xs"
            value={lifecycleTargetStage}
            onChange={(event) => setLifecycleTargetStage(event.target.value as ProjectLifecycleStage | "")}
          >
            <option value="" disabled>Pilih tahap tujuan</option>
            {lifecycleTargets.map((stage) => <option key={stage} value={stage}>{PROJECT_LIFECYCLE_LABELS[stage]}</option>)}
          </select>

          {lifecycleTargetStage === "VERIFIED" && (
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1" htmlFor="lifecycle-po-number">
                Nomor PO / kontrak <span className="font-normal text-text-secondary">(opsional)</span>
              </label>
              <input
                id="lifecycle-po-number"
                className="input text-xs"
                value={lifecyclePoNumber}
                onChange={(event) => setLifecyclePoNumber(event.target.value)}
                placeholder="Isi jika tersedia"
              />
              <p className="mt-1 text-2xs text-text-secondary">
                Proyek internal dapat dibiarkan kosong. Isi nomor PO/kontrak jika tersedia untuk catatan audit.
              </p>
            </div>
          )}

          {lifecycleTargetStage === "LOST" && (
            <div>
              <label className="text-xs font-bold text-text-primary block mb-1" htmlFor="lifecycle-lost-reason">Alasan Lost *</label>
              <textarea
                id="lifecycle-lost-reason"
                className="input min-h-20 text-xs"
                value={lifecycleReason}
                onChange={(event) => setLifecycleReason(event.target.value)}
                placeholder="Jelaskan alasan proyek tidak dilanjutkan"
              />
            </div>
          )}

          {lifecycleTargetStage === "ACTIVE" && String(selectedProject?.status || "").toUpperCase() === "ON_HOLD" && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Status operasional ON_HOLD akan tetap dijeda setelah lifecycle berubah. Lakukan tindakan resume operasional secara terpisah.
            </p>
          )}

          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => setIsLifecycleModalOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button
              onClick={handleAdvanceLifecycle}
              disabled={!lifecycleTargetStage || (lifecycleTargetStage === "LOST" && !lifecycleReason.trim())}
              className="btn-primary py-1.5 px-4 text-xs disabled:opacity-50"
            >
              Simpan Perubahan Lifecycle
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isMilestoneModalOpen}
        onClose={() => setIsMilestoneModalOpen(false)}
        title="Tambah Milestone Proyek"
        subtitle={`Proyek: ${selectedProject?.project_name}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Nama Milestone *</label>
            <input
              type="text"
              placeholder="Contoh: Serah Terima Tahap 1 (UAT)"
              value={milestoneForm.name}
              onChange={e => setMilestoneForm({ ...milestoneForm, name: e.target.value })}
              className="input text-xs"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-text-secondary block mb-1">Target Tanggal</label>
            <input
              type="date"
              value={milestoneForm.target_date}
              onChange={e => setMilestoneForm({ ...milestoneForm, target_date: e.target.value })}
              className="input text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => setIsMilestoneModalOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button
              onClick={async () => {
                if (!selectedProject || !milestoneForm.name.trim()) return;
                await createMilestone({
                  project: selectedProject.id,
                  name: milestoneForm.name.trim(),
                  target_date: milestoneForm.target_date || localDateKey()
                });
                toast.success("Milestone berhasil ditambahkan!");
                setIsMilestoneModalOpen(false);
                setMilestoneForm({ name: "", target_date: "" });
                await fetchProjects(true);
              }}
              className="btn-primary py-1.5 px-4 text-xs"
            >
              Simpan Milestone
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Target Finansial */}
      <Modal
        isOpen={isEditFinancialsOpen}
        onClose={() => setIsEditFinancialsOpen(false)}
        title="Edit Parameter & Target Keuangan Proyek"
        subtitle={`Proyek: ${selectedProject?.project_name}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          {isSourceSynchronizedProject && (
            <CollapsibleGuideline title="Panduan target finansial" tone="blue">
              Nilai anggaran dan kontrak berasal dari CRM / Sales Order dan hanya-baca. Perubahan nilai dilakukan di modul sumber; target margin tetap dapat dikelola di sini.
            </CollapsibleGuideline>
          )}
          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Target Pendapatan / Nilai Kontrak (Revenue Target Rp) *</label>
            <IDRInput
              placeholder="0"
              disabled={isSourceSynchronizedProject}
              value={financialTargetForm.contract_amount}
              onFocus={e => { if (e.currentTarget.value === "0") setFinancialTargetForm(prev => ({ ...prev, contract_amount: "" })); }}
              onBlur={e => { if (e.currentTarget.value === "") setFinancialTargetForm(prev => ({ ...prev, contract_amount: "0" })); }}
              onChange={contract_amount => setFinancialTargetForm((prev) => ({ ...prev, contract_amount }))}
              className={cn("input text-xs", isSourceSynchronizedProject && "cursor-not-allowed bg-gray-100 text-text-secondary")}
              showPrefix={false}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Pagu Anggaran Disetujui (Planned Budget Baseline Rp) *</label>
            <IDRInput
              placeholder="0"
              disabled={isSourceSynchronizedProject}
              value={financialTargetForm.budget_amount}
              onFocus={e => { if (e.currentTarget.value === "0") setFinancialTargetForm(prev => ({ ...prev, budget_amount: "" })); }}
              onBlur={e => { if (e.currentTarget.value === "") setFinancialTargetForm(prev => ({ ...prev, budget_amount: "0" })); }}
              onChange={budget_amount => setFinancialTargetForm((prev) => ({ ...prev, budget_amount }))}
              className={cn("input text-xs", isSourceSynchronizedProject && "cursor-not-allowed bg-gray-100 text-text-secondary")}
              showPrefix={false}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Target Profit Margin (%)</label>
            <input
              type="number"
              min="0"
              max="100"
              placeholder="0"
              value={financialTargetForm.target_margin_percent}
              onFocus={e => { if (e.currentTarget.value === "0") setFinancialTargetForm(prev => ({ ...prev, target_margin_percent: "" })); }}
              onBlur={e => { if (e.currentTarget.value === "") setFinancialTargetForm(prev => ({ ...prev, target_margin_percent: "0" })); }}
              onChange={e => setFinancialTargetForm((prev) => ({ ...prev, target_margin_percent: e.target.value }))}
              className="input text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => setIsEditFinancialsOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button onClick={handleUpdateFinancialTargets} className="btn-primary py-1.5 px-4 text-xs bg-brand-green hover:bg-brand-deep-green">
              Simpan Target Finansial
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Funding Request */}
      <Modal
        isOpen={isFundingRequestOpen}
        onClose={() => {
          setIsFundingRequestOpen(false);
          setFundingRequestErrors({});
        }}
        title="Ajukan Permintaan Dana & Budgeting Proyek (Cash Advance)"
        subtitle={`Proyek: ${selectedProject?.project_name}`}
        size="md"
      >
        <div className="flex flex-col gap-3">
          <div className="p-3 bg-brand-light-green rounded-xl border border-brand-primary-soft text-xs text-brand-deep-green">
            Pengajuan ini akan diteruskan ke tab <b>Project Funding</b> pada modul Finance untuk diverifikasi dan disetujui oleh <b>Finance Approver</b>.
          </div>
          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Kategori Pengeluaran / Kebutuhan *</label>
            <select
              value={fundingRequestForm.category}
              onChange={e => {
                setFundingRequestForm({ ...fundingRequestForm, category: e.target.value });
                setFundingRequestErrors((current) => ({ ...current, category: "" }));
              }}
              className={cn("input text-xs", fundingRequestErrors.category && "border-red-500 focus:border-red-500")}
            >
              <option value="">— Pilih kategori kebutuhan —</option>
              <option value="OPERATIONAL">Dana Operasional Tim</option>
              <option value="MATERIAL">Pengadaan Material Kritis</option>
              <option value="LOGISTICS">Transportasi & Logistik Lapangan</option>
              <option value="EQUIPMENT">Sewa Alat & Perizinan</option>
              <option value="OTHER">Lain-lain (Emergency Fund)</option>
            </select>
            {fundingRequestErrors.category && <p className="mt-1 text-2xs text-red-600">{fundingRequestErrors.category}</p>}
          </div>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Jumlah Dana yang Diajukan (Rp) *</label>
            <IDRInput
              placeholder="0"
              value={fundingRequestForm.amount}
              onChange={amount => {
                setFundingRequestForm({ ...fundingRequestForm, amount });
                setFundingRequestErrors((current) => ({ ...current, amount: "" }));
              }}
              className={cn("input text-xs", fundingRequestErrors.amount && "border-red-500 focus:border-red-500")}
              showPrefix={false}
            />
            {fundingRequestErrors.amount && <p className="mt-1 text-2xs text-red-600">{fundingRequestErrors.amount}</p>}
          </div>

          <div>
            <label className="text-xs font-bold text-text-primary block mb-1">Keterangan / Alasan Permintaan Dana *</label>
            <textarea
              rows={2}
              placeholder="Jelaskan kebutuhan pengeluaran dana dan peruntukannya di lapangan..."
              value={fundingRequestForm.description}
              onChange={e => {
                setFundingRequestForm({ ...fundingRequestForm, description: e.target.value });
                setFundingRequestErrors((current) => ({ ...current, description: "" }));
              }}
              className={cn("input text-xs", fundingRequestErrors.description && "border-red-500 focus:border-red-500")}
            />
            {fundingRequestErrors.description && <p className="mt-1 text-2xs text-red-600">{fundingRequestErrors.description}</p>}
          </div>

          <div className="flex justify-end gap-2 mt-2">
            <button onClick={() => { setIsFundingRequestOpen(false); setFundingRequestErrors({}); }} className="btn-ghost py-1.5 px-3 text-xs">Batal</button>
            <button disabled={fundingSaving} onClick={handleCreateFundingRequest} className="btn-primary py-1.5 px-4 text-xs bg-brand-green hover:bg-brand-deep-green font-bold disabled:opacity-60 disabled:cursor-not-allowed">
              {fundingSaving ? "Mengirim..." : "Kirim Permintaan ke Finance"}
            </button>
          </div>
        </div>
      </Modal>

    </div>
  );
}
