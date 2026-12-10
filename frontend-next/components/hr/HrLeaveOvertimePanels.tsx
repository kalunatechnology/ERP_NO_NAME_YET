"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import toast from "react-hot-toast";
import api from "@/lib/api/axios";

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
// Kotak persetujuan Direktur untuk lembur HR Tier 1
// ---------------------------------------------------------------------------

interface HrLeadOvertime {
  id: string;
  employee_name: string;
  work_date: string;
  start_time: string;
  end_time: string;
  duration_hours: number | string;
  reason: string;
  status: string;
}

export function HrLeadOvertimeInbox() {
  const [rows, setRows] = useState<HrLeadOvertime[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [allowed, setAllowed] = useState(true);

  const load = useCallback(async () => {
    try {
      const response = await api.get("/api/v1/requests/hr-lead/overtimes");
      setRows(Array.isArray(response.data) ? response.data : []);
    } catch {
      setAllowed(false); // bukan Direktur/Executive: kotak disembunyikan
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function decide(row: HrLeadOvertime, decision: "APPROVE" | "REJECT") {
    let reason = "";
    if (decision === "REJECT") {
      reason = window.prompt("Alasan penolakan lembur (wajib):")?.trim() ?? "";
      if (!reason) return;
    } else if (!window.confirm(`Setujui lembur ${row.employee_name} (${row.duration_hours} jam)?`)) return;
    setBusyId(row.id);
    try {
      await api.post(`/api/v1/requests/hr-lead/overtimes/${row.id}/decision`, { decision, reason });
      toast.success(decision === "APPROVE" ? "Lembur disetujui." : "Lembur ditolak.");
      await load();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Gagal memproses keputusan lembur."));
    } finally {
      setBusyId(null);
    }
  }

  if (!allowed || rows.length === 0) return null;
  return (
    <section className="mb-4 rounded-2xl border border-amber-200 bg-amber-50/60 p-4" aria-label="Lembur HR menunggu persetujuan Direktur">
      <h3 className="text-sm font-bold text-amber-900">Lembur HR menunggu persetujuan Direktur/Executive</h3>
      <p className="mb-3 text-xs text-amber-800">HR tidak dapat menyetujui lemburnya sendiri, sehingga keputusan ada pada Anda.</p>
      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-100 bg-white p-3 text-xs">
            <div>
              <div className="font-semibold text-slate-900">{row.employee_name} · {formatDate(row.work_date)} · {row.start_time}–{row.end_time} ({row.duration_hours} jam)</div>
              <div className="mt-0.5 text-slate-600">{row.reason}</div>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={busyId === row.id} onClick={() => void decide(row, "REJECT")} className="h-8 rounded-lg border border-red-200 px-3 font-bold text-red-700 disabled:opacity-50">Tolak</button>
              <button type="button" disabled={busyId === row.id} onClick={() => void decide(row, "APPROVE")} className="h-8 rounded-lg bg-emerald-600 px-3 font-bold text-white disabled:opacity-50">Setujui</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
