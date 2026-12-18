/**
 * File: frontend-next/app/(app)/dashboard/DashboardClient.tsx
 *
 * Purpose: Defines the Next App Router entry and its user-facing responsibility in the Marka+/Arsalynk frontend.
 * Integration: Called by Next routing or parent components; API and browser-state effects are documented on the responsible functions below.
 * Boundary: This file owns presentation/orchestration only and relies on shared context/API modules for identity and persistence.
 */
"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  FolderKanban, CheckSquare, TrendingUp, DollarSign, AlertTriangle,
  Clock, Users, ArrowRight, RefreshCw, Activity, Target,
  ChevronUp, ChevronDown, Zap, ShieldAlert, CheckCircle2,
  XCircle, BarChart3, Building2, Layers, FileText,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { loadAllProjects, Project } from "@/lib/api/project.api";
import { loadFinanceDashboard, FinanceDashboardData } from "@/lib/api/finance.api";
import { loadCRMData, CRMData, CRMDashboard as CRMDashType } from "@/lib/api/crm.api";
import { loadDashboardBootstrap, StaffOvertimeSummary as StaffOvertimeSummaryData } from "@/lib/api/dashboard.api";
import api from "@/lib/api/axios";
import { formatMoney, formatDate, getStatusColor, cn, localDateKey, normalizeDateKey } from "@/lib/utils";
import { personalDailyTaskRecords, personalDailyTaskSummary } from "@/lib/tasks/personal-workspace";

import { ProjectDistributionGauge } from "@/components/ui/ProjectDistributionGauge";
import { CompletionRateCard, RateItem } from "@/components/ui/CompletionRateCard";
import { ProjectDonutSummaryCard, ProjectStatusCount } from "@/components/ui/ProjectDonutSummaryCard";
import { TopExpensesBarChart, ExpenseItem } from "@/components/ui/TopExpensesBarChart";
import { ProjectTimelineGantt, GanttTaskItem } from "@/components/ui/ProjectTimelineGantt";
import { buildMainTaskTimeline } from "@/lib/dashboard/project-timeline";
import { ProjectMilestoneCard, ProjectSummary, MilestoneItem } from "@/components/ui/ProjectMilestoneCard";
import { BudgetCheckStatusCard } from "@/components/ui/BudgetCheckStatusCard";
import { MonthlyStackedBarChart } from "@/components/ui/MonthlyStackedBarChart";
import { canRequestApi, canRequestDashboardSection } from "@/lib/access/module-contract";
import type { FrontendAccessContext } from "@/lib/access/module-contract";
import { TeamAttendanceWidget } from "@/components/ui/TeamAttendanceWidget";
import { NewCardRequestModal } from "@/components/requests/NewCardRequestModal";
import { RequestSuccessModal } from "@/components/requests/RequestSuccessModal";
import { RequestReviewModal } from "@/components/requests/RequestReviewModal";
import { RequestCardFeed } from "@/components/requests/RequestCardFeed";
import { Sparkles, Plus } from "lucide-react";
import { StaffOvertimeSummary } from "@/components/staff/StaffOvertimeSummary";
import { ExecutiveDailyTaskMonitor } from "@/components/executive/ExecutiveDailyTaskMonitor";
import { ExecutiveWeeklyTargetMonitor } from "@/components/executive/ExecutiveWeeklyTargetMonitor";

/* ═══════════════════════════════════════════════════════════════
   SHARED COMPONENTS
═══════════════════════════════════════════════════════════════ */

interface KpiCardProps {
  label: string;
  value: string | number;
  subLabel?: string;
  icon: React.ElementType;
  iconBg?: string;
  iconColor?: string;
  trend?: { value: string; up: boolean } | null;
  onClick?: () => void;
  largeValue?: boolean;
}

/**
 * KpiCard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function KpiCard({
  label,
  value,
  subLabel,
  icon: Icon,
  iconBg = "#E7F2FF",
  iconColor = "#163D64",
  trend,
  onClick,
  largeValue = false,
}: KpiCardProps) {
  return (
    <div
      className={cn(
        "flex flex-col justify-between gap-3 p-4 sm:p-5 rounded-[18px] min-w-0 bg-[#E7F2FF] border border-[#E2E8F0] transition-all duration-150 select-none shadow-xs",
        onClick && "cursor-pointer hover:shadow-card-md hover:border-[#0876CD]/50 hover:-translate-y-0.5"
      )}
      onClick={onClick}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <span className="text-xs font-semibold text-[#64748B] tracking-tight truncate">{label}</span>
          <span className={cn("font-extrabold text-[#0F172A] tracking-tight leading-tight mt-1", largeValue ? "text-3xl sm:text-[32px]" : "text-2xl sm:text-[26px]")}>{value}</span>
          {subLabel && <span className={cn("text-[#64748B] font-medium mt-0.5", largeValue ? "text-xs" : "text-2xs")}>{subLabel}</span>}
        </div>
        <div
          className="w-10 h-10 rounded-2xl flex items-center justify-center flex-shrink-0 shadow-2xs"
          style={{ background: iconBg }}
        >
          <Icon size={20} style={{ color: iconColor }} strokeWidth={2.2} />
        </div>
      </div>
      {trend && (
        <div className="flex items-center gap-1.5 pt-1 border-t border-[#E2E8F0]/60">
          <div className={cn(
            "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold",
            trend.up ? "bg-[#BAE6FD] text-[#163D64]" : "bg-[#FEE2E2] text-[#991B1B]"
          )}>
            {trend.up ? <ChevronUp size={12} strokeWidth={2.5} /> : <ChevronDown size={12} strokeWidth={2.5} />}
            <span>{trend.value}</span>
          </div>
          <span className="text-3xs text-[#64748B] font-medium">vs periode lalu</span>
        </div>
      )}
    </div>
  );
}

/**
 * SectionHeader coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function SectionHeader({ title, actionLabel, actionHref }: { title: string; actionLabel?: string; actionHref?: string }) {
  return (
    <div className="flex items-center justify-between mb-3.5">
      <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] tracking-tight">{title}</h2>
      {actionLabel && actionHref && (
        <Link href={actionHref} className="flex items-center gap-1 text-xs font-bold text-[#0876CD] hover:text-[#163D64] transition-colors">
          <span>{actionLabel}</span>
          <ArrowRight size={13} strokeWidth={2.2} />
        </Link>
      )}
    </div>
  );
}

/**
 * StatusBadge coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex px-2.5 py-0.5 rounded-full text-2xs font-bold tracking-tight", getStatusColor(status))}>
      {status}
    </span>
  );
}

/**
 * ProgressBar coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function ProgressBar({ value, color = "#0876CD", height = 7 }: { value: number; color?: string; height?: number }) {
  return (
    <div className="w-full bg-[#EFEFEF] rounded-full overflow-hidden p-0.5 shadow-2xs" style={{ height }}>
      <div
        className="h-full rounded-full transition-all duration-500"
        style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: color }}
      />
    </div>
  );
}

/**
 * LoadingDashboard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function LoadingDashboard() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="card rounded-xl p-4 animate-pulse">
            <div className="h-3 bg-gray-200 rounded w-2/3 mb-2" />
            <div className="h-7 bg-gray-200 rounded w-1/2" />
          </div>
        ))}
      </div>
      <div className="card rounded-xl p-4 h-48 animate-pulse">
        <div className="h-4 bg-gray-200 rounded w-1/4 mb-4" />
        {[...Array(4)].map((_, i) => <div key={i} className="h-8 bg-gray-100 rounded mb-2" />)}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   PM DASHBOARD
═══════════════════════════════════════════════════════════════ */

/**
 * PMDashboard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function PMDashboard({ projects, loading, userId }: { projects: Project[]; loading: boolean; userId?: string | number }) {
  const [activeTab, setActiveTab] = useState<"overview" | "daily_tasks" | "weekly_targets">("overview");
  const today = localDateKey();

  // Klasifikasi proyek khusus PM: hanya proyek di mana dia menjadi PM atau yang dibuat sendiri
  const pmScopedProjects = useMemo(() => {
    if (!userId) return projects;
    const uid = String(userId);
    return projects.filter((p) => {
      const pmId = (p as any).project_manager_id ? String((p as any).project_manager_id) : "";
      const creatorId = (p as any).created_by_id ? String((p as any).created_by_id) : "";
      if (pmId || creatorId) {
        return pmId === uid || creatorId === uid;
      }
      return true;
    });
  }, [projects, userId]);

  if (loading) return <LoadingDashboard />;

  const total = pmScopedProjects.length;
  const active = pmScopedProjects.filter(p => ["ACTIVE", "IN_PROGRESS", "PLANNING", "STARTED"].includes((p.status || "").toUpperCase())).length;
  const completed = pmScopedProjects.filter(p => ["COMPLETED", "CLOSED", "DONE"].includes((p.status || "").toUpperCase())).length;
  const delayed = pmScopedProjects.filter(p => {
    const end = normalizeDateKey(p.end_date || p.planned_end_date);
    return end && end < today && !["COMPLETED", "CLOSED", "DONE"].includes((p.status || "").toUpperCase());
  }).length;
  const avgProgress = total > 0
    ? Math.round(pmScopedProjects.reduce((acc, p) => acc + (p.progress_percentage || p.progress || 0), 0) / total)
    : 0;

  const { todayCount, doneToday, overdueTasks } = personalDailyTaskSummary(
    personalDailyTaskRecords(pmScopedProjects, userId), today,
  );

  const timelineTasks = buildMainTaskTimeline(pmScopedProjects);

  // Derive Real Projects & Milestones for PM
  const projectSummaries: ProjectSummary[] = pmScopedProjects.slice(0, 8).map(p => ({
    id: p.id,
    name: p.project_name || p.name || `Proyek #${p.id}`,
    code: p.project_code || p.code,
    lifecycle_status: p.lifecycle_status,
    status: p.status,
  }));

  const projectMilestones: Record<string, MilestoneItem[]> = {};
  pmScopedProjects.forEach((p) => {
    const ms = p.milestones || [];
    projectMilestones[String(p.id)] = ms.map((m, idx) => ({
      id: m.id || idx + 1,
      stepNumber: idx + 1,
      title: m.name || `Milestone Gate ${idx + 1}`,
      points: [
        `Target Selesai: ${m.target_date || "Sesuai Jadwal"}`,
        `Status Verifikasi: ${m.status || (m.is_passed ? "COMPLETED" : "PENDING")}`,
      ],
      isActive: m.is_passed || idx === 0,
      status: m.is_passed ? "COMPLETED" : "PENDING",
    }));
  });

  const notStarted = Math.max(0, total - active - completed - delayed);
  const statusCounts: ProjectStatusCount[] = [
    { label: "Completed", count: completed, color: "#10B981" },
    { label: "In Progress", count: active, color: "#0EA5E9" },
    { label: "Not Started", count: notStarted, color: "#64748B" },
    { label: "Delayed", count: delayed, color: "#EF4444" },
  ];

  // Completion rates are derived directly from the active company projects.
  const industryRates: RateItem[] = pmScopedProjects.map((p, idx) => ({
    id: p.id || idx + 1,
    industry: p.project_name || p.name || `Proyek #${idx + 1}`,
    percentage: Number(p.progress_percentage || p.progress || 0),
  }));

  const healthScore = total === 0 ? 100 : delayed === 0 ? 100 : Math.max(0, Math.round(((total - delayed) / total) * 100));
  const healthStatus = delayed === 0 ? "On Track" : "Caution";
  const onTrackCount = Math.max(0, active - delayed);

  const pmTabs = (
    <div className="inline-flex w-full items-center gap-1 rounded-[18px] border border-[#E2E8F0] bg-white p-1.5 shadow-xs">
      <button
        type="button"
        onClick={() => setActiveTab("overview")}
        className={cn(
          "flex-1 sm:flex-none rounded-[14px] px-5 py-2.5 text-sm font-bold transition-colors",
          activeTab === "overview"
            ? "bg-[#0876CD] text-white shadow-sm"
            : "text-[#64748B] hover:bg-[#F4F7FF] hover:text-[#0876CD]"
        )}
      >
        Overview
      </button>
      <button
        type="button"
        onClick={() => setActiveTab("daily_tasks")}
        className={cn(
          "flex-1 sm:flex-none rounded-[14px] px-5 py-2.5 text-sm font-bold transition-colors",
          activeTab === "daily_tasks"
            ? "bg-[#0876CD] text-white shadow-sm"
            : "text-[#64748B] hover:bg-[#F4F7FF] hover:text-[#0876CD]"
        )}
      >
        Daily Task Staff
      </button>
      <button
        type="button"
        onClick={() => setActiveTab("weekly_targets")}
        className={cn(
          "flex-1 sm:flex-none rounded-[14px] px-5 py-2.5 text-sm font-bold transition-colors",
          activeTab === "weekly_targets"
            ? "bg-[#0876CD] text-white shadow-sm"
            : "text-[#64748B] hover:bg-[#F4F7FF] hover:text-[#0876CD]"
        )}
      >
        Weekly Target Staff
      </button>
    </div>
  );

  if (activeTab === "daily_tasks") {
    return (
      <div className="flex flex-col gap-5 pb-8">
        {pmTabs}
        <ExecutiveDailyTaskMonitor projects={pmScopedProjects} loading={loading} />
      </div>
    );
  }

  if (activeTab === "weekly_targets") {
    return (
      <div className="flex flex-col gap-5 pb-8">
        {pmTabs}
        <ExecutiveWeeklyTargetMonitor projects={pmScopedProjects} loading={loading} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 pb-8">
      {pmTabs}
      <section aria-labelledby="pm-dashboard-summary" className="rounded-2xl border border-[#CBD5E1] bg-[#F4F8FD] p-4 sm:p-5 flex flex-col gap-4 shadow-xs">
        <div className="flex items-center justify-between gap-3 border-b border-[#D5DCE8] pb-3">
          <div>
            <h2 id="pm-dashboard-summary" className="text-base sm:text-lg font-extrabold tracking-tight text-[#0F172A]">Summary</h2>
            <p className="mt-0.5 text-xs text-[#64748B]">Ringkasan proyek, kesehatan portofolio, dan tugas hari ini.</p>
          </div>
          <Link href="/projects" className="flex shrink-0 items-center gap-1 text-xs font-bold text-[#0876CD] hover:text-[#163D64] transition-colors">
            Lihat semua <ArrowRight size={13} strokeWidth={2.2} />
          </Link>
        </div>

        {/* ── Project Metrics ───────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <KpiCard label="Total Proyek" value={total} subLabel="semua status" icon={FolderKanban} iconBg="#E7F2FF" iconColor="#0876CD" largeValue />
          <KpiCard label="Aktif Berjalan" value={active} subLabel="in progress" icon={Activity} iconBg="#E7F2FF" iconColor="#0876CD" trend={active > 0 ? { value: `${active} proyek aktif`, up: true } : null} largeValue />
          <KpiCard label="Terlambat" value={delayed} subLabel="melewati deadline" icon={AlertTriangle} iconBg="#FEF2F2" iconColor="#DC2626" trend={delayed > 0 ? { value: `${delayed} perlu perhatian`, up: false } : null} largeValue />
          <KpiCard label="Rata-rata Progress" value={`${avgProgress}%`} subLabel="seluruh proyek" icon={Target} iconBg="#FAF5FF" iconColor="#7E22CE" largeValue />
        </div>

        {/* ── Portfolio Health ───────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 items-stretch">
          <ProjectDistributionGauge
            scorePercent={healthScore}
            statusLabel={healthStatus}
            onTrackCount={onTrackCount}
            cautiousCount={delayed}
            offTrackCount={0}
          />
          <ProjectDonutSummaryCard data={statusCounts} />
        </div>

        {/* ── Daily Task Summary ───────────────── */}
        <div className="bg-white border border-[#D5DCE8] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#E7F2FF] flex items-center justify-center text-[#163D64]">
                <Clock size={17} />
              </div>
              <h3 className="text-sm font-bold text-[#0F172A]">Tugas Operasional Hari Ini</h3>
            </div>
            <Link href="/tasks" className="flex items-center gap-1 text-xs font-semibold text-brand-green hover:text-brand-deep-green transition-colors">
              Buka task harian <ArrowRight size={12} />
            </Link>
          </div>

          <p className="text-xs leading-5 text-[#64748B]">Task milik Anda di perusahaan aktif, sesuai halaman Tugas Harian.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="min-h-24 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-center flex flex-col justify-center">
              <span className="text-3xl font-extrabold leading-none text-[#0F172A]">{todayCount}</span>
              <span className="text-xs text-[#64748B] mt-2 font-medium">Total Task Hari Ini</span>
            </div>
            <div className="min-h-24 p-4 rounded-xl bg-[#EFF7FF] border border-[#BAE6FD] text-center flex flex-col justify-center">
              <span className="text-3xl font-extrabold leading-none text-[#163D64]">{doneToday}</span>
              <span className="text-xs text-[#163D64] mt-2 font-semibold">Selesai Hari Ini</span>
            </div>
            <div className={cn(
              "min-h-24 p-4 rounded-xl text-center flex flex-col justify-center border",
              overdueTasks.length > 0 ? "bg-red-50 border-red-200 text-red-700" : "bg-[#F8FAFC] border-[#E2E8F0]"
            )}>
              <span className={cn("text-3xl font-extrabold leading-none", overdueTasks.length > 0 ? "text-red-600" : "text-[#0F172A]")}>
                {overdueTasks.length}
              </span>
              <span className={cn("text-xs mt-2", overdueTasks.length > 0 ? "text-red-600 font-semibold" : "text-[#64748B] font-medium")}>
                Terlambat / Carry-over
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Project completion and timeline ── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:items-stretch">
        <CompletionRateCard rates={industryRates} className="h-[520px] max-h-[72vh]" />
        <ProjectTimelineGantt
          title="Timeline Proyek"
          tasks={timelineTasks}
          totalWeeks={8}
          scrollable
          className="h-[520px] max-h-[72vh] flex flex-col !p-4 sm:!p-5"
        />
      </div>

      {/* ── Visual Analytics Row 4: Milestones Stepper & Project Selector ── */}
      <div className="w-full">
        <ProjectMilestoneCard projects={projectSummaries} milestones={projectMilestones} />
      </div>

      {/* ── Overdue tasks alert ───────────── */}
      {overdueTasks.length > 0 && (
        <section>
          <div className="card rounded-xl p-4 border-l-4 border-red-400 bg-red-50">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle size={16} className="text-red-600" />
              <span className="text-sm font-semibold text-red-700">{overdueTasks.length} Task Belum Selesai dari Hari Sebelumnya</span>
            </div>
            <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto">
              {overdueTasks.slice(0, 6).map(d => (
                <div key={d.id} className="flex items-center justify-between text-xs">
                  <span className="text-red-700 truncate flex-1">{d.title || d.activity_input || "Aktivitas"}</span>
                  <span className="text-red-500 ml-2 flex-shrink-0">{d.planned_date}</span>
                </div>
              ))}
            </div>
            <Link href="/tasks" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-900">
              Lihat task harian Anda <ArrowRight size={11} />
            </Link>
          </div>
        </section>
      )}

    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   FINANCE DASHBOARD
═══════════════════════════════════════════════════════════════ */

/**
 * FinanceDashboard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function FinanceDashboard({ finData, loading, financeAccess, canReadFinance }: {
  finData: FinanceDashboardData | null;
  loading: boolean;
  financeAccess: FrontendAccessContext;
  canReadFinance: boolean;
}) {
  if (loading || !finData) return <LoadingDashboard />;

  const { kpis, pendingItems, recentTransactions, projectSummaries } = finData;
  const urgentCount = pendingItems.filter(i => i.urgency === "urgent").length;

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* ── KPI Row ──────────────────────── */}
      <section>
        <SectionHeader title="Finance Overview" actionLabel="Lihat Detail" actionHref="/finance" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="Total Anggaran" value={formatMoney(kpis.totalBudget)}
            subLabel="budget proyek" icon={DollarSign} iconBg="#E7F2FF" iconColor="#0876CD"
          />
          <KpiCard
            label="Terpakai" value={formatMoney(kpis.usedBudget)}
            subLabel={`${kpis.budgetUtilization}% utilisasi`} icon={TrendingUp} iconBg="#E7F2FF" iconColor="#0876CD"
          />
          <KpiCard
            label="Sisa Anggaran" value={formatMoney(kpis.remainingBudget)}
            subLabel="tersedia" icon={Layers} iconBg="#FAF5FF" iconColor="#7E22CE"
          />
          <KpiCard
            label="Perlu Persetujuan" value={kpis.pendingRequests}
            subLabel={formatMoney(kpis.pendingAmount)} icon={Clock} iconBg="#FEF2F2" iconColor="#DC2626"
            trend={urgentCount > 0 ? { value: `${urgentCount} URGENT`, up: false } : null}
          />
        </div>
      </section>

      {/* ── Monthly Financial Run-Rate Chart ── */}
      {canReadFinance && <div className="w-full">
        <MonthlyStackedBarChart
          title="Status Arus Kas (Financial Run-Rate)"
          subtitle="Pantau Realized Value dan Project Cost Allocation Arsalynk"
          primaryLabel="Realisasi Kas (Jt)"
          secondaryLabel="Alokasi WIP / Biaya Proyek (Jt)"
          autoFetch={true}
          access={financeAccess}
        />
      </div>}

      {/* Finance reads the project budget aggregate; inventory remains owned by Inventory. */}
      <div className="grid grid-cols-1 gap-5 items-stretch">
        <BudgetCheckStatusCard
          title="Status Pengadaan Anggaran Proyek"
          statusLabel="PROJECT FUNDING"
          budgetLabel="Anggaran Pengadaan Disetujui"
          allocationLabel="Realisasi Pengadaan & Jasa:"
          allocationFormula="Biaya vendor, layanan, dan kebutuhan operasional proyek"
          remainingLabel="Sisa Anggaran Pengadaan"
          validLabel="Pengadaan masih dalam anggaran"
          invalidLabel="Pengadaan melebihi anggaran"
          materialBudget={kpis.totalBudget ?? 0}
          allocationCost={kpis.usedBudget ?? 0}
          remainingBudget={Math.max(0, (kpis.totalBudget ?? 0) - (kpis.usedBudget ?? 0))}
          isValid={(kpis.totalBudget ?? 0) >= (kpis.usedBudget ?? 0)}
        />
      </div>

      {/* ── Need Action Panel ──────────── */}
      {pendingItems.length > 0 && (
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Zap size={15} className="text-amber-500" />
            <h2 className="text-sm font-bold text-text-primary">Perlu Tindakan Segera</h2>
            <span className="ml-auto px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-2xs font-bold">{pendingItems.length}</span>
          </div>
          <div className="card rounded-xl overflow-hidden divide-y divide-text-tertiary/50">
            {pendingItems.slice(0, 8).map(item => (
              <div key={`${item.type}-${item.id}`} className={cn("flex items-center gap-3 px-4 py-3 hover:bg-bg-lighter/50 transition-colors", item.urgency === "urgent" && "border-l-2 border-red-400")}>
                <div className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", item.urgency === "urgent" ? "bg-red-500" : "bg-amber-400")} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-text-primary truncate">{item.label}</div>
                  <div className="text-2xs text-text-secondary">
                    {item.type === "funding" ? "Pengajuan Dana" : "Billing Termin"}
                    {item.project ? ` · ${item.project}` : ""}
                    {item.date ? ` · ${formatDate(item.date)}` : ""}
                  </div>
                </div>
                <div className="flex flex-col items-end flex-shrink-0">
                  <span className="text-sm font-bold text-text-primary">{formatMoney(item.amount)}</span>
                  <StatusBadge status={item.status} />
                </div>
                <Link href="/finance" className="btn-ghost text-brand-green text-xs px-2 py-1 ml-1">Review</Link>
              </div>
            ))}
          </div>
          {pendingItems.length > 8 && (
            <div className="mt-2 text-center">
              <Link href="/finance" className="text-xs text-brand-green hover:underline">
                Lihat {pendingItems.length - 8} item lainnya →
              </Link>
            </div>
          )}
        </section>
      )}

      {/* ── Budget Utilization per Project ── */}
      <section>
        <SectionHeader title="Utilisasi Anggaran per Proyek" actionLabel="Detail finance" actionHref="/finance" />
        <div className="card rounded-xl overflow-hidden">
          {projectSummaries.length === 0 ? (
            <div className="py-10 text-center text-sm text-text-secondary">Belum ada data anggaran proyek.</div>
          ) : (
            <div className="flex flex-col divide-y divide-text-tertiary/50">
              {projectSummaries.slice(0, 8).map(ps => (
                <div key={ps.projectId} className="px-4 py-3 hover:bg-bg-lighter/50 transition-colors">
                  <div className="mb-2 grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(180px,1fr)_minmax(180px,auto)] sm:gap-4 sm:items-center">
                    <span className="min-w-0 truncate text-sm font-medium text-text-primary">{ps.projectName}</span>
                    <div className="min-w-0 text-left sm:text-center">
                      <span className="block whitespace-nowrap text-xs text-text-secondary">{formatMoney(ps.spent)} / {formatMoney(ps.budget)}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 text-left sm:text-right">
                      <span className={cn("text-xs font-bold", ps.utilization > 90 ? "text-red-600" : ps.utilization > 70 ? "text-amber-600" : "text-brand-green")}>
                        {ps.utilization}%
                      </span>
                      {ps.pendingAmount > 0 && (
                        <span className="text-2xs text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md whitespace-nowrap">
                          + {formatMoney(ps.pendingAmount)} menunggu persetujuan
                        </span>
                      )}
                    </div>
                  </div>
                  <ProgressBar
                    value={ps.utilization}
                    color={ps.utilization > 90 ? "#DC2626" : ps.utilization > 70 ? "#D97706" : "#0876CD"}
                    height={5}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ── Recent Transactions ──────────── */}
      <section>
        <SectionHeader title="Transaksi Terbaru (Latest Transaction)" actionLabel="Lihat Detail" actionHref="/finance" />
        <div className="card rounded-xl overflow-hidden">
          {recentTransactions.length === 0 ? (
            <div className="py-10 text-center text-sm text-text-secondary">Belum ada transaksi.</div>
          ) : (
            <div className="table-scroll-wrapper">
              <table className="w-full text-sm min-w-[540px]">
                <thead>
                  <tr className="border-b border-text-tertiary bg-bg-lighter">
                    <th className="text-left text-xs font-semibold text-text-secondary px-3 py-2.5">Keterangan</th>
                    <th className="text-left text-xs font-semibold text-text-secondary px-3 py-2.5">Proyek</th>
                    <th className="text-left text-xs font-semibold text-text-secondary px-3 py-2.5">Tipe</th>
                    <th className="text-right text-xs font-semibold text-text-secondary px-3 py-2.5">Jumlah</th>
                    <th className="text-left text-xs font-semibold text-text-secondary px-3 py-2.5">Status</th>
                    <th className="text-left text-xs font-semibold text-text-secondary px-3 py-2.5">Tanggal</th>
                  </tr>
                </thead>
                <tbody>
                  {recentTransactions.map((t, i) => (
                    <tr key={`${t.type}-${t.id}`} className={cn("border-b border-text-tertiary/50 hover:bg-bg-lighter/50", i % 2 === 0 && "bg-white")}>
                      <td className="px-4 py-2.5 font-medium text-text-primary text-xs max-w-48 truncate">{t.label}</td>
                      <td className="px-4 py-2.5 text-text-secondary text-xs">{t.project || "-"}</td>
                      <td className="px-4 py-2.5">
                        <span className={cn("px-2 py-0.5 rounded text-2xs font-medium",
                          t.type === "cost" ? "bg-blue-100 text-blue-700" :
                            t.type === "funding" ? "bg-brand-light-green text-brand-deep-green" :
                              "bg-purple-100 text-purple-700"
                        )}>
                          {t.type === "cost" ? "Biaya" : t.type === "funding" ? "Funding" : "Billing"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-text-primary text-xs">{formatMoney(t.amount)}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={t.status} /></td>
                      <td className="px-4 py-2.5 text-text-secondary text-xs">{formatDate(t.date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   EXECUTIVE DASHBOARD
═══════════════════════════════════════════════════════════════ */

/**
 * ExecutiveDashboard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function ExecutiveDashboard({ projects, finData, loading, financeAccess, canReadFinance }: {
  projects: Project[];
  finData: FinanceDashboardData | null;
  loading: boolean;
  financeAccess: FrontendAccessContext;
  canReadFinance: boolean;
}) {
  const [activeTab, setActiveTab] = useState<"overview" | "daily_tasks" | "weekly_targets">("overview");
  const today = localDateKey();

  if (loading) return <LoadingDashboard />;

  const total = projects.length;
  const active = projects.filter(p => ["ACTIVE", "IN_PROGRESS", "PLANNING"].includes((p.status || "").toUpperCase())).length;
  const completed = projects.filter(p => ["COMPLETED", "CLOSED", "DONE"].includes((p.status || "").toUpperCase())).length;
  const delayed = projects.filter(p => {
    const end = normalizeDateKey(p.end_date || p.planned_end_date);
    return end && end < today && !["COMPLETED", "CLOSED", "DONE"].includes((p.status || "").toUpperCase());
  }).length;
  const avgProgress = total > 0
    ? Math.round(projects.reduce((acc, p) => acc + (p.progress_percentage || p.progress || 0), 0) / total)
    : 0;

  const kpis = finData?.kpis;
  const pendingCount = kpis?.pendingRequests || 0;
/**
 * urgentPending coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const urgentPending = (finData?.pendingItems || []).filter(i => i.urgency === "urgent").length;

  const timelineTasks = buildMainTaskTimeline(projects);

  // Clean empty state for expenses
  const topExpenses: ExpenseItem[] = [];

  // Derive Real Projects & Milestones
  const projectSummaries: ProjectSummary[] = projects.slice(0, 8).map(p => ({
    id: p.id,
    name: p.project_name || p.name || `Proyek #${p.id}`,
    code: p.project_code || p.code,
    lifecycle_status: p.lifecycle_status,
    status: p.status,
  }));

  const projectMilestones: Record<string, MilestoneItem[]> = {};
  projects.forEach((p) => {
    const ms = p.milestones || [];
    projectMilestones[String(p.id)] = ms.map((m, idx) => ({
      id: m.id || idx + 1,
      stepNumber: idx + 1,
      title: m.name || `Milestone Gate ${idx + 1}`,
      points: [
        `Target Selesai: ${m.target_date || "Sesuai Jadwal"}`,
        `Status Verifikasi: ${m.status || (m.is_passed ? "COMPLETED" : "PENDING")}`,
      ],
      isActive: m.is_passed || idx === 0,
      status: m.is_passed ? "COMPLETED" : "PENDING",
    }));
  });

  const notStarted = Math.max(0, total - active - completed - delayed);
  const statusCounts: ProjectStatusCount[] = [
    { label: "Completed", count: completed, color: "#10B981" },
    { label: "In Progress", count: active, color: "#0EA5E9" },
    { label: "Not Started", count: notStarted, color: "#64748B" },
    { label: "Delayed", count: delayed, color: "#EF4444" },
  ];

  const industryRates: RateItem[] = projects.map((p, idx) => ({
    id: p.id || idx + 1,
    industry: p.project_name || p.name || `Proyek #${idx + 1}`,
    percentage: Number(p.progress_percentage || p.progress || 0),
  }));

  const healthScore = total === 0 ? 100 : delayed === 0 ? 100 : Math.max(0, Math.round(((total - delayed) / total) * 100));
  const healthStatus = delayed === 0 ? "On Track" : "Caution";
  const onTrackCount = Math.max(0, active - delayed);

  const executiveTabs = (
    <div className="inline-flex w-full items-center gap-1 rounded-[18px] border border-[#E2E8F0] bg-white p-1.5 shadow-xs">
      <button
        type="button"
        onClick={() => setActiveTab("overview")}
        className={cn(
          "flex-1 sm:flex-none rounded-[14px] px-5 py-2.5 text-sm font-bold transition-colors",
          activeTab === "overview"
            ? "bg-[#0876CD] text-white shadow-sm"
            : "text-[#64748B] hover:bg-[#F4F7FF] hover:text-[#0876CD]"
        )}
      >
        Overview
      </button>
      <button
        type="button"
        onClick={() => setActiveTab("daily_tasks")}
        className={cn(
          "flex-1 sm:flex-none rounded-[14px] px-5 py-2.5 text-sm font-bold transition-colors",
          activeTab === "daily_tasks"
            ? "bg-[#0876CD] text-white shadow-sm"
            : "text-[#64748B] hover:bg-[#F4F7FF] hover:text-[#0876CD]"
        )}
      >
        Daily Task Staff
      </button>
      <button
        type="button"
        onClick={() => setActiveTab("weekly_targets")}
        className={cn(
          "flex-1 sm:flex-none rounded-[14px] px-5 py-2.5 text-sm font-bold transition-colors",
          activeTab === "weekly_targets"
            ? "bg-[#0876CD] text-white shadow-sm"
            : "text-[#64748B] hover:bg-[#F4F7FF] hover:text-[#0876CD]"
        )}
      >
        Weekly Target Staff
      </button>
    </div>
  );

  if (activeTab === "daily_tasks") {
    return (
      <div className="flex flex-col gap-5 pb-8">
        {executiveTabs}
        <ExecutiveDailyTaskMonitor projects={projects} loading={loading} />
      </div>
    );
  }

  if (activeTab === "weekly_targets") {
    return (
      <div className="flex flex-col gap-5 pb-8">
        {executiveTabs}
        <ExecutiveWeeklyTargetMonitor projects={projects} loading={loading} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 pb-8">
      {executiveTabs}
      {/* ── Executive KPI Row ─────────────── */}
      <section>
        <SectionHeader title="Company Overview" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard label="Total Proyek" value={total} subLabel={`${active} aktif`} icon={FolderKanban} iconBg="#E7F2FF" iconColor="#0876CD" />
          <KpiCard label="Overall Progress" value={`${avgProgress}%`} subLabel="rata-rata" icon={Activity} iconBg="#E7F2FF" iconColor="#0876CD" />
          <KpiCard label="Total Anggaran" value={kpis ? formatMoney(kpis.totalBudget) : "-"}
            subLabel={kpis ? `${kpis.budgetUtilization}% digunakan` : ""} icon={DollarSign} iconBg="#E7F2FF" iconColor="#0876CD" />
          <KpiCard label="Perlu Keputusan" value={pendingCount}
            subLabel={urgentPending > 0 ? `${urgentPending} URGENT` : "pending approval"} icon={CheckSquare} iconBg="#E7F2FF" iconColor="#0876CD"
            trend={urgentPending > 0 ? { value: `${urgentPending} butuh perhatian`, up: false } : null} />
        </div>
      </section>

      {/* ── Baris 1: Gauges & Distribusi Kesehatan Portofolio (2 Kolom) ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
        <ProjectDistributionGauge
          scorePercent={healthScore}
          statusLabel={healthStatus}
          onTrackCount={onTrackCount}
          cautiousCount={delayed}
          offTrackCount={0}
        />
        <ProjectDonutSummaryCard data={statusCounts} />
      </div>

      {/* ── Baris 1.5: Completion Rate by Project Cluster (Full Width di bawah 2 card) ── */}
      <div className="w-full">
        <CompletionRateCard rates={industryRates} />
      </div>

      {/* ── Baris 2: Tren Pendapatan & Biaya Bulanan (Monthly Stacked Run-Rate) ── */}
      {canReadFinance && <div className="w-full">
        <MonthlyStackedBarChart
          title="Monthly Financial Run-Rate (Pendapatan vs Beban Proyek)"
          subtitle="Analisis arus kas termin (Realized Revenue) vs alokasi biaya WIP/material per bulan fiskal"
          primaryLabel="Realisasi Kas (Jt)"
          secondaryLabel="Alokasi WIP / Biaya Proyek (Jt)"
          autoFetch={true}
          access={financeAccess}
        />
      </div>}

      {/* ── Baris 3: 5 Pengeluaran Biaya Terbesar ── */}
      <div className="w-full">
        <TopExpensesBarChart expenses={topExpenses} />
      </div>

      {/* ── Portfolio status — mengikuti komposisi kartu pada referensi SVG ── */}
      <section aria-label="Status portofolio proyek">
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          <KpiCard
            label="Selesai"
            value={completed}
            subLabel="proyek telah selesai"
            icon={CheckCircle2}
            iconBg="#DDF4E8"
            iconColor="#16835B"
          />
          <KpiCard
            label="Berjalan"
            value={active}
            subLabel="proyek sedang aktif"
            icon={Activity}
            iconBg="#DCEEFF"
            iconColor="#163D64"
          />
          <KpiCard
            label="Terlambat"
            value={delayed}
            subLabel="perlu perhatian"
            icon={AlertTriangle}
            iconBg="#FEE2E2"
            iconColor="#DC2626"
          />
          <KpiCard
            label="Lainnya"
            value={notStarted}
            subLabel="draft atau belum dimulai"
            icon={Layers}
            iconBg="#FFFFFF"
            iconColor="#64748B"
          />
        </div>
      </section>

      {/* ── Action Required ───────────────── */}
      {pendingCount > 0 && finData && (
        <section>
          <div className="card rounded-xl p-4 border-l-4 border-amber-400">
            <div className="flex items-center gap-2 mb-3">
              <Zap size={15} className="text-amber-500" />
              <span className="text-sm font-bold text-text-primary">Action Required — Financial Approvals</span>
              <span className="ml-auto px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-2xs font-bold">{pendingCount}</span>
            </div>
            <div className="grid grid-cols-3 gap-3 mb-3">
              <div className="text-center">
                <div className="text-lg font-bold text-text-primary">{kpis?.pendingRequests}</div>
                <div className="text-2xs text-text-secondary">Pending</div>
              </div>
              <div className="text-center">
                <div className="text-lg font-bold text-brand-green">{kpis?.approvedRequests}</div>
                <div className="text-2xs text-text-secondary">Approved</div>
              </div>
              <div className="text-center">
                <div className="text-lg font-bold text-red-600">{kpis?.rejectedRequests}</div>
                <div className="text-2xs text-text-secondary">Rejected</div>
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Link href="/finance" className="btn-primary text-xs py-1.5 px-3">Buka Finance Dashboard</Link>
              <Link href="/projects" className="btn-ghost text-xs py-1.5 px-3">Lihat Projects</Link>
            </div>
          </div>
        </section>
      )}

      {/* ── Project performance timeline — menggantikan grid kartu proyek ── */}
      <section>
        <SectionHeader title="Performance Proyek" actionLabel="Kelola semua proyek" actionHref="/projects" />
        <ProjectTimelineGantt
          title="Timeline Eksekusi Proyek"
          tasks={timelineTasks}
          totalWeeks={8}
          className="border-[#E2E8F0] rounded-2xl sm:rounded-[24px]"
        />
      </section>

      {/* ── Pemantauan Kehadiran & Utilisasi Tim ── */}
      <div className="w-full">
        <TeamAttendanceWidget />
      </div>

      {/* ── Financial Summary ─────────────── */}
      {kpis && (
        <section>
          <SectionHeader title="Ringkasan Keuangan" actionLabel="Detail finance" actionHref="/finance" />
          <div className="card rounded-xl p-4">
            <div className="flex flex-col gap-3">
              <div className="flex justify-between items-center">
                <span className="text-sm text-text-secondary">Total Anggaran</span>
                <span className="text-sm font-bold text-text-primary">{formatMoney(kpis.totalBudget)}</span>
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-text-secondary">Terpakai</span>
                  <span className="font-medium">{formatMoney(kpis.usedBudget)} ({kpis.budgetUtilization}%)</span>
                </div>
                <ProgressBar
                  value={kpis.budgetUtilization}
                  color={kpis.budgetUtilization > 90 ? "#DC2626" : kpis.budgetUtilization > 70 ? "#D97706" : "#0876CD"}
                  height={8}
                />
              </div>
              <div className="flex justify-between items-center pt-1 border-t border-text-tertiary/50">
                <span className="text-sm text-text-secondary">Sisa Anggaran</span>
                <span className={cn("text-sm font-bold", kpis.remainingBudget < kpis.totalBudget * 0.1 ? "text-red-600" : "text-brand-green")}>
                  {formatMoney(kpis.remainingBudget)}
                </span>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   CRM DASHBOARD
═══════════════════════════════════════════════════════════════ */

/**
 * CRMDashboard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function CRMDashboard({
  projects,
  crmData,
  crmDash,
  loading
}: {
  projects: Project[];
  crmData: CRMData | null;
  crmDash: CRMDashType;
  loading: boolean;
}) {
  if (loading) return <LoadingDashboard />;

  const opps = crmData?.opportunities || [];
  const activeOpps = opps.filter(o => !["CANCELLED", "CANCEL", "BATAL"].includes((o.status || "").toUpperCase()));
  const totalPipeline = Number(crmDash?.total_pipeline_value || crmDash?.weighted_project_value || 0);
  const winRate = Number(crmDash?.win_rate_percent || 0).toFixed(1);
  const inquiryCount = Number(crmDash?.total_inquiries ?? crmData?.inquiries?.length ?? 0);
  const ticketCount = Number(crmDash?.total_service_cases ?? crmData?.cases?.length ?? 0);
  const activeOpportunityCount = Number(crmDash?.active_opportunities ?? activeOpps.length);

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* ── KPI Row ── */}
      <section>
        <SectionHeader title="Pipeline & Commercial Overview" actionLabel="Kelola CRM" actionHref="/crm" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="Total Pipeline Deal"
            value={formatMoney(totalPipeline)}
            subLabel={`${activeOpportunityCount} deal aktif`}
            icon={DollarSign}
            iconBg="#E7F2FF"
            iconColor="#0876CD"
          />
          <KpiCard
            label="Win Rate"
            value={`${winRate}%`}
            subLabel="peluang konversi"
            icon={TrendingUp}
            iconBg="#E7F2FF"
            iconColor="#0876CD"
          />
          <KpiCard
            label="Inquiry Masuk"
            value={inquiryCount}
            subLabel="prospek calon klien"
            icon={Building2}
            iconBg="#FAF5FF"
            iconColor="#7E22CE"
          />
          <KpiCard
            label="Kasus Support & Garansi"
            value={ticketCount}
            subLabel="layanan purnajual"
            icon={ShieldAlert}
            iconBg="#FEF2F2"
            iconColor="#DC2626"
          />
        </div>
      </section>

      {/* ── Active Opportunities Table & Actions ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 card rounded-xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-text-primary">Opportunity & Pipeline Penjualan Aktif</h3>
            <Link href="/crm" className="text-xs font-semibold text-brand-green hover:underline">
              Buka CRM &rarr;
            </Link>
          </div>
          {activeOpps.length === 0 ? (
            <div className="py-8 text-center text-xs text-text-secondary">
              Belum ada opportunity aktif. Buka modul CRM untuk menambahkan prospek baru.
            </div>
          ) : (
            <div className="table-scroll-wrapper">
              <table className="w-full text-xs min-w-[500px]">
                <thead>
                  <tr className="border-b border-text-tertiary bg-gray-50/80 text-text-secondary font-semibold">
                    <th className="py-2 px-3 text-left">Nama Opportunity</th>
                    <th className="py-2 px-3 text-left">Tahap Pipeline</th>
                    <th className="py-2 px-3 text-right">Nilai Estimasi</th>
                    <th className="py-2 px-3 text-right">Probabilitas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {activeOpps.slice(0, 6).map(o => (
                    <tr key={o.id} className="hover:bg-brand-light-green/20">
                      <td className="py-2 px-3 font-medium text-text-primary">
                        <Link href="/crm" className="hover:underline text-brand-deep-green">
                          {o.opportunity_name || `Opportunity #${o.id}`}
                        </Link>
                      </td>
                      <td className="py-2 px-3">
                        <StatusBadge status={o.pipeline_stage || o.status || "OPEN"} />
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-text-primary">
                        {formatMoney(o.expected_amount)}
                      </td>
                      <td className="py-2 px-3 text-right text-brand-green font-bold">
                        {o.probability_percent || 50}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* ── Quick CRM Links & Projects ── */}
        <div className="card rounded-xl p-4 flex flex-col gap-3 justify-between">
          <div>
            <h3 className="text-sm font-bold text-text-primary mb-1">Aksi Cepat Commercial</h3>
            <p className="text-2xs text-text-secondary mb-3">Pintasan ke modul negosiasi & penawaran</p>
            <div className="flex flex-col gap-2">
              <Link
                href="/crm"
                className="flex items-center justify-between p-2.5 rounded-xl border border-text-tertiary/60 hover:bg-brand-light-green/30 transition-colors text-xs font-semibold text-brand-deep-green"
              >
                <span>➕ Buat Opportunity / Deal</span>
                <ArrowRight size={13} />
              </Link>
              <Link
                href="/crm"
                className="flex items-center justify-between p-2.5 rounded-xl border border-text-tertiary/60 hover:bg-brand-light-green/30 transition-colors text-xs font-semibold text-brand-deep-green"
              >
                <span>📐 Kalkulasi Estimasi HPP & Quotation</span>
                <ArrowRight size={13} />
              </Link>
              <Link
                href="/projects"
                className="flex items-center justify-between p-2.5 rounded-xl border border-text-tertiary/60 hover:bg-brand-light-green/30 transition-colors text-xs font-semibold text-brand-deep-green"
              >
                <span>📁 Lihat Daftar Proyek Terkait ({projects.length})</span>
                <ArrowRight size={13} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   STAFF DASHBOARD
═══════════════════════════════════════════════════════════════ */

/**
 * StaffDashboard coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function StaffDashboard({ projects, loading, overtimeSummary }: { projects: Project[]; loading: boolean; overtimeSummary: StaffOvertimeSummaryData | null }) {
  const today = localDateKey();

  if (loading) return <LoadingDashboard />;

  const allDailyTasks = projects.flatMap(p =>
    (p.main_tasks || []).flatMap(mt =>
      (mt.weekly_tasks || mt.weekly_plans || []).flatMap(wt =>
        (wt.daily_tasks || []).map(d => ({
          ...d,
          projectName: p.project_name || p.name || `Proyek #${p.id}`,
          projectCode: p.project_code || p.code || "PRJ",
        }))
      )
    )
  );

  const todayTasks = allDailyTasks.filter(d => d.planned_date === today);
  const completedToday = todayTasks.filter(d => ["COMPLETED", "DONE"].includes((d.status || "").toUpperCase())).length;
  const overdueTasks = allDailyTasks.filter(d => {
    const pd = d.planned_date;
    return pd && pd < today && !["COMPLETED", "DONE"].includes((d.status || "").toUpperCase());
  });
  const activeProjects = projects.filter(p => ["ACTIVE", "IN_PROGRESS", "STARTED"].includes((p.status || "").toUpperCase()));
  const pendingSubmissions = allDailyTasks.filter(d =>
    !["COMPLETED", "DONE"].includes((d.status || "").toUpperCase()) || !String(d.output_result || "").trim()
  );

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* ── KPI Row ── */}
      <section>
        <SectionHeader title="Workspace Harian Saya" actionLabel="Kelola semua task" actionHref="/tasks" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="Tugas Hari Ini"
            value={todayTasks.length}
            subLabel="sesi kerja terjadwal"
            icon={CheckSquare}
            iconBg="#E7F2FF"
            iconColor="#0876CD"
          />
          <KpiCard
            label="Selesai Hari Ini"
            value={completedToday}
            subLabel={`${todayTasks.length > 0 ? Math.round((completedToday / todayTasks.length) * 100) : 0}% tuntas`}
            icon={CheckCircle2}
            iconBg="#E7F2FF"
            iconColor="#0876CD"
          />
          <KpiCard
            label="Perlu Perhatian"
            value={overdueTasks.length}
            subLabel="tugas carry-over"
            icon={AlertTriangle}
            iconBg="#FEF2F2"
            iconColor="#DC2626"
            trend={overdueTasks.length > 0 ? { value: `${overdueTasks.length} terlambat`, up: false } : null}
          />
          <KpiCard
            label="Proyek Aktif"
            value={activeProjects.length}
            subLabel="sedang berjalan"
            icon={FolderKanban}
            iconBg="#FAF5FF"
            iconColor="#7E22CE"
          />
        </div>
      </section>

      <section>
        <SectionHeader title="Ringkasan Lembur Saya" actionLabel="Catat timesheet" actionHref="/tasks" />
        <StaffOvertimeSummary initialSummary={overtimeSummary} />
      </section>

      {/* ── Today's Tasks List ── */}
      <section className="card rounded-[24px] p-4 flex flex-col gap-3 border border-[#E2E8F0]">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-sm font-bold text-text-primary">Daftar Aktivitas Terjadwal Hari Ini</h3>
          <div className="flex items-center gap-2">
            <Link
              href="/tasks"
              className="btn-primary text-xs py-1.5 px-3 gap-1 font-semibold shadow-xs"
            >
              <CheckSquare size={13} /> Kirim Laporan Task
            </Link>
            <Link
              href="/tasks"
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-semibold text-brand-green transition-colors hover:bg-brand-light-green/40"
              title="Buka Task Manager"
            >
              Task Manager <ArrowRight size={13} />
            </Link>
          </div>
        </div>
        {todayTasks.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-secondary flex flex-col items-center gap-2">
            <CheckCircle2 size={28} className="opacity-30 text-brand-green" />
            <span>Tidak ada tugas terjadwal khusus hari ini. Periksa daftar tugas di Task Manager.</span>
            <Link href="/tasks" className="btn-primary mt-2 text-xs py-1.5 px-3">Buka Semua Task</Link>
          </div>
        ) : (
          <div className="table-scroll-wrapper">
            <table className="w-full text-xs min-w-[620px]">
              <thead>
                <tr className="border-b border-text-tertiary bg-gray-50/80 text-text-secondary font-semibold">
                  <th className="py-2 px-3 text-left">Proyek</th>
                  <th className="py-2 px-3 text-left">Aktivitas</th>
                  <th className="py-2 px-3 text-left">Waktu</th>
                  <th className="py-2 px-3 text-left">Status</th>
                  <th className="py-2 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {todayTasks.slice(0, 8).map(d => {
                  const isDone = ["COMPLETED", "DONE"].includes((d.status || "").toUpperCase());
                  return (
                    <tr key={d.id} className={cn("hover:bg-brand-light-green/20", isDone && "bg-brand-light-green/30")}>
                      <td className="py-2 px-3 align-top">
                        <span className="block max-w-[240px] whitespace-normal break-words font-semibold leading-4 text-text-primary">{d.projectName}</span>
                        <span className="mt-0.5 block text-2xs text-text-secondary">{d.projectCode}</span>
                      </td>
                      <td className="py-2 px-3 align-top">
                        <span className={cn("block whitespace-normal break-words font-medium leading-4", isDone && "line-through text-text-secondary")}>
                          {d.title || d.activity_input || "Aktivitas"}
                        </span>
                        {d.output_result && (
                          <span className="mt-0.5 block whitespace-normal break-words text-2xs leading-4 text-brand-deep-green">Output: {d.output_result}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-text-secondary whitespace-nowrap">
                        {d.time_slot || "Hari ini"}
                      </td>
                      <td className="py-2 px-3">
                        <StatusBadge status={d.status || "PENDING"} />
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <Link href="/tasks" className="btn-ghost inline-flex items-center gap-1 py-1 px-2 text-xs text-brand-green">
                          Kelola <ArrowRight size={12} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between gap-4 flex-wrap border-t border-[#E2E8F0] pt-3">
          <Link
            href="/tasks#task-submission"
            className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[#D9E5FF] bg-[#F3F8FF] px-3 text-xs font-semibold text-[#0876CD] transition-colors hover:bg-[#E7F2FF]"
            aria-label={`Pengajuan tugas, ${pendingSubmissions.length} perlu dilengkapi`}
            title="Pengajuan tugas"
          >
            <FileText size={15} aria-hidden="true" />
            <span className="sr-only">Pengajuan tugas</span>
            <span>{pendingSubmissions.length}</span>
            <span className="sr-only">perlu dilengkapi</span>
          </Link>
        </div>
      </section>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   MAIN DASHBOARD CLIENT — Role Router
═══════════════════════════════════════════════════════════════ */

/**
 * DashboardClient coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
export default function DashboardClient() {
  const { userRole, user, company } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [finData, setFinData] = useState<FinanceDashboardData | null>(null);
  const [crmData, setCrmData] = useState<CRMData | null>(null);
  const [crmDash, setCrmDash] = useState<CRMDashType>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staffOvertimeSummary, setStaffOvertimeSummary] = useState<StaffOvertimeSummaryData | null>(null);
  const [allowedWidgets, setAllowedWidgets] = useState<string[]>([]);
  const [hrSummary, setHrSummary] = useState<Record<string, any> | null>(null);

  // Marka+ Request Card & Ticketing States
  const [isNewRequestModalOpen, setIsNewRequestModalOpen] = useState(false);
  const [isSuccessModalOpen, setIsSuccessModalOpen] = useState(false);
  const [successRequestData, setSuccessRequestData] = useState<any>(null);
  const [selectedReviewRequest, setSelectedReviewRequest] = useState<any>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const enabledModules = new Set((user?.enabled_modules || []).map((module) => module.toUpperCase()));
  const moduleAssignments: any[] = Array.isArray((user as any)?.module_assignments)
    ? (user as any).module_assignments
    : [];
  const permissionOverrides: any[] = Array.isArray((user as any)?.permission_overrides)
    ? (user as any).permission_overrides
    : [];
  const requestsAssignments = moduleAssignments.filter((assignment) =>
    String(assignment.module_code || "").toUpperCase() === "REQUESTS"
    && String(assignment.status || "").toUpperCase() === "ACTIVE"
    && (assignment.profile_id
      ? Boolean(assignment.profile_active) && String(assignment.profile_code || "").toUpperCase().startsWith("REQUESTS:")
      : !assignment.profile_code && assignment.tier_level !== null && assignment.tier_level !== undefined
        && String(assignment.tier_level).trim() !== '' && Number.isInteger(Number(assignment.tier_level))
        && Number(assignment.tier_level) >= 0 && Number(assignment.tier_level) <= 3)
  );
  const hasRequestsCapability = (capability: "READ" | "WRITE") => {
    if (!requestsAssignments.length) return false;
    const override = permissionOverrides.find((item) =>
      String(item.module_code || "").toUpperCase() === "REQUESTS"
      && String(item.action_code || "").toUpperCase() === capability
    );
    if (String(override?.effect || "").toUpperCase() === "DENY") return false;
    if (String(override?.effect || "").toUpperCase() === "ALLOW") return true;
    return requestsAssignments.some((assignment) => {
      const permissionField = capability === "READ" ? "allow_read" : "allow_write";
      if (typeof assignment[permissionField] === "boolean") return assignment[permissionField];
      const capabilities = new Set<string>(Array.isArray(assignment.capability_codes)
        ? assignment.capability_codes.map((item: unknown) => String(item).toUpperCase())
        : []);
      return capabilities.has(capability) || capabilities.has(`REQUESTS:${capability}`);
    });
  };
  const userProfileWidgets: string[] = Array.isArray((user as any)?.dashboard_widgets)
    ? ((user as any).dashboard_widgets as string[])
    : [];
  const canUseProjects = userRole === "super_admin" || enabledModules.has("PROJECTS");
  const canUseFinance = userRole === "super_admin" || enabledModules.has("FINANCE");
  const canUseCrm = userRole === "super_admin" || enabledModules.has("CRM");
  const canUseInventory = userRole === "super_admin" || enabledModules.has("INVENTORY");
  const companyHasRequests = enabledModules.has("REQUESTS") || enabledModules.has("HRMS");
  const canReadRequests = userRole !== "super_admin" && companyHasRequests && hasRequestsCapability("READ");
  const canWriteRequests = canReadRequests && hasRequestsCapability("WRITE");
  const apiAccessContext = {
    enabledModules: user?.enabled_modules,
    delegatedModules: user?.delegated_modules,
    moduleAccess: user?.module_access,
    moduleAccessModes: user?.module_access_modes,
    moduleAssignments: user?.module_assignments,
    permissionOverrides: user?.permission_overrides,
    activeRoleCode: user?.active_role_code,
    isSuperAdmin: userRole === "super_admin",
    dashboardWidgets: allowedWidgets.length > 0 ? allowedWidgets : userProfileWidgets,
  };
  const canSectionProjects = canRequestDashboardSection("projects", apiAccessContext);
  const canSectionFinance = canRequestDashboardSection("finance", apiAccessContext);
  const canSectionCrm = canRequestDashboardSection("crm", apiAccessContext);
  const canReadFinance = canRequestApi("/api/v1/finance/customer-receipts/", apiAccessContext);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setLoadError(null);
    if (userRole === "super_admin" && !company) {
      setProjects([]);
      setFinData(null);
      setCrmData(null);
      setCrmDash({});
      setAllowedWidgets([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const widgetHintSet = new Set(
        (allowedWidgets.length > 0 ? allowedWidgets : userProfileWidgets).map((w) => String(w).toUpperCase())
      );
      const hasExecHint = userRole === "executive" || widgetHintSet.has("DASH_EXECUTIVE");
      const shouldLoadFullProjectWbs = hasExecHint || userRole === "pm" || widgetHintSet.has("DASH_PROJECTS");
      const hasFinanceHint = userRole === "finance" || hasExecHint || widgetHintSet.has("DASH_FINANCE");
      const hasCrmHint = (userRole === "crm" && canSectionCrm) || widgetHintSet.has("DASH_CRM");
      const mayReadProjectDashboard =
        ["pm", "om", "executive", "staff", "crm"].includes(userRole) ||
        widgetHintSet.has("DASH_PERSONAL") ||
        widgetHintSet.has("DASH_PROJECTS") ||
        hasExecHint ||
        canSectionProjects;

      const primarySections: Array<"projects" | "finance" | "crm"> = [];
      // Executive & PM Weekly Target must use the same paginated project loader as
      // Staff Weekly; the dashboard bootstrap projection omits Weekly fields.
      if (canSectionProjects && mayReadProjectDashboard && (userRole !== "crm" || !canSectionCrm) && !shouldLoadFullProjectWbs) {
        primarySections.push("projects");
      }
      if (hasFinanceHint && canSectionFinance) primarySections.push("finance");
      if (hasCrmHint && canSectionCrm) primarySections.push("crm");

      // One BFF request provides the above-the-fold datasets. Express performs
      // the underlying reads concurrently while preserving tenant and RBAC scope.
      const primary = await loadDashboardBootstrap(primarySections, {
        ...apiAccessContext,
        enabledModules: user?.enabled_modules,
      });
      if (Array.isArray(primary.allowed_widgets) && primary.allowed_widgets.length > 0) {
        setAllowedWidgets(primary.allowed_widgets);
      } else if (userProfileWidgets.length > 0) {
        setAllowedWidgets(userProfileWidgets);
      }
      setHrSummary(((primary as any).hr_summary as Record<string, any>) ?? null);

      const primaryTasks: Promise<void>[] = [];
      if (shouldLoadFullProjectWbs && canUseProjects && mayReadProjectDashboard) {
        primaryTasks.push(loadAllProjects(user?.enabled_modules || [], undefined, apiAccessContext).then(setProjects));
      }
      if (primary.projects) {
        if (userRole === "staff") setStaffOvertimeSummary(primary.projects.overtimeSummary ?? null);
        primaryTasks.push(loadAllProjects(user?.enabled_modules || [], primary.projects, apiAccessContext).then(setProjects));
      }
      else if (!canUseProjects || !mayReadProjectDashboard) setProjects([]);
      if (primary.finance) primaryTasks.push(loadFinanceDashboard(user?.enabled_modules || [], primary.finance, apiAccessContext).then(setFinData));
      if (primary.crm) primaryTasks.push(loadCRMData(user?.enabled_modules || [], primary.crm, apiAccessContext).then((crm) => {
        setCrmData(crm.data);
        setCrmDash(crm.dashboard || {});
      }));
      await Promise.all(primaryTasks);

      // Lower-priority sections are requested only after primary widgets render.
      const effectiveWidgets = new Set(
        (primary.allowed_widgets || userProfileWidgets).map((w) => String(w).toUpperCase())
      );
      const deferredSections: Array<"projects" | "finance" | "crm"> = [];
      if ((hasExecHint || effectiveWidgets.has("DASH_CRM")) && canSectionCrm && !primarySections.includes("crm")) {
        deferredSections.push("crm");
      }
      if ((effectiveWidgets.has("DASH_FINANCE") || effectiveWidgets.has("DASH_EXECUTIVE")) && canSectionFinance && !primarySections.includes("finance")) {
        deferredSections.push("finance");
      }
      if ((userRole === "crm" || effectiveWidgets.has("DASH_PROJECTS") || effectiveWidgets.has("DASH_PERSONAL")) && canSectionProjects && !primarySections.includes("projects") && !shouldLoadFullProjectWbs) {
        deferredSections.push("projects");
      }
      if (deferredSections.length) {
        const schedule = typeof window !== "undefined" && "requestIdleCallback" in window
          ? (callback: () => void) => (window as any).requestIdleCallback(callback, { timeout: 1500 })
          : (callback: () => void) => window.setTimeout(callback, 200);
        schedule(() => {
          void loadDashboardBootstrap(deferredSections, {
            ...apiAccessContext,
            enabledModules: user?.enabled_modules,
            dashboardWidgets: Array.from(effectiveWidgets),
          }).then(async (deferred) => {
            if (deferred.projects) setProjects(await loadAllProjects(user?.enabled_modules || [], deferred.projects, apiAccessContext));
            if (deferred.finance) setFinData(await loadFinanceDashboard(user?.enabled_modules || [], deferred.finance, apiAccessContext));
            if (deferred.crm) {
              const crm = await loadCRMData(user?.enabled_modules || [], deferred.crm, apiAccessContext);
              setCrmData(crm.data);
              setCrmDash(crm.dashboard || {});
            }
          }).catch((error: any) => {
            const message = error?.response?.data?.error?.message || error?.response?.data?.detail || error?.message;
            if (message) setLoadError(`Data sekunder belum dapat dimuat: ${message}`);
          });
        });
      }
    } catch (error: any) {
      const message = error?.response?.data?.error?.message || error?.response?.data?.detail || error?.message || "Gagal memuat dashboard";
      setLoadError(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userRole, user?.active_role_code, user?.delegated_modules, user?.enabled_modules, canUseProjects, canUseFinance, canUseCrm]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  /* ── Role-specific title & subtitle ─── */
  const titles: Record<string, { title: string; subtitle: string }> = {
    super_admin: { title: "Governance Dashboard", subtitle: "Kelola company dan aktivasi modul tanpa mengubah data operasional" },
    company_tenant: { title: "Administrasi Tenant & Grup", subtitle: "Kelola seluruh anak usaha (PT), pengguna, dan struktur akses di dalam tenant Anda" },
    company_admin: { title: "Company Administration", subtitle: "Kelola user, role, dan operasional company Anda" },
    executive: { title: "Executive Dashboard", subtitle: "Company-wide overview — semua proyek & keuangan" },
    om: { title: "Operational Manager Dashboard", subtitle: "Monitoring proyek, pelaksanaan, dan laporan operasional" },
    pm: { title: "Project Manager Dashboard", subtitle: "Monitoring proyek & task operasional Anda" },
    finance: { title: "Finance Dashboard", subtitle: "Monitoring keuangan, anggaran & approval" },
    crm: { title: "CRM & Sales Dashboard", subtitle: "Monitoring pipeline, deal & aktivitas CRM" },
    staff: { title: "Personal Workspace", subtitle: "Ringkasan tugas & jadwal harian Anda" },
  };

  const projectsAssignment = moduleAssignments.find((assignment) =>
    String(assignment.module_code || "").toUpperCase() === "PROJECTS"
    && String(assignment.status || "").toUpperCase() === "ACTIVE"
  );
  const effectiveTitleRole = (() => {
    if (userRole === "super_admin" || userRole === "company_tenant" || userRole === "company_admin") return userRole;
    if (userRole === "crm" && !canSectionCrm) {
      if (canSectionFinance) return "finance";
      if (canSectionProjects) {
        const tier = Number(projectsAssignment?.tier_level ?? 3);
        return tier === 0 ? "executive" : tier === 1 ? "pm" : "staff";
      }
      return "staff";
    }
    if (userRole === "finance" && !canSectionFinance) {
      if (canSectionCrm) return "crm";
      if (canSectionProjects) {
        const tier = Number(projectsAssignment?.tier_level ?? 3);
        return tier === 0 ? "executive" : tier === 1 ? "pm" : "staff";
      }
      return "staff";
    }
    return userRole;
  })();

  const { title, subtitle } = titles[effectiveTitleRole] || titles.staff;
  const displayName = user?.full_name || user?.email?.split("@")[0] || "User";

  return (
    <div className="flex flex-col gap-5">
      {loadError && (
        <div role="alert" className="rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          Data dashboard tidak dapat dimuat lengkap: {loadError}
        </div>
      )}
      {/* ── Page Header ─────────────────── */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-brand-deep-green">{title}</h1>
          <p className="text-xs text-text-secondary mt-0.5">
            Selamat {new Date().getHours() < 11 ? "pagi" : new Date().getHours() < 15 ? "siang" : new Date().getHours() < 19 ? "sore" : "malam"}, <span className="font-medium">{displayName}</span>! Lihat update terbaru di sektor {title.replace(" Dashboard", "")} hari ini.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWriteRequests && <button
            onClick={() => setIsNewRequestModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-[#163D64] hover:bg-[#163D64] text-white text-xs font-extrabold shadow-sm hover:shadow-md transition-all select-none"
          >
            <Sparkles size={14} className="text-[#E7F2FF]" />
            <span>Request Card</span>
          </button>}
          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="btn-ghost gap-1.5 text-xs flex-shrink-0"
            aria-label="Refresh data"
          >
            <RefreshCw size={13} className={cn(refreshing && "animate-spin")} />
            {refreshing ? "Memuat..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* ── General Manager (GM) & Multi-Module 3-Tier Leadership Banner ── */}
      {(user?.role_level === "GM" ||
        Object.keys(((user as any)?.module_assignments || {}) as Record<string, any>).length > 0) && (
        <div className="rounded-[20px] border border-[#DCE8F8] bg-gradient-to-r from-[#F0F7FF] via-white to-[#F8FAFC] p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#163D64] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                <Layers size={11} />{" "}
                {user?.role_level === "GM"
                  ? "General Manager (GM) Operational Umbrella"
                  : "Multi-Module 3-Tier Position"}
              </div>
              <h2 className="mt-1 text-sm font-bold text-[#0F172A]">
                Cakupan Kepemimpinan & Penugasan Modul Aktif
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.values(((user as any)?.module_assignments || {}) as Record<string, any>)
                .reduce((acc: any[], assignment: any) => {
                  const rawCode = String(assignment.module_code || "").toUpperCase();
                  const unifiedCode = ["HR", "HRMS", "REQUESTS"].includes(rawCode) ? "HR" : rawCode;
                  const existingIdx = acc.findIndex((item) => item.module_code === unifiedCode);
                  if (existingIdx >= 0) {
                    if (Number(assignment.tier_level) < Number(acc[existingIdx].tier_level)) {
                      acc[existingIdx] = { ...assignment, module_code: unifiedCode };
                    }
                  } else {
                    acc.push({ ...assignment, module_code: unifiedCode });
                  }
                  return acc;
                }, [])
                .map((assignment: any) => (
                  <span
                    key={assignment.module_code}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#163D64]"
                  >
                    <span className="font-extrabold">{assignment.module_code}</span>
                    <span className="text-[#64748B]">•</span>
                    <span>
                      {assignment.tier_level === 0
                        ? "GM Oversight"
                        : `Level ${assignment.tier_level} (${
                            Number(assignment.tier_level) === 1
                              ? "Manager / Lead"
                              : Number(assignment.tier_level) === 2
                                ? "Supervisor / Staff"
                                : "Staff Operasional"
                          })`}
                    </span>
                  </span>
                ),
              )}
              {user?.role_level === "GM" &&
                Object.keys(((user as any)?.module_assignments || {}) as Record<string, any>).length === 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-900">
                    Payung Koordinasi Lintas Modul ({user?.department_name || "General Manager"})
                  </span>
                )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modular & Multi-Role Dashboard Content ── */}
      {(() => {
        const activeWidgetSet = new Set(
          (allowedWidgets.length > 0 ? allowedWidgets : userProfileWidgets).map((w) =>
            String(w).toUpperCase()
          )
        );
        const hasModularConfig = activeWidgetSet.size > 0 && userRole !== "super_admin" && userRole !== "company_tenant" && userRole !== "company_admin";

        const showExec = hasModularConfig
          ? activeWidgetSet.has("DASH_EXECUTIVE")
          : userRole === "executive";
        const showProjects = hasModularConfig
          ? activeWidgetSet.has("DASH_PROJECTS") && !showExec
          : userRole === "pm" || userRole === "om";
        const showFinance = hasModularConfig
          ? activeWidgetSet.has("DASH_FINANCE") && !showExec
          : userRole === "finance";
        const showCrm = hasModularConfig
          ? activeWidgetSet.has("DASH_CRM")
          : userRole === "crm";
        const showInventory = hasModularConfig
          ? activeWidgetSet.has("DASH_INVENTORY") && canUseInventory
          : userRole === "om" && canUseInventory;
        const showHr = activeWidgetSet.has("DASH_HR");
        const showPersonal = hasModularConfig
          ? activeWidgetSet.has("DASH_PERSONAL") &&
            (!showExec && !showProjects)
          : userRole === "staff";

        return (
          <>
            {userRole === "super_admin" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <KpiCard label="Akses Global" value="Read-only" subLabel="Data operasional lintas company" icon={ShieldAlert} />
                <KpiCard label="Module Governance" value="Per Company" subLabel="Aktivasi read/write terpisah" icon={Layers} />
                <KpiCard label="Kelola Company" value="Open" subLabel="Buka Company & Access" icon={Building2} onClick={() => window.location.assign('/administration')} />
              </div>
            )}
            {userRole === "company_tenant" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <KpiCard label="Peta Struktur Tenant" value="Multi-PT" subLabel="Pantau seluruh perusahaan di bawah tenant Anda" icon={Building2} onClick={() => window.location.assign('/administration')} />
                <KpiCard label="Manajemen Pengguna" value="Kelola" subLabel="Atur admin perusahaan dan user lintas PT dalam tenant" icon={Users} onClick={() => window.location.assign('/administration')} />
                <KpiCard label="Isolasi Tenant" value="Terbatas" subLabel="Akses penuh khusus perusahaan di dalam tenant Anda" icon={ShieldAlert} />
              </div>
            )}
            {userRole === "company_admin" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <KpiCard label="User & Role" value="Kelola" subLabel="Atur user dan akses personal company" icon={Users} onClick={() => window.location.assign('/administration')} />
                <KpiCard label="Company Modules" value="Delegasi" subLabel="Hanya modul yang telah disetujui Super Admin" icon={Layers} onClick={() => window.location.assign('/administration')} />
                <KpiCard label="Operational Data" value="Scoped" subLabel="Gunakan role operasional terpisah bila diperlukan" icon={ShieldAlert} />
              </div>
            )}
            {showExec && (
              <ExecutiveDashboard projects={projects} finData={finData} loading={loading} financeAccess={apiAccessContext} canReadFinance={canReadFinance} />
            )}
            {showProjects && (
              <PMDashboard projects={projects} loading={loading} userId={user?.id} />
            )}
            {showFinance && (
              <FinanceDashboard finData={finData} loading={loading} financeAccess={apiAccessContext} canReadFinance={canReadFinance} />
            )}
            {showCrm && (
              <CRMDashboard
                projects={projects}
                crmData={crmData}
                crmDash={crmDash}
                loading={loading}
              />
            )}
            {showInventory && (
              <section className="rounded-[20px] border border-[#CBD5E1] bg-gradient-to-r from-[#E7F2FF]/80 via-white to-[#F8FAFC] p-5 shadow-2xs">
                <SectionHeader
                  title="Inventori, Gudang & Aset Operasional (DASH_INVENTORY)"
                  actionLabel="Buka Pusat Kendali Inventori"
                  actionHref="/inventory"
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <KpiCard
                    label="Gudang & Mutasi Stok"
                    value="Aktif"
                    subLabel="Canonical Stock Identity (K) & FIFO/Moving Avg"
                    icon={Layers}
                    onClick={() => window.location.assign("/inventory")}
                  />
                  <KpiCard
                    label="Transfer Transit & Reservasi"
                    value="3-Event"
                    subLabel="Dispatch Transit, Receive & 2-Stage Reservation"
                    icon={Activity}
                    onClick={() => window.location.assign("/inventory")}
                  />
                  <KpiCard
                    label="Kapitalisasi Aset & Custodian"
                    value="Tersinkron"
                    subLabel="Konversi inventori ke Register Aset Tetap"
                    icon={CheckCircle2}
                    onClick={() => window.location.assign("/inventory")}
                  />
                </div>
              </section>
            )}
            {showHr && (
              <section className="rounded-[20px] border border-[#CBD5E1] bg-gradient-to-r from-[#E7F2FF]/80 via-white to-[#F8FAFC] p-5 shadow-2xs">
                <SectionHeader
                  title="HR & Payroll — Lembur, Meeting & Request (DASH_HR)"
                  actionLabel="Buka Modul HR"
                  actionHref="/hr"
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <KpiCard
                    label={hrSummary?.tier === 1 ? "Menunggu Final Approval Lembur" : hrSummary?.tier === 2 ? "Lembur Perlu Verifikasi" : "Lembur Saya Pending"}
                    value={hrSummary?.tier === 1 ? (hrSummary.pending_final_overtimes ?? 0) : hrSummary?.tier === 2 ? (hrSummary.unverified_overtimes ?? 0) : (hrSummary?.my_pending_overtimes ?? 0)}
                    subLabel="Pengajuan lembur SDM"
                    icon={Activity}
                    onClick={() => window.location.assign("/hr")}
                  />
                  <KpiCard
                    label={hrSummary?.tier === 1 ? "Draft Payroll (HR-ACC)" : hrSummary?.tier === 2 ? "Lembur APPROVED Belum Masuk Payroll" : "Meeting HR Terundang"}
                    value={hrSummary?.tier === 1 ? (hrSummary.draft_payroll_runs ?? 0) : hrSummary?.tier === 2 ? (hrSummary.approved_unbilled_overtimes ?? 0) : (hrSummary?.my_upcoming_meetings ?? 0)}
                    subLabel={hrSummary?.tier === 3 ? "Undangan meeting HR" : "Antrean proses payroll"}
                    icon={Layers}
                    onClick={() => window.location.assign("/hr")}
                  />
                  <KpiCard
                    label={hrSummary?.tier === 1 ? "Karyawan Aktif" : hrSummary?.tier === 2 ? "Meeting Perlu Notulensi" : "Status Slip Gaji Terakhir"}
                    value={hrSummary?.tier === 1 ? (hrSummary.active_employees_count ?? 0) : hrSummary?.tier === 2 ? (hrSummary.meetings_need_minutes ?? 0) : (hrSummary?.my_latest_payslip_status ?? "-")}
                    subLabel="Sinkronisasi HR & Finance"
                    icon={CheckCircle2}
                    onClick={() => window.location.assign("/hr")}
                  />
                </div>
              </section>
            )}
            {showPersonal && (
              <StaffDashboard projects={projects} loading={loading} overtimeSummary={staffOvertimeSummary} />
            )}
          </>
        );
      })()}

      {/* ── Marka+ Active Request Cards Feed ── */}
      {canReadRequests && <section className="mt-2 pt-5 border-t border-[#E2E8F0]">
        <RequestCardFeed
          onRequestClick={(req) => setSelectedReviewRequest(req)}
          refreshTrigger={refreshTrigger}
        />
      </section>}

      {companyHasRequests && userRole !== "super_admin" && !canReadRequests && <section className="mt-2 rounded-2xl border border-[#D9E2EE] bg-white p-6 text-center">
        <h3 className="text-sm font-bold text-[#163D64]">Akses Request &amp; Meeting belum ditugaskan</h3>
        <p className="mt-1 text-xs text-[#64748B]">Perusahaan sudah mengaktifkan modul ini, tetapi akun Anda belum memiliki role modul aktif dengan akses baca.</p>
        {userRole === "company_admin" && <Link href="/administration" className="mt-3 inline-flex rounded-lg bg-[#E7F2FF] px-3 py-2 text-xs font-bold text-[#163D64] hover:bg-[#D7EAFE]">Kelola penugasan modul</Link>}
      </section>}

      {/* ── Marka+ Interactive Modals ── */}
      {canWriteRequests && <NewCardRequestModal
        isOpen={isNewRequestModalOpen}
        onClose={() => setIsNewRequestModalOpen(false)}
        onSuccess={(data) => {
          setIsNewRequestModalOpen(false);
          setSuccessRequestData(data);
          setIsSuccessModalOpen(true);
          setRefreshTrigger(prev => prev + 1);
        }}
      />}

      {canReadRequests && <RequestSuccessModal
        isOpen={isSuccessModalOpen}
        onClose={() => setIsSuccessModalOpen(false)}
        requestData={successRequestData}
      />}

      {canReadRequests && <RequestReviewModal
        isOpen={!!selectedReviewRequest}
        onClose={() => setSelectedReviewRequest(null)}
        request={selectedReviewRequest}
        canWrite={canWriteRequests}
        onActionComplete={() => {
          setRefreshTrigger(prev => prev + 1);
        }}
      />}
    </div>
  );
}
