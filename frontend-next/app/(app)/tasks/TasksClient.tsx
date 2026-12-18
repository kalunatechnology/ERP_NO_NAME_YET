"use client";
import { showConfirm } from "@/components/ui/GlobalDialogProvider";

import { useState, useEffect, useMemo, useCallback, useDeferredValue, useRef } from "react";
import { cn, getStatusColor, localDateKey, normalizeDateKey } from "@/lib/utils";
import { loadAllProjects, Project, DailyTask, DailyTaskStatusValue, DailyTaskUpdatePayload, updateDailyTask, createDailyTask, deleteDailyTask, getApiErrorDetail } from "@/lib/api/project.api";
import { useAuth } from "@/contexts/AuthContext";
import {
  CheckCircle2, Search, Check, Layers, RefreshCw,
  CalendarDays, AlertTriangle, ChevronDown, ChevronRight, Pencil, X, Save,
  Plus, FileText, Trash2, Target, CheckSquare, Columns3, Clock3,
} from "lucide-react";
import toast from "react-hot-toast";
import { feedApi } from "@/lib/api/feed.api";
import { canAccessRoute, getModuleOverride } from "@/lib/access/module-contract";
import { StaffTimesheetForm } from "@/components/staff/StaffTimesheetForm";
import { StaffTimesheetTable } from "@/components/staff/StaffTimesheetTable";
import { StaffOvertimeSummary } from "@/components/staff/StaffOvertimeSummary";
import { compareTaskOutput, outputReviewLabel } from "@/lib/tasks/output-comparison";
import { personalDailyTaskRecords, personalDailyTaskSummary } from "@/lib/tasks/personal-workspace";
import { WeeklyTaskManagement } from "@/components/tasks/WeeklyTaskManagement";
import { creationWeeklyPeriod } from "@/lib/weekly-dashboard";
import { DailyTaskBoard } from "@/components/tasks/DailyTaskBoard";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { TablePagination, TableSearchBar } from "@/components/ui/TablePagination";

/* ── Status helpers ─────────────────────────────── */
/**
 * StatusBadge coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function StatusBadge({ status, progress }: { status: string; progress?: number }) {
  const isComplete = ["COMPLETED", "DONE"].includes(String(status).toUpperCase());
  return (
    <span className={cn("inline-flex px-2 py-0.5 rounded-full text-2xs font-semibold", getStatusColor(status))}>
      {status}{progress !== undefined && !isComplete ? ` (${progress}%)` : ""}
    </span>
  );
}

function formatTaskDate(value: string) {
  const dateKey = normalizeDateKey(value);
  if (!dateKey) return "-";
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

/* ── Quick Edit Overlay ─────────────────────────── */
/**
 * QuickEdit coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function QuickEdit({
  task, onSave, onClose,
}: {
  task: DailyTask;
  onSave: (id: string|number, patch: DailyTaskUpdatePayload) => Promise<void>;
  onClose: () => void;
}) {
  const [outputTarget, setOutputTarget] = useState(task.output_target || "");
  const [title, setTitle] = useState(task.title || task.activity_input || "");
  const [plannedDate, setPlannedDate] = useState(normalizeDateKey(task.planned_date) || "");
  const [timeSlot, setTimeSlot] = useState(task.time_slot || "");
  const [output, setOutput] = useState(task.output_result || "");
  const [notes, setNotes] = useState(task.notes || "");
  const [status, setStatus] = useState(task.status || "IN_PROGRESS");
  const [blockReason, setBlockReason] = useState(task.block_reason || "");
  const [saving, setSaving] = useState(false);
  const outputComparison = useMemo(() => compareTaskOutput(outputTarget, output), [output, outputTarget]);

/**
 * handleSave coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleSave = async () => {
    if (!title.trim() || !timeSlot.trim()) { toast.error("Aktivitas dan slot waktu wajib diisi."); return; }
    if (status === "BLOCKED" && !blockReason.trim()) {
      toast.error("Alasan kendala wajib diisi sebelum task ditandai terblokir.");
      return;
    }
    if (["COMPLETED", "DONE"].includes(status) && !output.trim()) {
      toast.error("Output Hasil wajib diisi sebelum task diselesaikan.");
      return;
    }
    if (["COMPLETED", "DONE"].includes(status) && !outputTarget.trim()) {
      toast.error("Output Target wajib diisi sebelum task diselesaikan.");
      return;
    }
    setSaving(true);
    try {
      await onSave(task.id, {
        title: title.trim(),
        time_slot: timeSlot.trim(),
        ...(plannedDate ? { planned_date: plannedDate } : {}),
        ...(!task.output_target?.trim() ? { output_target: outputTarget.trim() } : {}),
        output_result: output,
        notes,
        status,
        ...(status === "BLOCKED"
          ? { is_blocked: true, block_reason: blockReason.trim() }
          : task.is_blocked ? { is_blocked: false, block_reason: "" } : {}),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Edit Daily Task" className="relative max-h-[90dvh] overflow-y-auto bg-white rounded-2xl shadow-xl border border-text-tertiary w-full max-w-lg z-10 p-5 flex flex-col gap-4 animate-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-sm font-bold text-text-primary">Edit Task</h3>
            <p className="text-xs text-text-secondary mt-0.5 truncate max-w-xs">{task.title || task.activity_input}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-text-secondary"><X size={15} /></button>
        </div>

        <label className="text-xs font-semibold text-text-secondary">Aktivitas Harian<input value={title} onChange={event => setTitle(event.target.value)} className="input mt-1 text-xs" /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-text-secondary">Tanggal<input type="date" value={plannedDate} onChange={event => setPlannedDate(event.target.value)} className="input mt-1 text-xs" /></label>
          <label className="text-xs font-semibold text-text-secondary">Slot Waktu<input value={timeSlot} onChange={event => setTimeSlot(event.target.value)} className="input mt-1 text-xs" /></label>
        </div>
        {/* Output Hasil */}
        <div className="rounded-xl border border-blue-100 bg-blue-50/60 px-3 py-2.5">
          <p className="text-2xs font-bold uppercase tracking-wide text-blue-700">Output Target</p>
          {task.output_target?.trim() ? (
            <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-text-primary">{task.output_target}</p>
          ) : (
            <><textarea rows={2} value={outputTarget} onChange={e => setOutputTarget(e.target.value)} placeholder="Task lama: isi target output sekali untuk mengaktifkan perbandingan." className="mt-1 w-full resize-none rounded-lg border border-blue-200 bg-white px-2.5 py-2 text-xs leading-5 outline-none focus:border-brand-green" /><p className="mt-1 text-2xs text-blue-700">Target ini akan dikunci setelah disimpan.</p></>
          )}
        </div>

        <div>
          <label className="text-xs font-semibold text-text-secondary mb-1.5 block">Output / Hasil Kerja</label>
          <textarea
            rows={3}
            value={output}
            onChange={e => setOutput(e.target.value)}
            placeholder="Deskripsikan output / deliverable yang diselesaikan..."
            className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green resize-none"
          />
        </div>

        {output.trim() && outputTarget.trim() && (
          <div className={cn(
            "flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs",
            outputComparison.category === "SUFFICIENTLY_ALIGNED" ? "border-blue-200 bg-blue-50 text-[#163D64]" :
            outputComparison.category === "NEEDS_REVIEW" ? "border-amber-200 bg-amber-50 text-amber-800" :
            "border-red-200 bg-red-50 text-red-800"
          )}>
            <span className="font-bold">{outputReviewLabel(outputComparison.category)}</span>
            <span className="font-extrabold">Kemiripan {outputComparison.score}%</span>
          </div>
        )}

        {/* Catatan */}
        <div>
          <label className="text-xs font-semibold text-text-secondary mb-1.5 block">Catatan / Kendala</label>
          <textarea
            rows={2}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Catatan, hambatan, atau hal perlu diperhatikan..."
            className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green resize-none"
          />
        </div>

        {/* Progress is derived by Backend from checklist completion/status. */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-text-secondary mb-1.5 block">Progress Otomatis</label>
            <div className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm bg-gray-50 text-text-secondary">
              {Number(task.progress || 0)}% - dihitung dari checklist/status
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold text-text-secondary mb-1.5 block">Status</label>
          <select
              value={status}
              onChange={e => setStatus(e.target.value as DailyTaskStatusValue)}
              className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green bg-white"
            >
              <option value="IN_PROGRESS">IN_PROGRESS</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="BLOCKED">BLOCKED</option>
          </select>
        </div>
        {status === "BLOCKED" && (
          <div className="col-span-2">
            <label className="text-xs font-semibold text-text-secondary mb-1.5 block">Alasan Kendala</label>
            <textarea
              rows={2}
              value={blockReason}
              onChange={e => setBlockReason(e.target.value)}
              placeholder="Jelaskan hambatan dan kebutuhan tindak lanjut..."
              className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green resize-none"
            />
          </div>
        )}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
          <button onClick={onClose} className="btn-ghost py-2 px-4 text-xs">Batal</button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="btn-primary py-2 px-4 text-xs gap-1.5 font-bold"
          >
            {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />}
            {saving ? "Menyimpan…" : "Simpan Perubahan"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Modal: Create Daily Task ────────────────────── */
function NewDailyTaskModal({
  isOpen,
  onClose,
  projects,
  currentUserId,
  onSuccess,
  initialProjectId = "",
  initialWeeklyTaskId = "",
}: {
  isOpen: boolean;
  onClose: () => void;
  projects: Project[];
  currentUserId: string;
  onSuccess: () => Promise<void>;
  initialProjectId?: string;
  initialWeeklyTaskId?: string;
}) {
  const [projectId, setProjectId] = useState<string>(initialProjectId);
  const [weeklyTaskId, setWeeklyTaskId] = useState<string>(initialWeeklyTaskId);
  const [title, setTitle] = useState("");
  const [plannedDate, setPlannedDate] = useState(localDateKey());
  const [timeSlot, setTimeSlot] = useState("09.00 - 12.00");
  const [outputTarget, setOutputTarget] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const currentWeek = creationWeeklyPeriod();

  const selectedProject = useMemo(() => {
    return projects.find(p => String(p.id) === String(projectId));
  }, [projects, projectId]);

  const weeklyOptions = useMemo(() => {
    if (!selectedProject) return [];
    const list: { id: string | number; label: string }[] = [];
    (selectedProject.main_tasks || []).forEach(m => {
      (m.weekly_tasks || m.weekly_plans || []).forEach(w => {
        if (String(w.assignee_id ?? "") !== currentUserId) return;
        if (['PENDING_APPROVAL', 'REJECTED'].includes(w.status)) return;
        const startDate = normalizeDateKey(w.start_date);
        const endDate = normalizeDateKey(w.end_date);
        if (!startDate || !endDate || startDate > currentWeek.end || endDate < currentWeek.start) return;
        list.push({
          id: w.id,
          label: `${m.name || m.title || "Main Task"} — W#${w.week_number || 1}${w.target_description ? `: ${w.target_description}` : ""}`,
        });
      });
    });
    return list;
  }, [selectedProject, currentUserId, currentWeek.start, currentWeek.end]);

  useEffect(() => {
    const selectedStillAvailable = weeklyOptions.some(option => String(option.id) === String(weeklyTaskId));
    if (!selectedStillAvailable) setWeeklyTaskId(weeklyOptions[0] ? String(weeklyOptions[0].id) : "");
  }, [weeklyOptions, weeklyTaskId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      toast.error("Silakan pilih proyek terlebih dahulu.");
      return;
    }
    if (!weeklyTaskId) {
      toast.error("Silakan pilih target mingguan (WBS).");
      return;
    }
    if (!title.trim()) {
      toast.error("Nama / aktivitas tugas wajib diisi.");
      return;
    }
    if (!outputTarget.trim()) {
      toast.error("Output Target wajib diisi.");
      return;
    }

    setSubmitting(true);
    try {
      await createDailyTask({
        weekly_task: weeklyTaskId,
        planned_date: plannedDate,
        time_slot: timeSlot,
        title: title.trim(),
        activity_input: title.trim(),
        output_target: outputTarget.trim(),
        notes: notes.trim(),
        status: "ON_PROGRESS",
      });
      toast.success("✓ Tugas harian berhasil dibuat!");
      setTitle("");
      setOutputTarget("");
      setNotes("");
      onClose();
      await onSuccess();
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal membuat tugas harian pada scope Weekly Task ini."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Buat Tugas Harian Baru" className="relative max-h-[90dvh] overflow-y-auto bg-white rounded-2xl shadow-xl border border-text-tertiary w-full max-w-lg z-10 p-5 flex flex-col gap-4 animate-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between border-b border-gray-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-brand-deep-green">Buat Tugas Harian Baru</h3>
            <p className="text-xs text-text-secondary mt-0.5">Entri aktivitas harian terintegrasi dengan WBS proyek</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-text-secondary"><X size={16} /></button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <div>
            <label className="text-xs font-semibold text-text-primary block mb-1">Proyek *</label>
            <SearchableSelect
              value={projectId}
              onChange={(val) => {
                setProjectId(val);
                setWeeklyTaskId("");
              }}
              placeholder="— Pilih Proyek —"
              searchPlaceholder="Cari kode atau nama proyek..."
              options={projects.map(p => ({
                value: String(p.id),
                label: `${p.project_code || p.code} — ${p.project_name || p.name}`,
                sublabel: p.status || undefined,
              }))}
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-text-primary block mb-1">Target Mingguan (WBS) *</label>
            <SearchableSelect
              disabled={!projectId || weeklyOptions.length === 0}
              value={weeklyTaskId}
              onChange={(val) => setWeeklyTaskId(val)}
              placeholder={!projectId ? "Pilih proyek terlebih dahulu" : weeklyOptions.length === 0 ? "Belum ada Weekly Target aktif minggu ini" : "— Pilih Target Mingguan —"}
              searchPlaceholder="Cari target mingguan..."
              options={weeklyOptions.map(w => ({
                value: String(w.id),
                label: w.label,
              }))}
            />
            {projectId && weeklyOptions.length === 0 && (
              <p className="mt-1 text-2xs text-amber-700">
                Proyek tersedia, tetapi belum ada Weekly Target aktif minggu ini. Weekly lama tetap ada di tracker PM; minta PM menjadwalkan ulang bila target perlu dilanjutkan.
              </p>
            )}
          </div>

          <div>
            <label className="text-xs font-semibold text-text-primary block mb-1">Aktivitas / Task Harian *</label>
            <input
              type="text"
              required
              placeholder="Contoh: Review kebutuhan klien dan siapkan hasil pekerjaan"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-text-primary block mb-1">Output Target *</label>
            <textarea
              rows={3}
              required
              placeholder="Jelaskan hasil/deliverable yang harus dihasilkan, misalnya: Laporan penjualan September dalam format PDF yang telah direview."
              value={outputTarget}
              onChange={e => setOutputTarget(e.target.value)}
              className="w-full resize-none rounded-xl border border-text-tertiary px-3 py-2 text-sm focus:border-brand-green focus:outline-none"
            />
            <p className="mt-1 text-2xs text-text-secondary">Output hasil akan dibandingkan dengan target ini saat pekerjaan diperbarui.</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-text-primary block mb-1">Tanggal Pelaksanaan *</label>
              <input
                type="date"
                required
                value={plannedDate}
                onChange={e => setPlannedDate(e.target.value)}
                className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green bg-white"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-text-primary block mb-1">Slot Waktu</label>
              <select
                value={timeSlot}
                onChange={e => setTimeSlot(e.target.value)}
                className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green bg-white"
              >
                <option value="08.00 - 12.00">Pagi (08.00 - 12.00)</option>
                <option value="09.00 - 12.00">Pagi (09.00 - 12.00)</option>
                <option value="13.00 - 17.00">Siang (13.00 - 17.00)</option>
                <option value="18.00 - 21.00">Malam / Lembur</option>
                <option value="Full Day">Sepanjang Hari</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-text-secondary block mb-1">Catatan / Rincian Pekerjaan (Opsional)</label>
            <textarea
              rows={2}
              placeholder="Detail teknis atau alat yang dibutuhkan..."
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full border border-text-tertiary rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand-green resize-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
            <button type="button" onClick={onClose} className="btn-ghost py-2 px-4 text-xs">Batal</button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary py-2 px-5 text-xs gap-1.5 font-bold"
            >
              {submitting ? <RefreshCw size={13} className="animate-spin" /> : <Plus size={14} />}
              {submitting ? "Menyimpan…" : "Buat Task"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── Task Row ───────────────────────────────────── */
/**
 * TaskRow coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
function TaskRow({
  projectName, projectCode, mainTaskName, weekNumber, task,
  onToggle, onEdit, onDelete, isAllowed = true,
}: {
  projectName: string; projectCode: string; mainTaskName: string; weekNumber: number;
  task: DailyTask; onToggle: () => void; onEdit: () => void; onDelete: () => void; isAllowed?: boolean;
}) {
  const isDone = ["COMPLETED","DONE"].includes(task.status || "");
  const isBlocked = task.is_blocked || task.status === "BLOCKED";
  const today = localDateKey();
  const taskDate = normalizeDateKey(task.planned_date);
  const isOverdue = Boolean(taskDate && taskDate < today && !isDone);
  const outputComparison = task.output_review_category
    ? { score: Number(task.output_similarity_score || 0), category: task.output_review_category }
    : compareTaskOutput(task.output_target, task.output_result);

  return (
    <tr className={cn(
      "border-b border-gray-100 hover:bg-brand-light-green/20 transition-colors",
      isBlocked && "bg-red-50/50",
      isOverdue && "bg-amber-50/30",
    )}>
      {/* Project & WBS */}
      <td className="py-3 px-4 align-top">
        <span className="text-2xs font-extrabold px-1.5 py-0.5 rounded bg-brand-light-green text-brand-deep-green mr-1.5">
          {projectCode}
        </span>
        <strong className="text-xs text-text-primary block mt-0.5 whitespace-normal break-words" title={projectName}>{projectName}</strong>
        <span className="text-2xs text-text-secondary block mt-0.5">
          {mainTaskName} · <b className="text-indigo-600">W#{weekNumber}</b>
        </span>
      </td>

      {/* Date & Time */}
      <td className="py-3 px-4 align-top whitespace-nowrap">
        <div className={cn("text-xs font-medium", isOverdue ? "text-red-600 font-bold" : "text-text-primary")}>
          {taskDate ? formatTaskDate(taskDate) : "-"}
          {isOverdue && <AlertTriangle size={12} className="ml-1 text-amber-600 inline" />}
        </div>
        <div className="text-2xs text-text-secondary">{task.time_slot || "-"}</div>
      </td>

      {/* Activity */}
      <td className="py-3 px-4 align-top max-w-56">
        <div className="flex items-start gap-2">
          <button
            onClick={isAllowed ? onToggle : () => toast.error("Akses Ditolak: hanya pemilik task yang dapat mengubah task ini.")}
            disabled={!isAllowed}
            className={cn(
              "w-4 h-4 rounded mt-0.5 flex items-center justify-center border transition-all flex-shrink-0",
              !isAllowed && "cursor-not-allowed opacity-40 bg-gray-100",
              isAllowed && isDone ? "bg-brand-green border-brand-green text-white" : "border-gray-300 hover:border-brand-green"
            )}
            title={!isAllowed ? "Hanya pemilik task yang dapat mengubah status" : (isDone ? "Buka kembali" : "Tandai selesai")}
          >
            {isDone && <Check size={11} strokeWidth={3} />}
          </button>
          <div className="min-w-0">
            <strong className={cn("text-xs font-semibold block", isDone && "line-through text-text-secondary")}>
              {task.title || task.activity_input || "-"}
            </strong>
          </div>
        </div>
      </td>

      {/* Output Target */}
      <td className="py-3 px-4 align-top max-w-44">
        <span className={cn("text-xs", task.output_target ? "text-text-primary" : "text-text-secondary italic text-2xs")}>
          {task.output_target || "Belum tersedia"}
        </span>
      </td>

      {/* Output result stays in the record; this table shows its comparison score only. */}
      <td className="py-3 px-4 align-top max-w-40">
        {outputComparison.category === "NOT_EVALUATED" ? (
          <span className="text-2xs italic text-text-secondary">Belum dinilai</span>
        ) : (
          <span
            title={outputReviewLabel(outputComparison.category)}
            className={cn(
              "inline-flex rounded-lg px-2.5 py-1.5 text-xs font-extrabold",
              outputComparison.category === "SUFFICIENTLY_ALIGNED" ? "bg-blue-100 text-[#163D64]" :
              outputComparison.category === "NEEDS_REVIEW" ? "bg-amber-100 text-amber-800" :
              "bg-red-100 text-red-800"
            )}
          >
            {outputComparison.score}%
          </span>
        )}
      </td>

      {/* Status */}
      <td className="py-3 px-4 align-top">
        <StatusBadge status={task.status || "PENDING"} progress={task.progress} />
      </td>

      {/* Actions */}
      <td className="py-3 px-4 align-top">
        {isAllowed ? (
          <div className="flex items-center gap-1">
          <button
            onClick={onEdit}
            className="p-1.5 rounded-lg text-text-secondary hover:text-brand-green hover:bg-brand-light-green transition-colors"
            title="Edit output & catatan"
          >
            <Pencil size={13} />
          </button>
          <button onClick={onDelete} className="p-1.5 rounded-lg text-text-secondary hover:text-red-600 hover:bg-red-50" title="Hapus Daily Task"><Trash2 size={13} /></button>
          </div>
        ) : (
          <span className="readonly-badge" title="Perubahan memerlukan akses tulis dan kepemilikan task">
            Read only
          </span>
        )}
      </td>
    </tr>
  );
}

/* ══════════════════════════════════════════════════
   MAIN TASKS CLIENT
══════════════════════════════════════════════════ */
/**
 * TasksClient coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
export default function TasksClient() {
  const { user, userRole, company } = useAuth();
  const projectAccess = getModuleOverride(user?.module_access, "PROJECTS");
  const canOperateTasks = Boolean(user) && !["super_admin", "executive"].includes(userRole)
    && canAccessRoute({ pathname: "/tasks", enabledModules: user?.enabled_modules,
      delegatedModules: user?.delegated_modules, activeRoleCode: user?.active_role_code })
    && (!projectAccess || (projectAccess.allow_read && projectAccess.allow_write));
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [workspaceTab, setWorkspaceTab] = useState<"weekly" | "daily" | "timesheet">("daily");
  const [dailyWeeklyId, setDailyWeeklyId] = useState("");
  const [dailyCreationContext, setDailyCreationContext] = useState({ projectId: "", weeklyId: "" });
  const [activeFilter, setActiveFilter] = useState("TODAY");
  const [search, setSearch] = useState("");
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize, setTaskPageSize] = useState(10);
  const [viewMode, setViewMode] = useState<"list" | "grouped" | "board">("grouped");
  const [editingTask, setEditingTask] = useState<DailyTask | null>(null);
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [timesheetRefreshKey, setTimesheetRefreshKey] = useState(0);
  const fetchRevision = useRef(0);

  /* Track recently opened Tasks */
  useEffect(() => {
    feedApi.trackRecentItem({
      item_type: "PROJECT",
      object_id: "tasks-overview",
      title: "Daily Tasks & Assignment",
      target_url: "/tasks",
    }).catch(() => {});
  }, []);

  const fetchTasks = useCallback(async (silent = false) => {
    const revision = ++fetchRevision.current;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const projs = await loadAllProjects(user?.enabled_modules || [], undefined, {
        delegatedModules: user?.delegated_modules,
        activeRoleCode: user?.active_role_code,
        isSuperAdmin: userRole === "super_admin",
      });
      if (revision !== fetchRevision.current) return;
      setProjects(projs);
      setLoadError("");
    } catch (error) {
      if (revision !== fetchRevision.current) return;
      const apiError = error as {
        config?: { url?: string };
        response?: { status?: number; data?: { detail?: unknown; request_id?: unknown } };
      };
      const detail = String(apiError.response?.data?.detail ?? "");
      const isGenericValidation = apiError.response?.status === 400
        && detail === "Sebagian data belum sesuai. Periksa kembali isian yang wajib diisi, lalu coba lagi.";
      const endpoint = apiError.config?.url?.split("?")[0];
      const requestId = typeof apiError.response?.data?.request_id === "string" ? apiError.response.data.request_id : "";
      const reference = requestId ? ` Referensi: ${requestId}.` : "";
      const message = isGenericValidation
        ? `Server gagal memvalidasi permintaan saat memuat data Tugas Harian${endpoint ? ` (${endpoint})` : ""}. Ini bukan kesalahan pengajuan cuti. Muat ulang; jika berulang, kirim referensi ini ke admin.${reference}`
        : getApiErrorDetail(error, "Data task belum dapat dimuat. Gunakan Refresh untuk mencoba kembali.");
      setLoadError(message);
    } finally {
      if (revision === fetchRevision.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user?.active_role_code, user?.delegated_modules, user?.enabled_modules, userRole]);

  useEffect(() => {
    void fetchTasks();
    return () => { fetchRevision.current += 1; };
  }, [fetchTasks]);

  useEffect(() => {
    setDailyWeeklyId("");
    setDailyCreationContext({ projectId: "", weeklyId: "" });
    setIsNewTaskOpen(false);
  }, [company, user?.id]);

  useEffect(() => {
    if (window.location.hash === "#task-management") setWorkspaceTab("weekly");
  }, []);

  useEffect(() => {
    if (window.location.hash !== "#task-submission") return;
    window.requestAnimationFrame(() => {
      document.getElementById("task-submission")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [loading]);

  /*
   * Approved Weekly ownership controls Daily Task creation. Do not hide
   * historical Weekly Targets when the parent Main Task assignment is missing.
   */
  const creatableProjects = useMemo(() => {
    if (user?.id == null) return [];

    const activeUserId = String(user.id);
    return projects
      .map((project) => ({
        ...project,
        main_tasks: (project.main_tasks || [])
          .map((mainTask) => {
            const assignedWeekly = (mainTask.weekly_tasks || mainTask.weekly_plans || []).filter(
              (weeklyTask) => String(weeklyTask.assignee_id ?? "") === activeUserId && !['PENDING_APPROVAL', 'REJECTED'].includes(weeklyTask.status)
            );
            return { ...mainTask, weekly_tasks: assignedWeekly, weekly_plans: assignedWeekly };
          })
          .filter((mainTask) => (mainTask.weekly_tasks || []).length > 0),
      }))
      .filter((project) => (project.main_tasks || []).length > 0);
  }, [projects, user?.id]);

  const canCreateDailyTask = canOperateTasks && creatableProjects.length > 0;
  const workspaceTabs = [
    { id: "weekly", label: "Task Management", icon: Target },
    { id: "daily", label: "Tugas Harian", icon: CheckSquare },
    ...(userRole === "staff" ? [{ id: "timesheet" as const, label: "Timesheet & Lembur Saya", icon: Clock3 }] : []),
  ] as const;

  /* Flatten all daily tasks */
  const allTasks = useMemo(() => personalDailyTaskRecords(projects, user?.id), [projects, user?.id]);

  const today = localDateKey();
  const deferredSearch = useDeferredValue(search);

  const filteredTasks = useMemo(() => {
    const q = deferredSearch.toLowerCase().trim();
    return allTasks.filter(item => {
      if (dailyWeeklyId && String(item.task.weekly_task ?? item.task.weekly_plan_id ?? "") !== dailyWeeklyId) return false;
      const searchableValues = [
        item.task.title,
        item.task.activity_input,
        item.task.description,
        item.task.output_target,
        item.task.output_result,
        item.task.notes,
        item.task.time_slot,
        item.task.block_reason,
        item.mainTaskName,
        item.projectName,
        item.projectCode,
        item.task.owner_name,
        `week ${item.weekNumber}`,
        `w${item.weekNumber}`,
      ];
      const matchSearch = q ? searchableValues.some(value => String(value ?? "").toLowerCase().includes(q)) : true;
      if (!matchSearch) return false;
      const taskDate = normalizeDateKey(item.task.planned_date);
      if (activeFilter === "TODAY") return taskDate === today;
      if (activeFilter === "ACTIVE") return ["ON_PROGRESS","IN_PROGRESS","PENDING"].includes(item.task.status || "");
      if (activeFilter === "COMPLETED") return ["COMPLETED","DONE"].includes(item.task.status || "");
      if (activeFilter === "OVERDUE") return Boolean(taskDate && taskDate < today && !["COMPLETED","DONE"].includes(item.task.status || ""));
      if (activeFilter === "BLOCKED") {
        return Boolean(item.task.is_blocked) ||
               item.task.status === "BLOCKED" ||
               Boolean(item.task.block_reason) ||
               Boolean((item.task as any).blocker_reason) ||
               Boolean(item.task.notes?.toLowerCase().includes("kendala") || item.task.notes?.toLowerCase().includes("blocked") || item.task.notes?.toLowerCase().includes("hambatan"));
      }
      return true; // ALL
    });
  }, [allTasks, activeFilter, deferredSearch, today, dailyWeeklyId]);

  /* Date-grouped view */
  const groupedByDate = useMemo(() => {
    const map: Record<string, typeof filteredTasks> = {};
    filteredTasks.forEach(item => {
      const d = normalizeDateKey(item.task.planned_date) || "Tanpa Tanggal";
      if (!map[d]) map[d] = [];
      map[d].push(item);
    });
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredTasks]);

  /* Optimistic local state modifier */
  const updateLocalDailyTask = useCallback((id: string | number, patch: Partial<DailyTask>) => {
    setProjects(prevProjects =>
      prevProjects.map(p => ({
        ...p,
        main_tasks: (p.main_tasks || []).map(m => ({
          ...m,
          weekly_tasks: (m.weekly_tasks || m.weekly_plans || []).map(w => ({
            ...w,
            daily_tasks: (w.daily_tasks || []).map(d =>
              String(d.id) === String(id) ? { ...d, ...patch } : d
            )
          }))
        }))
      }))
    );
  }, []);

/**
 * handleToggle coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleToggle = async (task: DailyTask) => {
    const isDone = ["COMPLETED","DONE"].includes(task.status || "");
    if (!isDone && !String(task.output_result || "").trim()) {
      toast.error("Isi Output Hasil melalui tombol edit sebelum menandai task selesai.");
      setEditingTask(task);
      return;
    }
    const nextStatus = isDone ? "ON_PROGRESS" : "COMPLETED";
    const prevStatus = task.status;
    const prevProg = task.progress;

    // 1. Optimistic Update Local UI Immediately (60fps)
    updateLocalDailyTask(task.id, { status: nextStatus });
    toast.success(isDone ? "Task dibuka kembali." : "Task selesai.");

    // 2. Sync to Backend in Background
    try {
      const updated = await updateDailyTask(task.id, { status: nextStatus });
      updateLocalDailyTask(task.id, {
        status: updated.status,
        progress: Number(updated.progress ?? 0),
      });
    } catch (error) {
      // Rollback on error
      updateLocalDailyTask(task.id, { status: prevStatus, progress: prevProg });
      toast.error(`${getApiErrorDetail(error, "Status task belum dapat disimpan.")} Perubahan di layar sudah dikembalikan.`);
    }
  };

/**
 * handleSaveEdit coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const handleSaveEdit = async (id: string | number, patch: DailyTaskUpdatePayload) => {
    // Persist before changing the UI. A Daily Task update is a transaction and
    // must never look successful when the backend rejected it.
    try {
      const updated = await updateDailyTask(id, patch);
      updateLocalDailyTask(id, {
        ...patch,
        status: updated.status,
        progress: Number(updated.progress ?? 0),
        output_similarity_score: Number(updated.output_similarity_score ?? 0),
        output_review_category: updated.output_review_category || "NOT_EVALUATED",
      });
      toast.success("Task berhasil diperbarui.");
      setEditingTask(null);
    } catch (error) {
      toast.error(getApiErrorDetail(error, "Gagal menyimpan perubahan ke server."));
    }
  };

  const handleDeleteDaily = async (task: DailyTask) => {
    if (String(task.owner_id ?? "") !== String(user?.id)) return;
    if (!await showConfirm(`Hapus Daily Task "${task.title || task.activity_input}"?`)) return;
    try {
      await deleteDailyTask(task.id);
      toast.success("Daily Task dihapus.");
      await fetchTasks(true);
    } catch (error) { toast.error(getApiErrorDetail(error, "Gagal menghapus Daily Task.")); }
  };

  /* Counts */
  const { todayCount, overdueCount, doneToday, activeCount } = personalDailyTaskSummary(allTasks, today);
  const pendingSubmissionCount = allTasks.filter(({ task }) =>
    !["COMPLETED", "DONE"].includes(task.status || "") || !String(task.output_result || "").trim()
  ).length;
  const blockedCount  = allTasks.filter(i =>
    Boolean(i.task.is_blocked) ||
    i.task.status === "BLOCKED" ||
    Boolean((i.task as any).block_reason) ||
    Boolean((i.task as any).blocker_reason) ||
    Boolean(i.task.notes?.toLowerCase().includes("kendala") || i.task.notes?.toLowerCase().includes("blocked") || i.task.notes?.toLowerCase().includes("hambatan"))
  ).length;

  const FILTERS = [
    { id: "TODAY",     label: `Hari Ini (${todayCount})` },
    { id: "OVERDUE",   label: `Terlambat (${overdueCount})` },
    { id: "ACTIVE",    label: `Berjalan (${activeCount})` },
    { id: "COMPLETED", label: "Selesai" },
    { id: "BLOCKED",   label: `Terkendala${blockedCount > 0 ? ` (${blockedCount})` : ""}` },
    { id: "ALL",       label: `Semua (${allTasks.length})` },
  ];

/**
 * renderTable coordinates the UI behavior represented by this function.
 *
 * @param input - Uses the typed props/arguments declared by the signature; no additional implicit input contract is introduced.
 * @returns The rendered React node, callback result, or Promise declared by the implementation.
 * Integration/side effects: updates only the React/browser state and callbacks explicitly referenced below.
 */
  const renderTable = (items: typeof filteredTasks) => {
    const safePage = Math.min(taskPage, Math.max(1, Math.ceil(items.length / taskPageSize)));
    const pagedItems = items.slice((safePage - 1) * taskPageSize, safePage * taskPageSize);
    return (
      <>
        <table className="w-full min-w-[980px] text-left text-xs">
          <thead>
            <tr className="bg-gray-50 text-text-secondary text-2xs uppercase tracking-wider border-b border-gray-200">
              <th className="py-3 px-4 font-bold">Proyek & WBS</th>
              <th className="py-3 px-4 font-bold">Tanggal & Waktu</th>
              <th className="py-3 px-4 font-bold">Aktivitas / Task</th>
              <th className="whitespace-nowrap px-4 py-3 font-bold">Output Target</th>
              <th className="whitespace-nowrap px-4 py-3 font-bold">Progress Output</th>
              <th className="whitespace-nowrap px-4 py-3 font-bold">Status</th>
              <th className="py-3 px-4 font-bold"></th>
            </tr>
          </thead>
          <tbody>
            {pagedItems.map(({ projectName, projectCode, mainTaskName, weekNumber, task }) => {
              const isOwner = String(task.owner_id || (task as any).owner || "") === String(user?.id);
              const isAllowed = canOperateTasks && isOwner;
              return (
                <TaskRow
                  key={task.id}
                  projectName={projectName}
                  projectCode={projectCode}
                  mainTaskName={mainTaskName}
                  weekNumber={weekNumber}
                  task={task}
                  isAllowed={isAllowed}
                  onToggle={() => handleToggle(task)}
                  onEdit={() => setEditingTask(task)}
                  onDelete={() => void handleDeleteDaily(task)}
                />
              );
            })}
          </tbody>
        </table>
        <div className="px-4 pb-3">
          <TablePagination
            page={safePage}
            totalPages={Math.max(1, Math.ceil(items.length / taskPageSize))}
            pageSize={taskPageSize}
            totalItems={items.length}
            onPageChange={setTaskPage}
            onPageSizeChange={(size) => {
              setTaskPageSize(size);
              setTaskPage(1);
            }}
          />
        </div>
      </>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* ── Header ─────────────────────────── */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-brand-deep-green flex items-center gap-2">
            <Layers size={20} className="text-brand-green" /> Tasks & Personal Workspace
          </h1>
          <p className="text-xs text-text-secondary mt-0.5">
            Rencanakan target mingguan dan kelola task harian milik Anda di perusahaan aktif.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {workspaceTab === "daily" && canCreateDailyTask && <button
            onClick={() => { setDailyCreationContext({ projectId: "", weeklyId: "" }); setIsNewTaskOpen(true); }}
            className="btn-primary text-xs gap-1.5 flex-shrink-0 font-semibold"
          >
            <Plus size={14} />
            <span>Buat Task Harian</span>
          </button>}
          <button type="button" onClick={() => fetchTasks(true)} disabled={refreshing} className="btn-ghost inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-gray-200 p-0" aria-label={refreshing ? "Memuat tugas" : "Segarkan tugas"} title={refreshing ? "Memuat..." : "Refresh"}>
            <RefreshCw size={15} className={cn(refreshing && "animate-spin")} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div role="tablist" aria-label="Workspace task" className="flex gap-5 border-b border-gray-200">
        {workspaceTabs.map(({ id, label, icon: Icon }) => <button
          key={id} id={`workspace-tab-${id}`} role="tab" type="button" aria-selected={workspaceTab === id} aria-controls={`workspace-panel-${id}`} tabIndex={workspaceTab === id ? 0 : -1}
          onClick={() => setWorkspaceTab(id)}
          onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const currentIndex = workspaceTabs.findIndex(tab => tab.id === id);
            const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? workspaceTabs.length - 1 : (currentIndex + (event.key === "ArrowRight" ? 1 : workspaceTabs.length - 1)) % workspaceTabs.length;
            const next = workspaceTabs[nextIndex]?.id;
            if (!next) return;
            setWorkspaceTab(next);
            document.getElementById(`workspace-tab-${next}`)?.focus();
          }}
          className={cn("flex items-center gap-2 border-b-[3px] px-1 pb-3 pt-1 text-sm font-semibold transition-colors", workspaceTab === id ? "border-brand-green text-brand-deep-green" : "border-transparent text-text-secondary hover:text-brand-green")}
        ><Icon size={17} />{label}</button>)}
      </div>

      {workspaceTab === "weekly" ? <div id="workspace-panel-weekly" role="tabpanel" aria-labelledby="workspace-tab-weekly" className="min-w-0"><WeeklyTaskManagement
        key={`${company}:${user?.id}:${user?.active_role_code}`}
        contextKey={`${company}:${user?.id}:${user?.active_role_code}`}
        onRefresh={() => fetchTasks(true)}
        projects={projects} userId={user?.id} userName={user?.full_name || "Saya"} canSubmit={canOperateTasks} loading={loading} loadError={loadError}
        onCreated={(projectId, weekly) => {
          setProjects(current => current.map(project => String(project.id) !== projectId ? project : { ...project, main_tasks: (project.main_tasks || []).map(main => {
            if (String(main.id) !== String(weekly.main_task)) return main;
            const weeklies = [...(main.weekly_tasks || main.weekly_plans || []).filter(item => String(item.id) !== String(weekly.id)), weekly];
            return { ...main, weekly_tasks: weeklies, weekly_plans: weeklies };
          }) }));
          void fetchTasks(true);
        }}
        onOpenDaily={weeklyId => { setDailyWeeklyId(weeklyId); setActiveFilter("ALL"); setSearch(""); setWorkspaceTab("daily"); }}
        onCreateDaily={record => { setDailyCreationContext({ projectId: record.projectId, weeklyId: record.id }); setIsNewTaskOpen(true); }}
      /></div> : workspaceTab === "daily" || userRole !== "staff" ? <div id="workspace-panel-daily" role="tabpanel" aria-labelledby="workspace-tab-daily" className="flex min-w-0 flex-col gap-5">
      {loadError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">{loadError}</div>}
      {dailyWeeklyId && <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs text-brand-deep-green"><span>Menampilkan Daily Task Anda pada Weekly Target yang dipilih.</span><button type="button" onClick={() => setDailyWeeklyId("")} className="font-semibold hover:underline">Tampilkan semua target</button></div>}
      {/* ── KPI Summary Strip ──────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="card rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-text-primary">{todayCount}</div>
          <div className="text-2xs text-text-secondary mt-0.5">Task Hari Ini</div>
        </div>
        <div className="card rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-brand-green">{doneToday}</div>
          <div className="text-2xs text-text-secondary mt-0.5">Selesai Hari Ini</div>
        </div>
        <div className="card rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-red-600">{overdueCount}</div>
          <div className="text-2xs text-text-secondary mt-0.5">Terlambat / Carry-over</div>
        </div>
        <div className="card rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-blue-600">{activeCount}</div>
          <div className="text-2xs text-text-secondary mt-0.5">Sedang Berjalan</div>
        </div>
      </div>

      <section id="task-submission" className="card scroll-mt-24 rounded-xl border-l-4 border-brand-green p-4" aria-labelledby="task-submission-title">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h2 id="task-submission-title" className="text-sm font-bold text-text-primary flex items-center gap-2">
              <FileText size={16} className="text-brand-green" /> Task Submission
            </h2>
            <p className="mt-1 text-xs text-text-secondary">
              Lengkapi output pekerjaan, catatan atau kendala, dan status aktual melalui aksi edit pada task Anda.
            </p>
          </div>
          <button type="button" onClick={() => setActiveFilter("ALL")} className="btn-secondary px-3 py-1.5 text-xs">
            {pendingSubmissionCount} perlu dilengkapi
          </button>
        </div>
      </section>

      {/* ── Toolbar ────────────────────────── */}
      <div className="card rounded-xl p-3 flex items-center gap-3 flex-wrap">
        <TableSearchBar
          query={search}
          onQueryChange={(val) => {
            setSearch(val);
            setTaskPage(1);
          }}
          onSearchSubmit={() => setTaskPage(1)}
          onReset={() => {
            setSearch("");
            setTaskPage(1);
          }}
          placeholder="Cari task atau proyek..."
          totalItems={allTasks.length}
          filteredCount={filteredTasks.length}
        />

        {/* Filters */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {FILTERS.map(f => (
            <button
              key={f.id}
              onClick={() => setActiveFilter(f.id)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-2xs font-semibold whitespace-nowrap transition-all",
                activeFilter === f.id
                  ? "bg-brand-deep-green text-white"
                  : "bg-gray-100 text-text-secondary hover:bg-gray-200"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* View Mode toggle: Segmented Control [ Semua ] [ Grouped ] [ List ] */}
        <div className="segmented-control">
          <button type="button" onClick={() => { setViewMode("board"); setActiveFilter("ALL"); }} aria-pressed={viewMode === "board"} className={cn("segmented-control-item flex items-center gap-1.5", viewMode === "board" && "segmented-control-item-active")}><Columns3 size={13} />Board</button>
          <button
            type="button"
            onClick={() => setActiveFilter("ALL")}
            className={cn(
              "segmented-control-item",
              activeFilter === "ALL" && "segmented-control-item-active"
            )}
          >
            Semua
          </button>
          <button
            type="button"
            onClick={() => { setViewMode("grouped"); if (activeFilter === "ALL") setActiveFilter("TODAY"); }}
            className={cn(
              "segmented-control-item",
              viewMode === "grouped" && activeFilter !== "ALL" && "segmented-control-item-active"
            )}
          >
            Grouped
          </button>
          <button
            type="button"
            onClick={() => { setViewMode("list"); if (activeFilter === "ALL") setActiveFilter("TODAY"); }}
            className={cn(
              "segmented-control-item",
              viewMode === "list" && activeFilter !== "ALL" && "segmented-control-item-active"
            )}
          >
            List
          </button>
        </div>
      </div>

      {/* ── Content ────────────────────────── */}
      {loading ? (
        <div className="flex flex-col gap-3">
          {[...Array(3)].map((_, i) => <div key={i} className="card rounded-xl p-4 h-16 animate-pulse"><div className="h-3 bg-gray-200 rounded w-1/3" /></div>)}
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="card rounded-xl py-16 flex flex-col items-center gap-3 text-center">
          <CheckCircle2 size={40} className="text-brand-green opacity-30" />
          <p className="text-sm text-text-secondary">Tidak ada task yang sesuai filter ini.</p>
          {overdueCount > 0 && (
            <button onClick={() => setActiveFilter("OVERDUE")} className="text-xs text-red-600 hover:underline font-medium">
              Ada {overdueCount} task terlambat — lihat sekarang
            </button>
          )}
        </div>
      ) : viewMode === "board" ? (
        <DailyTaskBoard records={filteredTasks} canWrite={canOperateTasks} onEdit={task => setEditingTask(task)} onTransition={(task, status) => setEditingTask({ ...task, status })} />
      ) : viewMode === "grouped" ? (
        /* ── Grouped by Date ── */
        <div className="flex flex-col gap-3">
          {groupedByDate.map(([date, items]) => {
            const isToday = date === today;
            const isPast = date < today;
            const isCollapsed = collapsed[date];
            const doneInGroup = items.filter(i => ["COMPLETED","DONE"].includes(i.task.status || "")).length;
            return (
              <div key={date} className={cn("card rounded-xl overflow-hidden", isPast && date !== "Tanpa Tanggal" && "border-l-4 border-amber-400")}>
                {/* Group Header */}
                <button
                  onClick={() => setCollapsed(c => ({ ...c, [date]: !c[date] }))}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-bg-lighter transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <CalendarDays size={14} className={cn(isToday ? "text-brand-green" : isPast ? "text-amber-500" : "text-text-secondary")} />
                    <span className={cn("text-sm font-bold", isToday ? "text-brand-deep-green" : "text-text-primary")}>
                      {date === "Tanpa Tanggal" ? "Tanpa Tanggal" : formatTaskDate(date)}
                      {isToday && <span className="ml-2 px-2 py-0.5 rounded-full bg-brand-green text-white text-2xs font-bold">HARI INI</span>}
                      {isPast && date !== "Tanpa Tanggal" && <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-2xs font-bold">TERLAMBAT</span>}
                    </span>
                    <span className="text-xs text-text-secondary">{doneInGroup}/{items.length} Task Selesai</span>
                  </div>
                  {isCollapsed ? <ChevronRight size={14} className="text-text-secondary" /> : <ChevronDown size={14} className="text-text-secondary" />}
                </button>
                {/* Group Table */}
                {!isCollapsed && (
                  <div className="table-scroll-wrapper">
                    {renderTable(items)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* ── Flat List ── */
        <div className="card rounded-xl overflow-hidden">
          <div className="table-scroll-wrapper">
            {renderTable(filteredTasks)}
          </div>
        </div>
      )}

      </div> : <div id="workspace-panel-timesheet" role="tabpanel" aria-labelledby="workspace-tab-timesheet" className="flex min-w-0 flex-col gap-5">
        <section className="flex min-w-0 flex-col gap-4" aria-labelledby="timesheet-workspace-title">
          <div>
            <h2 id="timesheet-workspace-title" className="text-base font-bold text-text-primary">Timesheet & Lembur Saya</h2>
            <p className="mt-1 text-xs text-text-secondary">Catat jam aktual pada proyek yang ditugaskan dan pantau proses persetujuannya.</p>
          </div>
          <StaffOvertimeSummary refreshKey={timesheetRefreshKey} />
          <StaffTimesheetForm projects={projects} userId={user?.id == null ? undefined : String(user.id)} onCreated={() => setTimesheetRefreshKey((value) => value + 1)} />
          <StaffTimesheetTable projects={projects} refreshKey={timesheetRefreshKey} />
        </section>
      </div>}

      {/* ── Quick Edit Modal ─────────────── */}
      {editingTask && canOperateTasks && (
        <QuickEdit
          task={editingTask}
          onSave={handleSaveEdit}
          onClose={() => setEditingTask(null)}
        />
      )}

      {/* ── New Daily Task Modal ─────────── */}
      {canCreateDailyTask && <NewDailyTaskModal
        key={`${isNewTaskOpen}:${dailyCreationContext.projectId}:${dailyCreationContext.weeklyId}`}
        isOpen={isNewTaskOpen}
        onClose={() => setIsNewTaskOpen(false)}
        projects={projects}
        currentUserId={String(user?.id ?? "")}
        initialProjectId={dailyCreationContext.projectId}
        initialWeeklyTaskId={dailyCreationContext.weeklyId}
        onSuccess={async () => {
          await fetchTasks(true);
        }}
      />}
    </div>
  );
}
