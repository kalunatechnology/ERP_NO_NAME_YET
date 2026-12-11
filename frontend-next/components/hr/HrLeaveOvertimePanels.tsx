"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Eye, Lock, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import toast from "react-hot-toast";
import api from "@/lib/api/axios";
import { useAuth } from "@/contexts/AuthContext";

const rupiah = (value: number | string | null | undefined) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value ?? 0));

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—";

const OVERTIME_STATUS_LABEL: Record<string, { label: string; className: string }> = {
  SUBMITTED: { label: "Menunggu verifikasi", className: "bg-amber-50 text-amber-800" },
  VERIFIED_HR_STAFF: { label: "Terverifikasi", className: "bg-sky-50 text-sky-800" },
  APPROVED: { label: "Disetujui", className: "bg-emerald-50 text-emerald-800" },
  REJECTED: { label: "Ditolak", className: "bg-red-50 text-red-700" },
  PAID: { label: "Sudah dibayar", className: "bg-slate-100 text-slate-700" },
};

function errorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

// ---------------------------------------------------------------------------
// Rincian lembur per karyawan (rekap payroll tidak hanya total)
// ---------------------------------------------------------------------------

interface OvertimeDetailItem {
  id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  duration_hours: number;
  overtime_rate: number;
  overtime_amount: number;
  reason: string;
  status: string;
  evidence_url?: string | null;
  payroll_run_id?: string | null;
  project?: { project_code?: string | null; project_name?: string | null } | null;
}

interface OvertimeDetailData {
  employee: { id: string; employee_number: string; employee_name: string | null };
  summary: { approved_hours: number; approved_amount: number; pending_hours: number; pending_amount: number };
  items: OvertimeDetailItem[];
}

export function EmployeeOvertimeDetailModal({ employee, onClose }: { employee: { id: string; employee_name: string; employee_number: string }; onClose: () => void }) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [allTime, setAllTime] = useState(false);
  const [data, setData] = useState<OvertimeDetailData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get(`/api/v1/hr/employees/${employee.id}/overtime-detail`, { params: allTime || !month ? {} : { month } })
      .then((response) => { if (!cancelled) setData(response.data?.data ?? null); })
      .catch((err: unknown) => { if (!cancelled) { setData(null); toast.error(errorMessage(err, "Gagal memuat rincian lembur.")); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [employee.id, month, allTime]);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={`Rincian lembur ${employee.employee_name}`} className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h3 className="text-base font-bold text-[#163D64]">Rincian Lembur — {employee.employee_name}</h3>
            <p className="text-xs text-slate-500">Kode {employee.employee_number}. Setiap baris adalah satu pengajuan lembur yang membentuk total di payroll.</p>
          </div>
          <button type="button" aria-label="Tutup" onClick={onClose} className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3 text-xs">
          <label className="flex items-center gap-2 font-semibold text-slate-700">Bulan
            <input type="month" value={month} disabled={allTime} onChange={(event) => setMonth(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-2 disabled:opacity-50" />
          </label>
          <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={allTime} onChange={(event) => setAllTime(event.target.checked)} />Semua periode</label>
          {data && (
            <div className="ml-auto flex flex-wrap gap-2">
              <span className="rounded-lg bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800">Disetujui: {data.summary.approved_hours} jam · {rupiah(data.summary.approved_amount)}</span>
              <span className="rounded-lg bg-amber-50 px-3 py-1.5 font-semibold text-amber-800">Menunggu: {data.summary.pending_hours} jam · {rupiah(data.summary.pending_amount)}</span>
            </div>
          )}
        </div>
        <div className="overflow-auto p-5">
          {loading ? <p className="py-10 text-center text-sm text-slate-500">Memuat rincian…</p> : !data || data.items.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">Tidak ada data lembur pada periode ini.</p>
          ) : (
            <table className="w-full min-w-[860px] border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2">Tanggal</th><th className="px-3 py-2">Jam</th><th className="px-3 py-2 text-right">Durasi</th><th className="px-3 py-2">Proyek</th><th className="px-3 py-2">Alasan</th><th className="px-3 py-2 text-right">Tarif/jam</th><th className="px-3 py-2 text-right">Upah</th><th className="px-3 py-2">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((item) => {
                  const status = OVERTIME_STATUS_LABEL[item.status] ?? { label: item.status, className: "bg-slate-100 text-slate-700" };
                  return (
                    <tr key={item.id} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-800">{formatDate(item.work_date)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{item.start_time} – {item.end_time}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{item.duration_hours} jam</td>
                      <td className="px-3 py-2.5 text-slate-600">{item.project ? `${item.project.project_code ?? ""} ${item.project.project_name ?? ""}`.trim() : "—"}</td>
                      <td className="max-w-[260px] px-3 py-2.5 text-slate-600">{item.reason}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{item.overtime_rate > 0 ? rupiah(item.overtime_rate) : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{item.overtime_amount > 0 ? rupiah(item.overtime_amount) : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5"><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${status.className}`}>{status.label}</span>{item.payroll_run_id && <span className="ml-1 text-[10px] text-slate-400">· masuk payroll</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pengaturan cuti: kuota tahunan, batas berturut-turut, jenis cuti, kuota per karyawan
// ---------------------------------------------------------------------------

interface LeaveType {
  code: string;
  name: string;
  deducts_quota: boolean;
  is_active: boolean;
  max_consecutive_days: number | null;
}

interface LeaveSettings {
  annual_quota_days: number;
  max_consecutive_days: number;
  types: LeaveType[];
}

interface LeaveBalanceRow {
  employee_id: string;
  user_id: string;
  employee_number: string;
  employee_name: string;
  quota: number;
  has_override: boolean;
  used: number;
  pending: number;
  remaining: number;
}

export function LeavePolicyPanel({ hrTier }: { hrTier: number }) {
  const canEdit = hrTier === 1;
  const year = new Date().getFullYear();
  const [settings, setSettings] = useState<LeaveSettings | null>(null);
  const [balances, setBalances] = useState<LeaveBalanceRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [quotaEdits, setQuotaEdits] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [settingsResponse, balancesResponse] = await Promise.all([
        api.get("/api/v1/hr/leave/settings"),
        api.get("/api/v1/hr/leave/balances", { params: { year } }),
      ]);
      setSettings(settingsResponse.data?.data ?? null);
      setBalances(balancesResponse.data?.data?.rows ?? []);
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Gagal memuat pengaturan cuti."));
    }
  }, [year]);

  useEffect(() => { void load(); }, [load]);

  const updateType = (index: number, patch: Partial<LeaveType>) =>
    setSettings((current) => current ? { ...current, types: current.types.map((type, i) => (i === index ? { ...type, ...patch } : type)) } : current);

  async function saveSettings() {
    if (!settings || !canEdit) return;
    setSaving(true);
    try {
      const response = await api.put("/api/v1/hr/leave/settings", settings);
      setSettings(response.data?.data ?? settings);
      toast.success("Pengaturan cuti disimpan.");
      await load();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Gagal menyimpan pengaturan cuti."));
    } finally {
      setSaving(false);
    }
  }

  async function saveQuota(row: LeaveBalanceRow, value: string | null) {
    try {
      const response = await api.put("/api/v1/hr/leave/quota", { user_id: row.user_id, year, quota_days: value === null || value.trim() === "" ? null : Number(value) });
      setBalances(response.data?.data?.rows ?? []);
      setQuotaEdits((current) => { const next = { ...current }; delete next[row.user_id]; return next; });
      toast.success(value === null || value.trim() === "" ? "Kuota dikembalikan ke standar perusahaan." : "Kuota karyawan disimpan.");
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Gagal menyimpan kuota karyawan."));
    }
  }

  const input = "h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs disabled:bg-slate-50 disabled:text-slate-500";
  const activeTypeCount = useMemo(() => settings?.types.filter((type) => type.is_active).length ?? 0, [settings]);

  if (!settings) return <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Memuat pengaturan cuti…</section>;

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5" aria-label="Pengaturan cuti">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-[#163D64]">Pengaturan Cuti</h3>
          <p className="text-xs text-slate-500">Kuota dan batas hari dihitung dalam hari kerja (Senin–Jumat). {canEdit ? "Ubah nilai lalu simpan." : "Hanya HR Tier 1 yang dapat mengubah."}</p>
        </div>
        {canEdit && <button type="button" onClick={() => void saveSettings()} disabled={saving} className="h-9 rounded-lg bg-[#0876CD] px-4 text-xs font-semibold text-white disabled:opacity-50">{saving ? "Menyimpan…" : "Simpan Pengaturan"}</button>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-700">Kuota cuti tahunan (hari kerja / karyawan)
          <input type="number" min={0} max={365} disabled={!canEdit} value={settings.annual_quota_days} onChange={(event) => setSettings({ ...settings, annual_quota_days: Number(event.target.value) })} className={`${input} mt-1.5 w-full`} />
        </label>
        <label className="text-xs font-semibold text-slate-700">Maksimal cuti berturut-turut (hari kerja, standar semua jenis)
          <input type="number" min={1} max={365} disabled={!canEdit} value={settings.max_consecutive_days} onChange={(event) => setSettings({ ...settings, max_consecutive_days: Number(event.target.value) })} className={`${input} mt-1.5 w-full`} />
        </label>
      </div>

      <h4 className="mb-2 mt-5 text-sm font-bold text-[#163D64]">Jenis Cuti / Izin</h4>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
            <tr><th className="px-2 py-2">Kode</th><th className="px-2 py-2">Nama</th><th className="px-2 py-2">Memotong kuota</th><th className="px-2 py-2">Maks. berturut-turut (kosong = standar)</th><th className="px-2 py-2">Aktif</th><th className="px-2 py-2" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {settings.types.map((type, index) => (
              <tr key={`${type.code}-${index}`}>
                <td className="px-2 py-2"><input aria-label="Kode jenis cuti" value={type.code} disabled={!canEdit} onChange={(event) => updateType(index, { code: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") })} className={`${input} w-36 font-mono`} /></td>
                <td className="px-2 py-2"><input aria-label="Nama jenis cuti" value={type.name} disabled={!canEdit} onChange={(event) => updateType(index, { name: event.target.value })} className={`${input} w-48`} /></td>
                <td className="px-2 py-2"><select aria-label="Memotong kuota" value={type.deducts_quota ? "yes" : "no"} disabled={!canEdit} onChange={(event) => updateType(index, { deducts_quota: event.target.value === "yes" })} className={input}><option value="yes">Ya, memotong kuota</option><option value="no">Tidak memotong</option></select></td>
                <td className="px-2 py-2"><input type="number" min={1} max={365} aria-label="Maksimal berturut-turut jenis ini" placeholder={String(settings.max_consecutive_days)} value={type.max_consecutive_days ?? ""} disabled={!canEdit} onChange={(event) => updateType(index, { max_consecutive_days: event.target.value === "" ? null : Number(event.target.value) })} className={`${input} w-24`} /></td>
                <td className="px-2 py-2"><input type="checkbox" aria-label="Jenis aktif" checked={type.is_active} disabled={!canEdit || (type.is_active && activeTypeCount <= 1)} onChange={(event) => updateType(index, { is_active: event.target.checked })} /></td>
                <td className="px-2 py-2 text-right">{canEdit && <button type="button" aria-label={`Hapus jenis ${type.name}`} title="Hapus dari daftar (dinonaktifkan bila sudah pernah dipakai)" disabled={settings.types.length <= 1} onClick={() => setSettings({ ...settings, types: settings.types.filter((_, i) => i !== index) })} className="grid h-8 w-8 place-items-center rounded-lg border border-red-200 text-red-700 disabled:opacity-40"><Trash2 size={14} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && <button type="button" onClick={() => setSettings({ ...settings, types: [...settings.types, { code: `JENIS_${settings.types.length + 1}`, name: "Jenis baru", deducts_quota: false, is_active: true, max_consecutive_days: null }] })} className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-[#163D64]"><Plus size={14} />Tambah jenis</button>}

      <h4 className="mb-2 mt-6 text-sm font-bold text-[#163D64]">Saldo Kuota Cuti Tahun {year}</h4>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
            <tr><th className="px-2 py-2">Karyawan</th><th className="px-2 py-2 text-right">Kuota</th><th className="px-2 py-2 text-right">Terpakai (ACC)</th><th className="px-2 py-2 text-right">Menunggu ACC</th><th className="px-2 py-2 text-right">Sisa</th>{canEdit && <th className="px-2 py-2 text-right">Ubah kuota karyawan</th>}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {balances.length === 0 ? <tr><td colSpan={canEdit ? 6 : 5} className="p-5 text-center text-slate-500">Belum ada karyawan aktif yang tertaut ke akun user.</td></tr> : balances.map((row) => (
              <tr key={row.user_id}>
                <td className="px-2 py-2"><div className="font-semibold text-slate-800">{row.employee_name}</div><div className="text-[10px] text-slate-400">{row.employee_number}</div></td>
                <td className="px-2 py-2 text-right tabular-nums">{row.quota}{row.has_override && <span className="ml-1 rounded bg-sky-50 px-1 text-[9px] font-bold text-sky-700">KHUSUS</span>}</td>
                <td className="px-2 py-2 text-right tabular-nums">{row.used}</td>
                <td className="px-2 py-2 text-right tabular-nums">{row.pending}</td>
                <td className={`px-2 py-2 text-right font-bold tabular-nums ${row.remaining <= 0 ? "text-red-700" : "text-emerald-700"}`}>{row.remaining}</td>
                {canEdit && (
                  <td className="px-2 py-2"><div className="flex items-center justify-end gap-1.5">
                    <input type="number" min={0} max={365} aria-label={`Kuota ${row.employee_name}`} placeholder={String(row.quota)} value={quotaEdits[row.user_id] ?? ""} onChange={(event) => setQuotaEdits((current) => ({ ...current, [row.user_id]: event.target.value }))} className={`${input} w-20 text-right`} />
                    <button type="button" disabled={(quotaEdits[row.user_id] ?? "") === ""} onClick={() => void saveQuota(row, quotaEdits[row.user_id] ?? "")} className="h-9 rounded-lg bg-[#0876CD] px-3 text-xs font-semibold text-white disabled:opacity-40">Simpan</button>
                    {row.has_override && <button type="button" onClick={() => void saveQuota(row, null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700">Standar</button>}
                  </div></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Daftar Persetujuan & Pengajuan Lembur untuk Direktur / Executive
// ---------------------------------------------------------------------------

interface HrLeadOvertime {
  id: string;
  user_id?: string;
  employee_id?: string;
  employee_name: string;
  employee_number?: string;
  work_date: string;
  start_time: string;
  end_time: string;
  duration_hours: number | string;
  overtime_rate?: number | string;
  overtime_amount?: number | string;
  reason: string;
  status: string;
  rejection_reason?: string | null;
  project_code?: string | null;
  project_name?: string | null;
  is_hr_lead?: boolean;
}

export function HrLeadOvertimeInbox() {
  const { user } = useAuth();
  const [rows, setRows] = useState<HrLeadOvertime[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [allowed, setAllowed] = useState(true);

  const [query, setQuery] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [monthFilter, setMonthFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get("/api/v1/requests/hr-lead/overtimes");
      setRows(Array.isArray(response.data) ? response.data : []);
    } catch {
      setAllowed(false); // bukan Direktur/Executive: panel disembunyikan
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const employeeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      const key = row.employee_id || row.user_id || row.employee_name;
      if (key && !map.has(key)) {
        map.set(key, row.employee_number ? `${row.employee_name} (${row.employee_number})` : row.employee_name);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  const pendingCount = useMemo(
    () => rows.filter((r) => ["SUBMITTED", "VERIFIED_HR_STAFF"].includes(r.status)).length,
    [rows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      const workDate = String(row.work_date).slice(0, 10);
      const empKey = row.employee_id || row.user_id || row.employee_name;
      if (employeeFilter && empKey !== employeeFilter) return false;
      if (statusFilter === "PENDING" && !["SUBMITTED", "VERIFIED_HR_STAFF"].includes(row.status)) return false;
      if (statusFilter !== "ALL" && statusFilter !== "PENDING" && row.status !== statusFilter) return false;
      if (monthFilter && !workDate.startsWith(monthFilter)) return false;
      if (fromDate && workDate < fromDate) return false;
      if (toDate && workDate > toDate) return false;
      if (q) {
        const hay = [row.employee_name, row.employee_number, row.reason, row.project_code, row.project_name].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, query, employeeFilter, statusFilter, monthFilter, fromDate, toDate]);

  const maxPage = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, maxPage);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasFilters = Boolean(query || employeeFilter || statusFilter !== "ALL" || monthFilter || fromDate || toDate);
  const resetFilters = () => {
    setQuery(""); setEmployeeFilter(""); setStatusFilter("ALL"); setMonthFilter(""); setFromDate(""); setToDate(""); setPage(1);
  };

  async function decide(row: HrLeadOvertime, decision: "APPROVE" | "REJECT") {
    const reason = decision === "REJECT" ? rejectReason.trim() : "";
    if (decision === "REJECT" && !reason) {
      toast.error("Alasan penolakan lembur wajib diisi.");
      return;
    }
    setBusyId(row.id);
    try {
      await api.post(`/api/v1/requests/hr-lead/overtimes/${row.id}/decision`, { decision, reason });
      toast.success(decision === "APPROVE" ? "Lembur disetujui." : "Lembur ditolak.");
      setRejectingId(null);
      setRejectReason("");
      await load();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Gagal memproses keputusan lembur."));
    } finally {
      setBusyId(null);
    }
  }

  if (!allowed) return null;
  return (
    <section className="mb-5 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs" aria-label="Daftar persetujuan lembur Direktur">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          <h3 className="text-sm font-bold text-[#163D64]">Daftar Persetujuan &amp; Pengajuan Lembur (Direktur / Executive)</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Seluruh pengajuan lembur perusahaan (termasuk pengajuan HR Tier 1) dapat ditinjau dan disetujui langsung oleh Direktur.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pendingCount > 0 && (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">
              {pendingCount} menunggu keputusan
            </span>
          )}
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{filtered.length} data</span>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 bg-[#F8FAFC] p-3 text-xs">
        <label className="relative flex min-w-[180px] flex-1 flex-col gap-1 sm:max-w-[240px]">
          <span className="text-[10px] font-semibold text-slate-500">Cari</span>
          <Search size={14} className="pointer-events-none absolute left-3 top-[29px] text-slate-400" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="Karyawan, alasan, proyek…" className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 outline-none focus:border-[#0876CD]" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold text-slate-500">Karyawan</span>
          <select value={employeeFilter} onChange={(e) => { setEmployeeFilter(e.target.value); setPage(1); }} className="h-9 min-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5">
            <option value="">Semua karyawan</option>
            {employeeOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold text-slate-500">Status</span>
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="h-9 min-w-[155px] rounded-lg border border-slate-200 bg-white px-2.5">
            <option value="ALL">Semua status</option>
            <option value="PENDING">Menunggu Keputusan</option>
            <option value="SUBMITTED">Belum Diverifikasi</option>
            <option value="VERIFIED_HR_STAFF">Terverifikasi HR</option>
            <option value="APPROVED">Disetujui</option>
            <option value="REJECTED">Ditolak</option>
            <option value="PAID">Sudah Dibayar</option>
          </select>
        </label>
        <label className="relative flex flex-col gap-1">
          <span className="text-[10px] font-semibold text-slate-500">Bulan kerja</span>
          <CalendarDays size={14} className="pointer-events-none absolute left-2.5 top-[29px] text-slate-400" />
          <input type="month" value={monthFilter} onChange={(e) => { setMonthFilter(e.target.value); setPage(1); }} className="h-9 w-36 rounded-lg border border-slate-200 bg-white pl-8 pr-2" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold text-slate-500">Dari tanggal</span>
          <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} className="h-9 w-36 rounded-lg border border-slate-200 bg-white px-2" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold text-slate-500">Sampai tanggal</span>
          <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} className="h-9 w-36 rounded-lg border border-slate-200 bg-white px-2" />
        </label>
        {hasFilters && (
          <button type="button" onClick={resetFilters} className="h-9 rounded-lg border border-slate-200 bg-white px-3 font-semibold text-slate-600 hover:bg-slate-100">
            Reset
          </button>
        )}
      </div>

      {loading ? (
        <div className="p-10 text-center text-xs text-slate-500">Memuat daftar lembur…</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[#F8FAFC] text-[10px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-3">Karyawan</th>
                <th className="px-3 py-3">Tanggal &amp; Jam</th>
                <th className="px-3 py-3">Durasi</th>
                <th className="px-3 py-3">Tarif / Estimasi</th>
                <th className="px-3 py-3">Alasan &amp; Proyek</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageRows.map((row) => {
                const status = OVERTIME_STATUS_LABEL[row.status] ?? { label: row.status, className: "bg-slate-100 text-slate-700" };
                const canDecide = ["SUBMITTED", "VERIFIED_HR_STAFF"].includes(row.status) && row.user_id !== user?.id;
                const isLocked = !["SUBMITTED", "VERIFIED_HR_STAFF"].includes(row.status);
                return (
                  <tr key={row.id} className="align-top hover:bg-slate-50/70">
                    <td className="px-3 py-3">
                      <div className="font-semibold text-slate-900">{row.employee_name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        {row.employee_number && <span className="font-mono text-[10px] text-slate-400">{row.employee_number}</span>}
                        {row.is_hr_lead && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">HR Tier 1</span>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="font-semibold text-slate-800">{formatDate(row.work_date)}</div>
                      <div className="mt-0.5 text-slate-500">{row.start_time} – {row.end_time}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold text-slate-700">{row.duration_hours} jam</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="text-slate-500">{Number(row.overtime_rate ?? 0) > 0 ? `${rupiah(row.overtime_rate)}/jam` : "—"}</div>
                      <div className="mt-0.5 font-bold text-[#0876CD]">{Number(row.overtime_amount ?? 0) > 0 ? rupiah(row.overtime_amount) : "—"}</div>
                    </td>
                    <td className="min-w-[180px] max-w-[280px] px-3 py-3">
                      <div className="text-slate-800">{row.reason || "—"}</div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        {row.project_code || row.project_name ? `${row.project_code ?? ""} ${row.project_name ?? ""}`.trim() : "Proyek tidak tertaut"}
                      </div>
                      {row.status === "REJECTED" && row.rejection_reason && (
                        <div className="mt-1 text-[10px] text-red-700">Alasan tolak: {row.rejection_reason}</div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold ${status.className}`}>
                        {isLocked && <Lock size={10} />}
                        {status.label}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {canDecide ? (
                          rejectingId === row.id ? (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <input
                                value={rejectReason}
                                onChange={(e) => setRejectReason(e.target.value)}
                                placeholder="Alasan penolakan wajib"
                                aria-label="Alasan penolakan lembur"
                                className="h-8 min-w-40 rounded-lg border border-red-200 px-2"
                                disabled={busyId === row.id}
                              />
                              <button type="button" disabled={busyId === row.id || !rejectReason.trim()} onClick={() => void decide(row, "REJECT")} className="h-8 rounded-lg bg-red-600 px-2.5 font-bold text-white disabled:opacity-50">
                                {busyId === row.id ? "…" : "Konfirmasi Tolak"}
                              </button>
                              <button type="button" onClick={() => { setRejectingId(null); setRejectReason(""); }} className="h-8 rounded-lg border border-slate-200 px-2">Batal</button>
                            </div>
                          ) : (
                            <>
                              <button type="button" disabled={busyId === row.id} onClick={() => { setRejectingId(row.id); setRejectReason(""); }} className="h-8 rounded-lg border border-red-200 px-2.5 font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">Tolak</button>
                              <button type="button" disabled={busyId === row.id} onClick={() => void decide(row, "APPROVE")} className="h-8 rounded-lg bg-emerald-600 px-2.5 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                                {busyId === row.id ? "Menyimpan…" : "ACC Lembur"}
                              </button>
                            </>
                          )
                        ) : (
                          <span className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-500">
                            <Lock size={11} /> {row.user_id === user?.id ? "Pengajuan sendiri" : "Selesai"}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada pengajuan lembur yang cocok dengan filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-600">
        <div className="flex items-center gap-3">
          <span>Menampilkan {filtered.length ? (safePage - 1) * pageSize + 1 : 0}–{Math.min(safePage * pageSize, filtered.length)} dari {filtered.length}</span>
          <label className="flex items-center gap-1.5">
            Baris
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="h-8 rounded-lg border border-slate-200 bg-white px-2">
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Halaman sebelumnya" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={15} /></button>
          <span className="min-w-20 text-center">Halaman {safePage} / {maxPage}</span>
          <button type="button" aria-label="Halaman berikutnya" disabled={safePage >= maxPage} onClick={() => setPage((p) => Math.min(maxPage, p + 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={15} /></button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Dashboard Rekap HR (Perhitungan Cuti, Lembur, Sisa Kuota & Request per Karyawan)
// ---------------------------------------------------------------------------

interface HrRecapRow {
  employee_id: string;
  user_id: string | null;
  employee_number: string;
  employee_name: string;
  employment_status: string;
  leave: {
    total_requests: number;
    approved_days: number;
    pending_days: number;
    rejected_count: number;
    quota: number;
    used_year: number;
    remaining_year: number;
  };
  overtime: {
    total_requests: number;
    approved_hours: number;
    approved_amount: number;
    pending_hours: number;
    pending_amount: number;
    paid_hours: number;
    paid_amount: number;
    rejected_count: number;
  };
  other_requests_count: number;
}

interface HrRecapResponse {
  year: number;
  summary: {
    total_employees: number;
    leave_requests: number;
    leave_approved_days: number;
    leave_pending_days: number;
    overtime_requests: number;
    overtime_approved_hours: number;
    overtime_approved_amount: number;
    overtime_pending_hours: number;
    overtime_pending_amount: number;
    overtime_paid_hours: number;
    overtime_paid_amount: number;
    other_requests: number;
  };
  rows: HrRecapRow[];
}

function formatHoursMinutes(hoursValue: number) {
  const totalMinutes = Math.round(Number(hoursValue || 0) * 60);
  if (totalMinutes <= 0) return "0 jam";
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 && m > 0 ? `${h} jam ${m} mnt` : h > 0 ? `${h} jam` : `${m} mnt`;
}

export function HrRecapDashboard() {
  const [employeeId, setEmployeeId] = useState("");
  const [month, setMonth] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [search, setSearch] = useState("");
  const [data, setData] = useState<HrRecapResponse | null>(null);
  const [allEmployees, setAllEmployees] = useState<Array<{ id: string; name: string; number: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [detailEmployee, setDetailEmployee] = useState<{ id: string; employee_name: string; employee_number: string } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number> = { year };
      if (employeeId) params.employee_id = employeeId;
      if (month) params.month = month;
      if (fromDate) params.from_date = fromDate;
      if (toDate) params.to_date = toDate;
      const response = await api.get("/api/v1/hr/recap", { params });
      const payload = response.data?.data as HrRecapResponse | undefined;
      if (payload) {
        setData(payload);
        if (!employeeId) {
          setAllEmployees(
            payload.rows.map((r) => ({ id: r.employee_id, name: r.employee_name, number: r.employee_number })),
          );
        }
      }
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Gagal memuat Dashboard Rekap HR."));
    } finally {
      setLoading(false);
    }
  }, [employeeId, month, fromDate, toDate, year]);

  useEffect(() => { void load(); }, [load]);

  const visibleRows = useMemo(() => {
    const rows = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.employee_name, r.employee_number].join(" ").toLowerCase().includes(q),
    );
  }, [data, search]);

  const maxPage = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, maxPage);
  const pageRows = visibleRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasFilters = Boolean(employeeId || month || fromDate || toDate || search);
  const reset = () => {
    setEmployeeId("");
    setMonth("");
    setFromDate("");
    setToDate("");
    setSearch("");
    setPage(1);
  };

  const summary = data?.summary;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-[#163D64]">Dashboard Rekap HR — Cuti, Lembur &amp; Pengajuan</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Perhitungan akumulasi jumlah pengajuan cuti, sisa kuota tahunan, jam &amp; upah lembur, serta request lain per karyawan.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw size={13} /> Muat Ulang
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-2 text-xs">
          <label className="relative flex min-w-[170px] flex-1 flex-col gap-1 sm:max-w-[220px]">
            <span className="text-[10px] font-semibold text-slate-500">Cari Karyawan</span>
            <Search size={14} className="pointer-events-none absolute left-3 top-[29px] text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nama atau kode…"
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 outline-none focus:border-[#0876CD]"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Filter Karyawan</span>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="h-9 min-w-[180px] rounded-lg border border-slate-200 bg-white px-2.5"
            >
              <option value="">Semua karyawan</option>
              {allEmployees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.number})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Bulan</span>
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                if (e.target.value) { setFromDate(""); setToDate(""); setYear(Number(e.target.value.slice(0, 4))); }
              }}
              className="h-9 w-36 rounded-lg border border-slate-200 bg-white px-2"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Dari Tanggal</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); if (e.target.value) setMonth(""); }}
              className="h-9 w-36 rounded-lg border border-slate-200 bg-white px-2"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Sampai Tanggal</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); if (e.target.value) setMonth(""); }}
              className="h-9 w-36 rounded-lg border border-slate-200 bg-white px-2"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Tahun Kuota</span>
            <input
              type="number"
              min={2020}
              max={2099}
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || new Date().getFullYear())}
              className="h-9 w-24 rounded-lg border border-slate-200 bg-white px-2"
            />
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={reset}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 font-semibold text-slate-600 hover:bg-slate-100"
            >
              Reset
            </button>
          )}
        </div>
      </section>

      {summary && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
            <div className="text-[11px] font-semibold text-slate-500">Karyawan Terfilter</div>
            <div className="mt-1 text-2xl font-extrabold text-[#163D64]">{summary.total_employees}</div>
            <div className="mt-1 text-[11px] text-slate-500">Tahun kuota {data?.year}</div>
          </div>
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
            <div className="text-[11px] font-semibold text-slate-500">Rekap Cuti</div>
            <div className="mt-1 text-2xl font-extrabold text-emerald-700">{summary.leave_approved_days} hari</div>
            <div className="mt-1 text-[11px] text-slate-500">
              {summary.leave_requests} pengajuan · {summary.leave_pending_days} hari menunggu ACC
            </div>
          </div>
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
            <div className="text-[11px] font-semibold text-slate-500">Lembur Disetujui</div>
            <div className="mt-1 text-xl font-extrabold text-[#0876CD]">{formatHoursMinutes(summary.overtime_approved_hours)}</div>
            <div className="mt-1 text-[11px] font-semibold text-slate-700">{rupiah(summary.overtime_approved_amount)}</div>
          </div>
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
            <div className="text-[11px] font-semibold text-slate-500">Lembur Menunggu ACC</div>
            <div className="mt-1 text-xl font-extrabold text-amber-700">{formatHoursMinutes(summary.overtime_pending_hours)}</div>
            <div className="mt-1 text-[11px] font-semibold text-slate-700">{rupiah(summary.overtime_pending_amount)}</div>
          </div>
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
            <div className="text-[11px] font-semibold text-slate-500">Lembur Dibayar &amp; Lainnya</div>
            <div className="mt-1 text-xl font-extrabold text-slate-900">{rupiah(summary.overtime_paid_amount)}</div>
            <div className="mt-1 text-[11px] text-slate-500">
              {formatHoursMinutes(summary.overtime_paid_hours)} · {summary.other_requests} request lain
            </div>
          </div>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h3 className="text-sm font-bold text-[#163D64]">Rekap Per Karyawan ({visibleRows.length})</h3>
        </div>
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Menghitung rekap karyawan…</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Karyawan</th>
                  <th className="px-3 py-3">Cuti Diajukan</th>
                  <th className="px-3 py-3 text-right">Kuota / Sisa {data?.year}</th>
                  <th className="px-3 py-3 text-right">Lembur Disetujui</th>
                  <th className="px-3 py-3 text-right">Lembur Menunggu</th>
                  <th className="px-3 py-3 text-right">Lembur Dibayar</th>
                  <th className="px-3 py-3 text-right">Request Lain</th>
                  <th className="px-3 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((row) => (
                  <tr key={row.employee_id} className="align-top hover:bg-slate-50/70">
                    <td className="px-3 py-3">
                      <div className="font-semibold text-slate-900">{row.employee_name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-slate-400">{row.employee_number}</span>
                        {row.employment_status !== "ACTIVE" && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-600">{row.employment_status}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-semibold text-slate-800">{row.leave.total_requests} pengajuan</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        ACC: <strong className="text-emerald-700">{row.leave.approved_days} hr</strong> · Pending: <strong>{row.leave.pending_days} hr</strong>
                        {row.leave.rejected_count > 0 ? ` · Tolak: ${row.leave.rejected_count}` : ""}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                      <div>Kuota {row.leave.quota} hr · Terpakai {row.leave.used_year} hr</div>
                      <div className={`mt-0.5 font-bold ${row.leave.remaining_year <= 0 ? "text-red-700" : "text-emerald-700"}`}>
                        Sisa {row.leave.remaining_year} hari
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                      <div className="font-semibold text-slate-800">{formatHoursMinutes(row.overtime.approved_hours)}</div>
                      <div className="mt-0.5 font-bold text-[#0876CD]">{rupiah(row.overtime.approved_amount)}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                      <div className="font-semibold text-amber-800">{formatHoursMinutes(row.overtime.pending_hours)}</div>
                      <div className="mt-0.5 text-slate-600">{rupiah(row.overtime.pending_amount)}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                      <div className="font-semibold text-slate-800">{formatHoursMinutes(row.overtime.paid_hours)}</div>
                      <div className="mt-0.5 text-slate-600">{rupiah(row.overtime.paid_amount)}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-slate-700">
                      {row.other_requests_count}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailEmployee({ id: row.employee_id, employee_name: row.employee_name, employee_number: row.employee_number })}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                        >
                          <Eye size={12} /> Detail Lembur
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {pageRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      Tidak ada data karyawan untuk filter ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-600">
          <div className="flex items-center gap-3">
            <span>Menampilkan {visibleRows.length ? (safePage - 1) * pageSize + 1 : 0}–{Math.min(safePage * pageSize, visibleRows.length)} dari {visibleRows.length}</span>
            <label className="flex items-center gap-1.5">
              Baris
              <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="h-8 rounded-lg border border-slate-200 bg-white px-2">
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Halaman sebelumnya" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={15} /></button>
            <span className="min-w-20 text-center">Halaman {safePage} / {maxPage}</span>
            <button type="button" aria-label="Halaman berikutnya" disabled={safePage >= maxPage} onClick={() => setPage((p) => Math.min(maxPage, p + 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={15} /></button>
          </div>
        </div>
      </section>

      {detailEmployee && <EmployeeOvertimeDetailModal employee={detailEmployee} onClose={() => setDetailEmployee(null)} />}
    </div>
  );
}
