"use client";
import { showConfirm } from "@/components/ui/GlobalDialogProvider";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Wallet,
  CheckCircle2,
  XCircle,
  Send,
  RefreshCw,
  Eye,
  X,
  Search,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Download,
  UserX,
  Trash2,
  Lock,
  Pencil,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import toast from "react-hot-toast";
import api from "@/lib/api/axios";
import { useAuth } from "@/contexts/AuthContext";
import { localDateKey } from "@/lib/utils";
import { getApiErrorDetail } from "@/lib/api/project.api";
import { loadHrEvidence, uploadHrEvidence } from "@/lib/api/hr-evidence.api";
import { EmployeeOvertimeDetailModal, LeavePolicyPanel } from "@/components/hr/HrLeaveOvertimePanels";

interface OvertimeItem {
  id: string;
  user_id?: string;
  employee_id: string;
  employee_number?: string;
  employee_name?: string;
  project_id?: string | null;
  project_code?: string;
  project_name?: string;
  work_date: string;
  start_time: string;
  end_time: string;
  duration_hours: number | string;
  overtime_rate: number | string;
  overtime_amount: number | string;
  evidence_url?: string | null;
  reason: string;
  status: string;
  rejection_reason?: string | null;
  payroll_run_id?: string | null;
}

interface PayrollRunLine {
  id: string;
  employee_id: string;
  employee_number?: string;
  employee_name?: string;
  gross_salary: number | string;
  allowances?: number | string;
  overtime_hours?: number | string;
  overtime_pay: number | string;
  employee_tax?: number | string;
  employee_bpjs?: number | string;
  net_salary: number | string;
}

interface PayrollRun {
  id: string;
  run_number: string;
  period_start: string;
  period_end: string;
  payment_date?: string | null;
  status: string;
  gross_total: number | string;
  deduction_total: number | string;
  net_total: number | string;
  finance_decision_note?: string | null;
  lines?: PayrollRunLine[];
}

interface PayslipItem {
  id: string;
  employee_number?: string;
  employee_name?: string;
  gross_salary: number | string;
  allowances?: number | string;
  overtime_hours?: number | string;
  overtime_pay: number | string;
  employee_tax?: number | string;
  employee_bpjs?: number | string;
  net_salary: number | string;
  payroll_run?: {
    run_number: string;
    period_start?: string | null;
    period_end?: string | null;
    payment_date?: string | null;
    status: string;
    journal_entry_id?: string | null;
  } | null;
}

interface EmployeeItem {
  id: string;
  employee_number: string;
  employee_name: string;
  employment_status: string;
  monthly_salary: number | string | null;
  standard_hourly_rate?: number | string | null;
  overtime_hourly_rate?: number | string | null;
  cost_center_id?: string | null;
  user_id?: string | null;
  linked_user?: { id: string; full_name: string; email: string } | null;
}

interface CostCenterItem {
  id: string;
  cost_center_code: string;
  cost_center_name: string;
}

interface MyOvertimePricing {
  configured: boolean;
  overtime_hourly_rate: number | null;
  source?: "EMPLOYEE_OVERRIDE" | "COMPANY_DEFAULT" | "PROFILE_FORMULA";
}

interface EmployeeUserOption {
  id: string;
  full_name: string;
  email: string;
}

const formatIdr = (val: unknown) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(
    Number(val ?? 0),
  );

const formatRateInput = (value: unknown) => value == null ? "" : String(value);
const formatAmountInput = (value: unknown) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits ? Number(digits).toLocaleString("id-ID") : "";
};
const parseAmountInput = (value: string) => value.replace(/\D/g, "");

function resolveOvertimePrice(overtime: OvertimeItem, employee?: EmployeeItem, defaultRate = 0) {
  const storedRate = Number(overtime.overtime_rate ?? 0);
  const storedAmount = Number(overtime.overtime_amount ?? 0);
  if (storedRate > 0 && storedAmount > 0) return { rate: storedRate, amount: storedAmount };

  const employeeRate = Number(employee?.overtime_hourly_rate ?? 0);
  const configuredRate = employeeRate > 0 ? employeeRate : defaultRate;
  const hours = Number(overtime.duration_hours);
  if (configuredRate > 0 && Number.isFinite(hours) && hours > 0) {
    return { rate: configuredRate, amount: Math.round(configuredRate * hours * 100) / 100 };
  }

  const hourlyRate = Number(employee?.standard_hourly_rate ?? 0);
  const monthlySalary = Number(employee?.monthly_salary ?? 0);
  const baseHourlyRate = hourlyRate > 0 ? hourlyRate : monthlySalary > 0 ? monthlySalary / 173 : 0;
  if (employee?.employment_status !== "ACTIVE" || baseHourlyRate <= 0 || !Number.isFinite(hours) || hours <= 0) return null;
  const rate = Math.round(baseHourlyRate * 1.5 * 100) / 100;
  return { rate, amount: Math.round(rate * hours * 100) / 100 };
}

const overtimePayLabel = (overtime: OvertimeItem, employee?: EmployeeItem) => {
  const price = resolveOvertimePrice(overtime, employee);
  return price ? formatIdr(price.amount) : "Belum dapat dihitung";
};

const overtimeEmployeeLabel = (overtime: Pick<OvertimeItem, "employee_name" | "employee_number">) => {
  const name = String(overtime.employee_name ?? "").trim();
  const number = String(overtime.employee_number ?? "").trim();
  const usableName = name && name !== number && name !== "Nama karyawan belum diisi" ? name : "";
  if (usableName) return number ? `${usableName} (${number})` : usableName;
  return number ? `Nama belum diisi (${number})` : "Nama karyawan belum diisi";
};

const formatPeriodDate = (value?: string | null) => {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
};

const formatPayslipPeriod = (run?: PayslipItem["payroll_run"]) => {
  if (!run?.period_start && !run?.period_end) return "Periode tidak tersedia";
  return `${formatPeriodDate(run.period_start)} – ${formatPeriodDate(run.period_end)}`;
};

const escapePayslipHtml = (text: unknown) =>
  String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function downloadPayslipPdf(slip: PayslipItem) {
  const printWindow = window.open("", "_blank", "width=820,height=700");
  if (!printWindow) {
    toast.error("Pop-up diblokir browser. Izinkan pop-up untuk mengunduh/mencetak slip gaji.");
    return;
  }

  const runNumber = slip.payroll_run?.run_number || "SLIP-GAJI";
  const periodLabel = formatPayslipPeriod(slip.payroll_run);
  const paymentDateLabel = slip.payroll_run?.payment_date ? formatPeriodDate(slip.payroll_run.payment_date) : "-";
  const statusLabel = slip.payroll_run?.status || "-";
  const allowances = Number(slip.allowances ?? 0);
  const tax = Number(slip.employee_tax ?? 0);
  const bpjs = Number(slip.employee_bpjs ?? 0);
  const employeeName = slip.employee_name || "-";
  const employeeNumber = slip.employee_number || "-";

  const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Slip Gaji ${escapePayslipHtml(runNumber)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; margin: 32px; font-size: 13px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #163d64; padding-bottom: 12px; margin-bottom: 20px; }
    .title { font-size: 20px; font-weight: 700; color: #163d64; margin: 0; }
    .subtitle { color: #475569; margin-top: 4px; font-size: 12px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #ecfdf5; color: #047857; font-weight: 700; font-size: 11px; }
    .meta { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    .meta td { padding: 4px 0; }
    .meta td.label { color: #64748b; width: 150px; }
    .items { width: 100%; border-collapse: collapse; margin-top: 8px; }
    .items th, .items td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; }
    .items th { background: #f8fafc; color: #1e293b; font-size: 12px; }
    .items td.amount, .items th.amount { text-align: right; font-variant-numeric: tabular-nums; }
    .total-row td { font-weight: 700; background: #f0fdf4; color: #065f46; font-size: 14px; }
    .footer { margin-top: 28px; font-size: 11px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">SLIP GAJI KARYAWAN</h1>
      <div class="subtitle">No. Referensi: <strong>${escapePayslipHtml(runNumber)}</strong></div>
    </div>
    <span class="badge">${escapePayslipHtml(statusLabel)}</span>
  </div>
  <table class="meta">
    <tr><td class="label">Nama Karyawan</td><td>: <strong>${escapePayslipHtml(employeeName)}</strong></td></tr>
    <tr><td class="label">NIK / ID Karyawan</td><td>: ${escapePayslipHtml(employeeNumber)}</td></tr>
    <tr><td class="label">Periode Gaji</td><td>: <strong>${escapePayslipHtml(periodLabel)}</strong></td></tr>
    <tr><td class="label">Tanggal Pembayaran</td><td>: ${escapePayslipHtml(paymentDateLabel)}</td></tr>
  </table>
  <table class="items">
    <thead>
      <tr><th>Komponen</th><th class="amount">Nominal</th></tr>
    </thead>
    <tbody>
      <tr><td>Gaji Pokok</td><td class="amount">${escapePayslipHtml(formatIdr(slip.gross_salary))}</td></tr>
      ${allowances > 0 ? `<tr><td>Tunjangan</td><td class="amount">${escapePayslipHtml(formatIdr(allowances))}</td></tr>` : ""}
      <tr><td>Lembur (${escapePayslipHtml(slip.overtime_hours ?? 0)} jam)</td><td class="amount">${escapePayslipHtml(formatIdr(slip.overtime_pay))}</td></tr>
      ${tax > 0 ? `<tr><td>Potongan Pajak (PPh)</td><td class="amount">- ${escapePayslipHtml(formatIdr(tax))}</td></tr>` : ""}
      ${bpjs > 0 ? `<tr><td>Potongan BPJS Karyawan</td><td class="amount">- ${escapePayslipHtml(formatIdr(bpjs))}</td></tr>` : ""}
      <tr class="total-row"><td>Total Diterima (Net Salary)</td><td class="amount">${escapePayslipHtml(formatIdr(slip.net_salary))}</td></tr>
    </tbody>
  </table>
  <div class="footer">Dokumen ini dihasilkan dari sistem HR &amp; Payroll pada ${escapePayslipHtml(new Date().toLocaleString("id-ID"))}. Pilih &ldquo;Save as PDF&rdquo; pada dialog cetak untuk menyimpan file PDF.</div>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => {
    printWindow.print();
  }, 200);
}

interface HrPayrollTabsProps {
  section: "overtime" | "ops" | "lead";
  hrTier: number;
  financeTier: number;
  companyHasFinance?: boolean;
}

function computeOvertimeDuration(startTime: string, endTime: string) {
  const [sh, sm] = String(startTime || "").split(":").map(Number);
  const [eh, em] = String(endTime || "").split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return { totalMinutes: 0, hours: 0, label: "Jam tidak valid" };
  const totalMinutes = (eh * 60 + em) - (sh * 60 + sm);
  if (totalMinutes <= 0) return { totalMinutes: 0, hours: 0, label: "Jam selesai harus > jam mulai" };
  const hours = Math.round((totalMinutes / 60) * 100) / 100;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  const label = h > 0 && m > 0 ? `${h} jam ${m} menit` : h > 0 ? `${h} jam` : `${m} menit`;
  return { totalMinutes, hours, label };
}

function formatDurationWithMinutes(hoursValue: number | string | null | undefined, startTime?: string, endTime?: string) {
  if (startTime && endTime) {
    const computed = computeOvertimeDuration(startTime, endTime);
    if (computed.totalMinutes > 0) return computed.label;
  }
  const totalMinutes = Math.round(Number(hoursValue ?? 0) * 60);
  if (totalMinutes <= 0) return "0 menit";
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 && m > 0 ? `${h} jam ${m} menit` : h > 0 ? `${h} jam` : `${m} menit`;
}

export function HrPayrollTabs({ section, hrTier, financeTier, companyHasFinance = true }: HrPayrollTabsProps) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [myOvertimes, setMyOvertimes] = useState<OvertimeItem[]>([]);
  const [myOvertimePricing, setMyOvertimePricing] = useState<MyOvertimePricing>({ configured: false, overtime_hourly_rate: null });
  const [defaultOvertimeRate, setDefaultOvertimeRate] = useState("");
  const [savingDefaultOvertimeRate, setSavingDefaultOvertimeRate] = useState(false);
  const [defaultOvertimeRateSaveStatus, setDefaultOvertimeRateSaveStatus] = useState<"idle" | "saved" | "error">("idle");
  const [overtimeRateEdits, setOvertimeRateEdits] = useState<Record<string, string>>({});
  const [savingEmployeeOvertimeRates, setSavingEmployeeOvertimeRates] = useState<Record<string, boolean>>({});
  const [savedEmployeeOvertimeRates, setSavedEmployeeOvertimeRates] = useState<Record<string, boolean>>({});
  const [myPayslips, setMyPayslips] = useState<PayslipItem[]>([]);
  const [companyOvertimes, setCompanyOvertimes] = useState<OvertimeItem[]>([]);
  const [selectedOvertime, setSelectedOvertime] = useState<OvertimeItem | null>(null);
  const [editingOvertime, setEditingOvertime] = useState<OvertimeItem | null>(null);
  const [overtimeDetailEmployee, setOvertimeDetailEmployee] = useState<{ id: string; employee_name: string; employee_number: string } | null>(null);
  const [expandedPayrollRunId, setExpandedPayrollRunId] = useState<string | null>(null);
  const [payrollRuns, setPayrollRuns] = useState<PayrollRun[]>([]);
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [employeeUserOptions, setEmployeeUserOptions] = useState<EmployeeUserOption[]>([]);
  const [employeeUserOptionsError, setEmployeeUserOptionsError] = useState(false);
  const [employeeCreateOpen, setEmployeeCreateOpen] = useState(false);
  const [newEmployee, setNewEmployee] = useState({ employee_name: "", employee_number: "", monthly_salary: "", overtime_hourly_rate: "", cost_center_id: "" });
  const [costCenters, setCostCenters] = useState<CostCenterItem[]>([]);

  const [otForm, setOtForm] = useState({
    work_date: localDateKey(),
    start_time: "17:00",
    end_time: "20:00",
    duration_hours: "3",
    reason: "",
  });
  const [submittingOt, setSubmittingOt] = useState(false);
  const [overtimeEvidenceUrl, setOvertimeEvidenceUrl] = useState("");
  const [overtimeEvidenceName, setOvertimeEvidenceName] = useState("");
  const [uploadingOvertimeEvidence, setUploadingOvertimeEvidence] = useState(false);

  const [periodStart, setPeriodStart] = useState(() => {
    const d = new Date();
    return localDateKey(new Date(d.getFullYear(), d.getMonth(), 1));
  });
  const [periodEnd, setPeriodEnd] = useState(() => {
    const d = new Date();
    return localDateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  });
  const [generatingPayroll, setGeneratingPayroll] = useState(false);
  const [salaryEdits, setSalaryEdits] = useState<Record<string, string>>({});
  const [employeeProfileEdits, setEmployeeProfileEdits] = useState<Record<string, { name: string; number: string; status: string }>>({});
  const [costCenterEdits, setCostCenterEdits] = useState<Record<string, string>>({});
  const [employeeUserEdits, setEmployeeUserEdits] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [myOtRes, mySlipRes, myRateRes, companyRateRes] = await Promise.all([
        api.get("/api/v1/hr/overtimes/my").catch(() => ({ data: { results: [] } })),
        api.get("/api/v1/hr/payslips/my").catch(() => ({ data: { results: [] } })),
        api.get("/api/v1/hr/overtimes/my/rate").catch(() => ({ data: { data: { configured: false, overtime_hourly_rate: null } } })),
        hrTier <= 2 ? api.get("/api/v1/hr/overtimes/rate-settings").catch(() => ({ data: { data: { default_overtime_hourly_rate: null } } })) : Promise.resolve({ data: { data: { default_overtime_hourly_rate: null } } }),
      ]);
      setMyOvertimes(myOtRes.data?.results ?? []);
      setMyPayslips(mySlipRes.data?.results ?? []);
      setMyOvertimePricing(myRateRes.data?.data ?? { configured: false, overtime_hourly_rate: null });
      setDefaultOvertimeRate(formatRateInput(companyRateRes.data?.data?.default_overtime_hourly_rate));

      if (hrTier <= 2 || financeTier <= 1) {
        const [compOtRes, runsRes, empRes, costCenterRes, userOptionsRes] = await Promise.all([
          api.get("/api/v1/hr/overtimes").catch(() => ({ data: { results: [] } })),
          api.get("/api/v1/hr/payroll/runs").catch(() => ({ data: { results: [] } })),
          api.get("/api/v1/hr/employees").catch(() => ({ data: { results: [] } })),
          api.get("/api/v1/hr/cost-centers").catch(() => ({ data: { results: [] } })),
          api.get("/api/v1/hr/employee-user-options").catch(() => ({ data: { results: [], error: true } })),
        ]);
        setPayrollRuns(runsRes.data?.results ?? []);
        const empList: EmployeeItem[] = empRes.data?.results ?? [];
        const employeeById = new Map(empList.map((employee) => [employee.id, employee]));
        const overtimeRows: OvertimeItem[] = (compOtRes.data?.results ?? []).map((overtime: OvertimeItem) => {
          const employee = employeeById.get(overtime.employee_id);
          const profileName = String(employee?.employee_name ?? "").trim();
          const accountName = String(employee?.linked_user?.full_name ?? "").trim();
          const requestName = String(overtime.employee_name ?? "").trim();
          return {
            ...overtime,
            employee_name: profileName || accountName || (requestName === "Nama karyawan belum diisi" ? "" : requestName),
            employee_number: overtime.employee_number || employee?.employee_number || "",
          };
        });
        setCompanyOvertimes(overtimeRows);
        setEmployees(empList);
        setEmployeeUserOptions(userOptionsRes.data?.results ?? []);
        setEmployeeUserOptionsError(Boolean(userOptionsRes.data?.error));
        setCostCenters(costCenterRes.data?.results ?? []);
        const edits: Record<string, string> = {};
        const overtimeRatesByEmployee: Record<string, string> = {};
        const profileEdits: Record<string, { name: string; number: string; status: string }> = {};
        const costCenterEditsByEmployee: Record<string, string> = {};
        for (const e of empList) {
          edits[e.id] = e.monthly_salary == null ? "" : String(e.monthly_salary);
          overtimeRatesByEmployee[e.id] = formatRateInput(e.overtime_hourly_rate);
          profileEdits[e.id] = { name: e.employee_name, number: e.employee_number, status: e.employment_status };
          costCenterEditsByEmployee[e.id] = String(e.cost_center_id ?? "");
        }
        setSalaryEdits(edits);
        setOvertimeRateEdits(overtimeRatesByEmployee);
        setEmployeeProfileEdits(profileEdits);
        setCostCenterEdits(costCenterEditsByEmployee);
        setEmployeeUserEdits({});
      }
    } finally {
      setLoading(false);
    }
  }, [hrTier, financeTier]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const saveDefaultOvertimeRate = async () => {
    if (hrTier !== 1 || savingDefaultOvertimeRate) return;
    setSavingDefaultOvertimeRate(true);
    setDefaultOvertimeRateSaveStatus("idle");
    try {
      const response = await api.put("/api/v1/hr/overtimes/rate-settings", {
        default_overtime_hourly_rate: defaultOvertimeRate.trim() ? Number(defaultOvertimeRate) : null,
      });
      setDefaultOvertimeRate(formatRateInput(response.data?.data?.default_overtime_hourly_rate));
      setDefaultOvertimeRateSaveStatus("saved");
      try {
        const myRate = await api.get("/api/v1/hr/overtimes/my/rate");
        setMyOvertimePricing(myRate.data?.data ?? { configured: false, overtime_hourly_rate: null });
      } catch {
        // HR settings may be available even if this account has no linked employee profile.
      }
    } catch (err: unknown) {
      setDefaultOvertimeRateSaveStatus("error");
      toast.error(getApiErrorDetail(err, "Gagal menyimpan tarif lembur umum."));
    } finally {
      setSavingDefaultOvertimeRate(false);
    }
  };

  const saveEmployeeOvertimeRate = async (employee: EmployeeItem) => {
    if (hrTier > 2 || savingEmployeeOvertimeRates[employee.id]) return;
    const inputRate = overtimeRateEdits[employee.id] ?? "";
    const numericRate = inputRate.trim() ? Number(inputRate) : null;
    if (numericRate !== null && (!Number.isFinite(numericRate) || numericRate <= 0)) {
      toast.error("Tarif lembur khusus harus lebih dari nol atau dikosongkan untuk memakai tarif umum.");
      setOvertimeRateEdits((current) => ({ ...current, [employee.id]: formatRateInput(employee.overtime_hourly_rate) }));
      return;
    }
    setSavingEmployeeOvertimeRates((current) => ({ ...current, [employee.id]: true }));
    setSavedEmployeeOvertimeRates((current) => ({ ...current, [employee.id]: false }));
    try {
      const response = await api.put(`/api/v1/hr/employees/${employee.id}`, { overtime_hourly_rate: numericRate });
      const savedRate = response.data?.data?.overtime_hourly_rate ?? null;
      setEmployees((current) => current.map((row) => row.id === employee.id ? { ...row, overtime_hourly_rate: savedRate } : row));
      setOvertimeRateEdits((current) => ({ ...current, [employee.id]: formatRateInput(savedRate) }));
      setSavedEmployeeOvertimeRates((current) => ({ ...current, [employee.id]: true }));
      try {
        const myRate = await api.get("/api/v1/hr/overtimes/my/rate");
        setMyOvertimePricing(myRate.data?.data ?? { configured: false, overtime_hourly_rate: null });
      } catch {
        // The edited employee may not be linked to the current HR account.
      }
    } catch (err: unknown) {
      setOvertimeRateEdits((current) => ({ ...current, [employee.id]: formatRateInput(employee.overtime_hourly_rate) }));
      toast.error(getApiErrorDetail(err, `Gagal menyimpan tarif lembur ${employee.employee_name}.`));
    } finally {
      setSavingEmployeeOvertimeRates((current) => ({ ...current, [employee.id]: false }));
    }
  };

  const overtimeDuration = useMemo(() => computeOvertimeDuration(otForm.start_time, otForm.end_time), [otForm.start_time, otForm.end_time]);
  const overtimeHourlyRate = Number(myOvertimePricing.overtime_hourly_rate ?? 0);
  const overtimeHours = overtimeDuration.hours;
  const overtimeTotalEstimate = myOvertimePricing.configured && overtimeHours > 0
    ? Math.round(overtimeHourlyRate * overtimeHours * 100) / 100
    : null;

  const handleSubmitOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (overtimeDuration.hours <= 0 || overtimeDuration.hours > 16) {
      toast.error("Durasi lembur harus lebih dari 0 menit hingga maksimal 16 jam (periksa Jam Mulai & Jam Selesai).");
      return;
    }
    setSubmittingOt(true);
    try {
      await api.post("/api/v1/hr/overtimes/my", {
        ...otForm,
        duration_hours: overtimeDuration.hours,
        evidence_url: overtimeEvidenceUrl || undefined,
      });
      toast.success("Pengajuan lembur berhasil dikirim.");
      setOtForm((p) => ({ ...p, reason: "" }));
      setOvertimeEvidenceUrl("");
      setOvertimeEvidenceName("");
      await loadData();
    } catch (err: unknown) {
      toast.error(getApiErrorDetail(err, "Gagal mengajukan lembur."));
    } finally {
      setSubmittingOt(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center text-xs text-slate-500">
        Memuat data HR &amp; Payroll...
      </div>
    );
  }

  return (
    <div className="hr-payroll-scope space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-500">
          Otoritas HR Tier {hrTier} {!companyHasFinance ? "• Mode Mandiri HR (Tanpa Modul Finance)" : financeTier <= 1 ? "• Akses Review Finance Aktif" : ""}
        </p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw size={13} />
          Muat Ulang
        </button>
      </div>

      {hrTier >= 3 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-5 text-sky-950">
          Halaman ini adalah layanan HR pribadi. Profil karyawan dan pengaturan payroll hanya tersedia bagi HR Tier 1 atau Tier 2. Minta admin perusahaan memberi akses HR yang sesuai bila Anda bertugas mengelola data tersebut.
        </div>
      )}

      {section === "overtime" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 items-stretch lg:grid-cols-12 gap-5">
            <form onSubmit={handleSubmitOvertime} className="lg:col-span-5 rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3 text-xs">
              <h2 className="text-sm font-bold text-[#163D64]">Ajukan Lembur</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal</label>
                  <input
                    type="date"
                    required
                    value={otForm.work_date}
                    onChange={(e) => setOtForm((p) => ({ ...p, work_date: e.target.value }))}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-3"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Durasi (Otomatis)</label>
                  <input
                    type="text"
                    readOnly
                    value={overtimeDuration.label}
                    aria-label="Durasi lembur otomatis"
                    className={`w-full h-9 rounded-xl border px-3 font-semibold ${overtimeDuration.hours > 0 && overtimeDuration.hours <= 16 ? "border-slate-200 bg-slate-100 text-slate-800" : "border-red-200 bg-red-50 text-red-700"}`}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jam Mulai</label>
                  <input
                    type="time"
                    required
                    value={otForm.start_time}
                    onChange={(e) => setOtForm((p) => ({ ...p, start_time: e.target.value }))}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-3"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jam Selesai</label>
                  <input
                    type="time"
                    required
                    value={otForm.end_time}
                    onChange={(e) => setOtForm((p) => ({ ...p, end_time: e.target.value }))}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50 px-3"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tarif Lembur per Jam</label>
                  <input
                    type="text"
                    readOnly
                    value={myOvertimePricing.configured ? formatIdr(overtimeHourlyRate) : "Belum diatur"}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-100 px-3 text-slate-700"
                    aria-label="Tarif lembur per jam"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Estimasi Total Lembur</label>
                  <input
                    type="text"
                    readOnly
                    value={overtimeTotalEstimate === null ? "Belum dapat dihitung" : formatIdr(overtimeTotalEstimate)}
                    className="w-full h-9 rounded-xl border border-slate-200 bg-slate-100 px-3 text-slate-700"
                    aria-label="Estimasi total upah lembur"
                  />
                </div>
              </div>
              <p className={`text-[11px] leading-4 ${myOvertimePricing.configured ? "text-slate-500" : "text-amber-700"}`}>
                {myOvertimePricing.configured
                  ? "Tarif mengikuti pengaturan HR: tarif khusus karyawan, lalu tarif umum perusahaan. Jika keduanya kosong, sistem memakai rumus dari profil upah."
                  : "Pengajuan tetap dapat dikirim. HR perlu menetapkan tarif umum atau tarif khusus sebelum nominal lembur dihitung."}
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Alasan / Pekerjaan Lembur</label>
                <textarea
                  rows={3}
                  required
                  value={otForm.reason}
                  onChange={(e) => setOtForm((p) => ({ ...p, reason: e.target.value }))}
                  placeholder="Jelaskan tugas yang dikerjakan..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Bukti lembur (opsional)</label>
                <label className="inline-flex h-10 w-full cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#163D64] hover:bg-slate-50">{uploadingOvertimeEvidence ? "Mengunggah foto…" : "Unggah foto bukti"}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploadingOvertimeEvidence || submittingOt} onChange={async (event) => { const file=event.target.files?.[0]; event.target.value=""; if(!file)return; setUploadingOvertimeEvidence(true); try { setOvertimeEvidenceUrl(await uploadHrEvidence(file)); setOvertimeEvidenceName(file.name); toast.success("Foto bukti tersimpan."); } catch(error) { toast.error(error instanceof Error ? error.message : "Foto gagal diunggah."); } finally { setUploadingOvertimeEvidence(false); } }} /></label>
                {overtimeEvidenceName && <span className="ml-2 text-[11px] text-emerald-700">{overtimeEvidenceName}</span>}
              </div>
              <button
                type="submit"
                disabled={submittingOt || uploadingOvertimeEvidence}
                className="ml-auto flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0876CD] px-4 font-semibold text-white hover:bg-[#163D64] disabled:opacity-50 sm:w-auto"
              >
                <Send size={14} />
                {submittingOt ? "Mengirim..." : "Kirim Pengajuan Lembur"}
              </button>
            </form>

            <div className="flex min-h-[620px] flex-col rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden lg:col-span-7">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm text-[#163D64]">Riwayat Lembur Saya ({myOvertimes.length})</span>
                <span className="text-[11px] text-slate-500">Pengajuan masih bisa diedit selama status <strong>Belum Diverifikasi</strong>; setelah diverifikasi otomatis terkunci.</span>
              </div>
              <OvertimeReviewTable rows={myOvertimes} employees={[]} mode="personal" onDetail={setSelectedOvertime} onEdit={setEditingOvertime} onReload={loadData} />
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="p-4 border-b border-slate-200 font-bold text-sm text-[#163D64] flex items-center gap-2">
              <Wallet size={15} /> Slip Gaji Pribadi ({myPayslips.length})
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {myPayslips.length === 0 ? (
                <div className="p-6 text-center text-slate-500">Belum ada slip gaji berstatus POSTED/PAID.</div>
              ) : (
                myPayslips.map((slip) => (
                  <div key={slip.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">{slip.payroll_run?.run_number}</span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          <CalendarDays size={11} /> Periode: {formatPayslipPeriod(slip.payroll_run)}
                        </span>
                      </div>
                      <div className="text-slate-500">
                        Gaji Pokok: {formatIdr(slip.gross_salary)} • Lembur ({slip.overtime_hours ?? 0}j): {formatIdr(slip.overtime_pay)}
                        {slip.payroll_run?.payment_date ? ` • Dibayar: ${formatPeriodDate(slip.payroll_run.payment_date)}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 ml-auto">
                      <div className="text-right">
                        <div className="font-bold text-emerald-700">{formatIdr(slip.net_salary)}</div>
                        <div className="text-[10px] text-slate-500">{slip.payroll_run?.status}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => downloadPayslipPdf(slip)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-[#163D64] cursor-pointer transition-colors"
                        title="Unduh atau cetak slip gaji sebagai PDF"
                      >
                        <Download size={13} /> Unduh PDF
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {section === "ops" && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 text-xs">
            <h2 className="text-sm font-bold text-[#163D64]">Generate Draft Payroll (Tarik Otomatis Lembur APPROVED)</h2>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Periode Mulai</label>
                <input
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                  className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-3"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Periode Selesai</label>
                <input
                  type="date"
                  value={periodEnd}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                  className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-3"
                />
              </div>
              <button
                type="button"
                disabled={generatingPayroll}
                onClick={async () => {
                  setGeneratingPayroll(true);
                  try {
                    await api.post("/api/v1/hr/payroll/draft", { period_start: periodStart, period_end: periodEnd });
                    toast.success("Draft payroll berhasil dibuat beserta agregasi lembur APPROVED.");
                    await loadData();
                  } catch (err: unknown) {
                    toast.error(err instanceof Error ? err.message : "Gagal membuat draft payroll.");
                  } finally {
                    setGeneratingPayroll(false);
                  }
                }}
                className="h-9 rounded-xl bg-[#0876CD] hover:bg-[#163D64] px-4 font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {generatingPayroll ? "Memproses..." : "Generate Draft Payroll"}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="p-4 border-b border-slate-200 font-bold text-sm text-[#163D64]">
              Antrean &amp; Persetujuan Lembur (Tier 1 &amp; Tier 2 HR)
            </div>
              <OvertimeReviewTable rows={companyOvertimes} employees={employees} defaultRate={Number(defaultOvertimeRate) || 0} mode="ops" currentUserId={user?.id ? String(user.id) : undefined} onDetail={setSelectedOvertime} onReload={loadData} />
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="p-4 border-b border-slate-200 font-bold text-sm text-[#163D64]">
              Monitoring Payroll Runs ({payrollRuns.length})
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {payrollRuns.length === 0 ? (
                <div className="p-5 text-center text-slate-500">Belum ada payroll run.</div>
              ) : (
                payrollRuns.map((run) => {
                  const isExpanded = expandedPayrollRunId === run.id;
                  return (
                  <div key={run.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-mono font-bold text-slate-900">
                          {run.run_number} <span className="ml-2 rounded bg-blue-50 px-2 py-0.5 text-[10px] text-[#0876CD]">{run.status}</span>
                        </div>
                        <div className="text-slate-600 mt-0.5">
                          Periode {String(run.period_start).slice(0, 10)} s/d {String(run.period_end).slice(0, 10)} • Gross: {formatIdr(run.gross_total)} • Net: {formatIdr(run.net_total)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setExpandedPayrollRunId(isExpanded ? null : run.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#163D64] hover:bg-slate-50 cursor-pointer"
                        >
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          Rincian Karyawan &amp; Lembur ({run.lines?.length ?? 0})
                        </button>
                        {hrTier === 2 && run.status === "DRAFT" && (
                          <span className="text-[11px] font-medium text-amber-700">
                            {companyHasFinance
                              ? "Menunggu persetujuan & pengiriman ke Finance oleh HR Tier 1"
                              : "Menunggu verifikasi & konfirmasi gaji oleh HR Tier 1"}
                          </span>
                        )}
                      </div>
                    </div>
                    {isExpanded && <PayrollRunLinesBreakdown run={run} onInspectOvertime={setOvertimeDetailEmployee} />}
                  </div>
                  );
                })
              )}
            </div>
          </div>

          {hrTier <= 2 && (
            <div className="hr-employee-panel rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-base text-[#163D64]">
                  Profil &amp; Data Upah Karyawan ({employees.length})
                </span>
                <button type="button" onClick={() => setEmployeeCreateOpen((value) => !value)} className="hr-profile-add-button bg-[#0876CD] hover:bg-[#163D64] text-[11px] font-semibold text-white cursor-pointer">
                  {employeeCreateOpen ? "Tutup Form" : "+ Tambah Karyawan"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-[#F4FAFF] px-4 py-2 text-xs">
                <label htmlFor="default-overtime-rate-ops" className="font-semibold text-slate-700">Tarif lembur umum per jam</label>
                <input id="default-overtime-rate-ops" inputMode="numeric" value={formatAmountInput(defaultOvertimeRate)} disabled={hrTier !== 1 || savingDefaultOvertimeRate} onChange={(event) => { setDefaultOvertimeRate(parseAmountInput(event.target.value)); setDefaultOvertimeRateSaveStatus("idle"); }} onBlur={() => void saveDefaultOvertimeRate()} placeholder="Tarif umum" className="hr-profile-default-rate border border-slate-200 bg-white disabled:bg-slate-100" />
                <span className="text-slate-500">Berlaku sebagai default; tarif khusus karyawan akan menggantikannya. Kosong memakai rumus dari profil upah.</span>
                {savingDefaultOvertimeRate ? <span className="font-medium text-sky-700">Menyimpan…</span> : defaultOvertimeRateSaveStatus === "saved" ? <span className="font-medium text-emerald-700">Tersimpan</span> : null}
              </div>
              {employeeCreateOpen && (
                <form className="fixed inset-0 z-[70] m-auto grid max-h-[90dvh] w-[min(92vw,720px)] content-start gap-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_0_0_100vmax_rgba(15,23,42,0.35)] sm:grid-cols-2" onSubmit={async (event) => {
                  event.preventDefault();
                  try {
                    await api.post("/api/v1/hr/employees", {
                      employee_name: newEmployee.employee_name,
                      employee_number: newEmployee.employee_number,
                      monthly_salary: newEmployee.monthly_salary.trim() ? Number(newEmployee.monthly_salary) : null,
                      overtime_hourly_rate: newEmployee.overtime_hourly_rate.trim() ? Number(newEmployee.overtime_hourly_rate) : null,
                      cost_center_id: newEmployee.cost_center_id || null,
                      employment_status: "ACTIVE",
                    });
                    setNewEmployee({ employee_name: "", employee_number: "", monthly_salary: "", overtime_hourly_rate: "", cost_center_id: "" });
                    setEmployeeCreateOpen(false);
                    toast.success("Profil karyawan dibuat. Admin dapat menautkan akun user saat membuat akun.");
                    await loadData();
                  } catch (err: unknown) {
                    toast.error(err instanceof Error ? err.message : "Gagal membuat profil karyawan.");
                  }
                }}>
                  <div className="flex items-center justify-between sm:col-span-2"><h3 className="text-base font-bold text-[#163D64]">Tambah Karyawan</h3><button type="button" aria-label="Tutup form" onClick={() => setEmployeeCreateOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-600"><X size={16}/></button></div>
                  <label className="text-xs font-semibold text-slate-700">Nama lengkap <span className="text-red-600">*</span><input required placeholder="Nama lengkap karyawan" value={newEmployee.employee_name} onChange={(e) => setNewEmployee((value) => ({ ...value, employee_name: e.target.value }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3" /></label>
                  <label className="text-xs font-semibold text-slate-700">Kode karyawan <span className="text-red-600">*</span><input required placeholder="Nomor karyawan" value={newEmployee.employee_number} onChange={(e) => setNewEmployee((value) => ({ ...value, employee_number: e.target.value }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3" /></label>
                  <label className="text-xs font-semibold text-slate-700">Nominal gaji<input inputMode="numeric" placeholder="Nominal gaji" value={formatAmountInput(newEmployee.monthly_salary)} onChange={(e) => setNewEmployee((value) => ({ ...value, monthly_salary: parseAmountInput(e.target.value) }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-right tabular-nums" /></label>
                  <label className="text-xs font-semibold text-slate-700">Biaya lembur per jam<input inputMode="numeric" placeholder="Biaya lembur per jam" value={formatAmountInput(newEmployee.overtime_hourly_rate)} onChange={(e) => setNewEmployee((value) => ({ ...value, overtime_hourly_rate: parseAmountInput(e.target.value) }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-right tabular-nums" /></label>
                  <label className="text-xs font-semibold text-slate-700 sm:col-span-2">Posisi / Bidang<select value={newEmployee.cost_center_id} onChange={(e) => setNewEmployee((value) => ({ ...value, cost_center_id: e.target.value }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3">
                    <option value="">Pilih posisi / bidang</option>
                    {costCenters.map((center) => <option key={center.id} value={center.id}>{center.cost_center_code} — {center.cost_center_name}</option>)}
                  </select></label>
                  <button type="submit" className="h-10 rounded-lg bg-emerald-600 px-3 font-semibold text-white sm:col-span-2">Simpan Karyawan</button>
                </form>
              )}
              <div className="overflow-x-auto">
                <table className="hr-employee-table">
                  <colgroup><col/><col/><col/><col/><col/><col/><col/><col/><col/></colgroup>
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="whitespace-nowrap px-2.5 py-2">Akun</th><th className="whitespace-nowrap px-2.5 py-2">Nama</th><th className="whitespace-nowrap px-2.5 py-2">Kode</th><th className="whitespace-nowrap px-2.5 py-2">Status</th><th className="whitespace-nowrap px-2.5 py-2">Posisi / Bidang</th><th className="whitespace-nowrap px-2.5 py-2 text-right">Nominal gaji</th><th className="whitespace-nowrap px-2.5 py-2 text-right">Biaya lembur / jam</th><th className="whitespace-nowrap px-2.5 py-2">Rincian Lembur</th><th className="whitespace-nowrap px-2.5 py-2 text-right">Aksi</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.length === 0 ? <tr><td colSpan={9} className="p-6 text-center text-slate-500">Belum ada profil karyawan.</td></tr> : employees.map((emp) => (
                      <tr key={emp.id} className="align-middle hover:bg-slate-50/70">
                        <td className="px-2.5 py-2.5">{emp.user_id ? <span className="block max-w-40 truncate text-slate-600" title={emp.linked_user?.full_name || emp.linked_user?.email || "Tertaut"}>{emp.linked_user?.full_name || emp.linked_user?.email || "Tertaut"}</span> : <select aria-label={`Tautkan akun ke ${emp.employee_name}`} value={employeeUserEdits[emp.id] ?? ""} onChange={(event) => setEmployeeUserEdits((current) => ({ ...current, [emp.id]: event.target.value }))} className="hr-profile-control hr-profile-control--account"><option value="">{employeeUserOptionsError ? "Akun gagal dimuat" : employeeUserOptions.length ? "Pilih akun" : "Tidak ada akun"}</option>{employeeUserOptions.map((account) => <option key={account.id} value={account.id}>{account.full_name} — {account.email}</option>)}</select>}</td>
                        <td className="px-4 py-2.5"><input aria-label={`Nama karyawan ${emp.employee_name}`} value={employeeProfileEdits[emp.id]?.name ?? emp.employee_name} onChange={(event) => setEmployeeProfileEdits((current) => ({ ...current, [emp.id]: { name: event.target.value, number: current[emp.id]?.number ?? emp.employee_number, status: current[emp.id]?.status ?? emp.employment_status } }))} className="hr-profile-control hr-profile-control--name" /></td>
                        <td className="px-4 py-2.5"><input aria-label={`Kode karyawan ${emp.employee_name}`} value={employeeProfileEdits[emp.id]?.number ?? emp.employee_number} onChange={(event) => setEmployeeProfileEdits((current) => ({ ...current, [emp.id]: { name: current[emp.id]?.name ?? emp.employee_name, number: event.target.value, status: current[emp.id]?.status ?? emp.employment_status } }))} className="hr-profile-control hr-profile-control--code" /></td>
                        <td className="px-4 py-2.5"><select aria-label={`Status karyawan ${emp.employee_name}`} value={employeeProfileEdits[emp.id]?.status ?? emp.employment_status} onChange={(event) => setEmployeeProfileEdits((current) => ({ ...current, [emp.id]: { name: current[emp.id]?.name ?? emp.employee_name, number: current[emp.id]?.number ?? emp.employee_number, status: event.target.value } }))} className="hr-profile-control hr-profile-control--status"><option value="ACTIVE">Aktif</option><option value="INACTIVE">Nonaktif</option><option value="TERMINATED">Berakhir</option></select></td>
                        <td className="px-4 py-2.5"><select aria-label={`Posisi atau bidang ${emp.employee_name}`} value={costCenterEdits[emp.id] ?? ""} onChange={(event) => setCostCenterEdits((current) => ({ ...current, [emp.id]: event.target.value }))} className="hr-profile-control hr-profile-control--position"><option value="">Pilih bidang</option>{costCenters.map((center) => <option key={center.id} value={center.id}>{center.cost_center_code} — {center.cost_center_name}</option>)}</select></td>
                        <td className="px-4 py-2.5 text-right"><input inputMode="numeric" aria-label={`Nominal gaji ${emp.employee_name}`} placeholder="0" value={formatAmountInput(salaryEdits[emp.id] ?? emp.monthly_salary)} onChange={(event) => setSalaryEdits((current) => ({ ...current, [emp.id]: parseAmountInput(event.target.value) }))} className="hr-profile-control hr-profile-control--salary text-right tabular-nums" /></td>
                        <td className="px-4 py-2.5"><div className="flex items-center justify-end gap-2"><input inputMode="numeric" aria-label={`Biaya lembur per jam ${emp.employee_name}`} placeholder={formatAmountInput(defaultOvertimeRate) || "Tarif umum"} value={formatAmountInput(overtimeRateEdits[emp.id])} onChange={(event) => { setOvertimeRateEdits((current) => ({ ...current, [emp.id]: parseAmountInput(event.target.value) })); setSavedEmployeeOvertimeRates((current) => ({ ...current, [emp.id]: false })); }} onBlur={() => void saveEmployeeOvertimeRate(emp)} disabled={savingEmployeeOvertimeRates[emp.id]} className="hr-profile-control hr-profile-control--overtime text-right tabular-nums disabled:opacity-60" />{savingEmployeeOvertimeRates[emp.id] ? <span className="w-4 text-center text-[10px] text-sky-700">…</span> : savedEmployeeOvertimeRates[emp.id] ? <span className="w-4 text-center text-[10px] text-emerald-700">✓</span> : <span className="w-4" />}</div></td>
                        <td className="whitespace-nowrap px-2.5 py-2.5"><button type="button" aria-label={`Rincian lembur ${emp.employee_name}`} onClick={() => setOvertimeDetailEmployee({ id: emp.id, employee_name: emp.employee_name, employee_number: emp.employee_number })} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100"><Eye size={14}/>Lihat rincian</button></td><td className="whitespace-nowrap px-4 py-2.5 text-right"><div className="inline-flex items-center justify-end gap-2"><button type="button" aria-label={`Simpan profil ${emp.employee_name}`} onClick={async () => { try { await api.put(`/api/v1/hr/employees/${emp.id}`, { employee_name: employeeProfileEdits[emp.id]?.name ?? emp.employee_name, employee_number: employeeProfileEdits[emp.id]?.number ?? emp.employee_number, employment_status: employeeProfileEdits[emp.id]?.status ?? emp.employment_status, ...(employeeUserEdits[emp.id] ? { user_id: employeeUserEdits[emp.id] } : {}), cost_center_id: costCenterEdits[emp.id] || null, monthly_salary: salaryEdits[emp.id]?.trim() ? Number(salaryEdits[emp.id]) : null }); toast.success(employeeUserEdits[emp.id] ? "Akun user berhasil ditautkan." : "Profil karyawan diperbarui."); await loadData(); } catch (err: unknown) { toast.error(err instanceof Error ? err.message : "Gagal memperbarui profil."); } }} className="inline-flex h-9 min-w-[88px] items-center justify-center rounded-lg bg-[#0876CD] px-3 font-semibold text-white">Simpan</button>{emp.employment_status === "ACTIVE" && <button type="button" aria-label={`Nonaktifkan ${emp.employee_name}`} title="Nonaktifkan: karyawan disembunyikan dari payroll baru, data & riwayat tetap tersimpan, bisa diaktifkan lagi" onClick={async () => { if (!await showConfirm(`NONAKTIFKAN ${emp.employee_name}?\n\nData & riwayat payroll tetap tersimpan dan status bisa diaktifkan kembali.`)) return; try { await api.delete(`/api/v1/hr/employees/${emp.id}`); toast.success("Karyawan dinonaktifkan."); await loadData(); } catch (err: unknown) { toast.error(err instanceof Error ? err.message : "Gagal menonaktifkan karyawan."); } }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100"><UserX size={14}/>Nonaktifkan</button>}<button type="button" aria-label={`Hapus permanen ${emp.employee_name}`} title="Hapus permanen: data karyawan dihapus dan tidak bisa dikembalikan" onClick={async () => { if (!await showConfirm(`HAPUS PERMANEN ${emp.employee_name}?\n\nData dihapus dan TIDAK DAPAT dikembalikan.\nJika karyawan sudah punya riwayat (payroll/absensi), penghapusan ditolak dan sebaiknya gunakan Nonaktifkan.`)) return; try { await api.delete(`/api/v1/hr/employees/${emp.id}?permanent=true`); toast.success("Karyawan dihapus permanen."); await loadData(); } catch (err: unknown) { toast.error(err instanceof Error ? err.message : "Gagal menghapus karyawan."); } }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100"><Trash2 size={14}/>Hapus</button></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {section === "lead" && (
        <div className="grid items-start gap-4 lg:grid-cols-12">
          {hrTier <= 2 && (
            <div className="min-w-0 rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden lg:col-span-8">
              <div className="p-4 border-b border-slate-200 font-bold text-sm text-[#163D64]">
                Final Approval Lembur (Kepala HR Tier 1)
              </div>
              <OvertimeReviewTable rows={companyOvertimes} employees={employees} defaultRate={Number(defaultOvertimeRate) || 0} mode="lead" currentUserId={user?.id ? String(user.id) : undefined} onDetail={setSelectedOvertime} onReload={loadData} />
            </div>
          )}

          <div className="min-w-0 rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden lg:col-span-4">
            <div className="p-4 border-b border-slate-200 font-bold text-sm text-[#163D64]">
              {companyHasFinance
                ? "Payroll Runs — HR-ACC & Gerbang Review Finance (COA 6101 & GL)"
                : "Payroll Runs — Verifikasi & Konfirmasi Gaji (Mode Mandiri HR)"}
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {payrollRuns.length === 0 ? (
                <div className="p-5 text-center text-slate-500">
                  Belum ada payroll run. Buat draft payroll terlebih dahulu di tab Operasional HR &amp; Draft Payroll.
                </div>
              ) : (
                payrollRuns.map((run) => {
                  const isExpanded = expandedPayrollRunId === run.id;
                  return (
                  <div key={run.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono font-bold text-slate-900">
                        {run.run_number} <span className="ml-2 rounded bg-blue-50 px-2 py-0.5 text-[10px] text-[#0876CD]">{run.status}</span>
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        Periode {String(run.period_start).slice(0, 10)} s/d {String(run.period_end).slice(0, 10)} • Gross: {formatIdr(run.gross_total)} • Net: {formatIdr(run.net_total)}
                      </div>
                      {run.finance_decision_note && (
                        <div className="text-[11px] text-amber-700 mt-0.5">Catatan Finance: {run.finance_decision_note}</div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedPayrollRunId(isExpanded ? null : run.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#163D64] hover:bg-slate-50 cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        Rincian Karyawan &amp; Lembur ({run.lines?.length ?? 0})
                      </button>
                      {hrTier === 1 && run.status === "DRAFT" && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!await showConfirm(`Hapus payroll ${run.run_number} sebelum verifikasi HR?`)) return;
                              try {
                                await api.delete(`/api/v1/hr/payroll/${run.id}`);
                                toast.success(`Payroll ${run.run_number} dihapus.`);
                                await loadData();
                              } catch (err: unknown) {
                                toast.error(err instanceof Error ? err.message : "Gagal menghapus payroll.");
                              }
                            }}
                            className="rounded-lg border border-red-200 px-3 py-1.5 text-[11px] font-semibold text-red-700 cursor-pointer"
                          >
                            Hapus
                          </button>
                          {companyHasFinance ? (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await api.post(`/api/v1/hr/payroll/${run.id}/hr-approve`);
                                  toast.success("Payroll di-ACC Kepala HR (HR_APPROVED).");
                                  await loadData();
                                } catch (err: unknown) {
                                  toast.error(err instanceof Error ? err.message : "Gagal HR-ACC.");
                                }
                              }}
                              className="rounded-lg bg-[#0876CD] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                            >
                              HR-ACC
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await api.post(`/api/v1/hr/payroll/${run.id}/hr-confirm`);
                                  toast.success("Payroll diverifikasi & dikonfirmasi oleh HR Tier 1 (PAID). Slip gaji siap diakses karyawan.");
                                  await loadData();
                                } catch (err: unknown) {
                                  toast.error(err instanceof Error ? err.message : "Gagal memverifikasi & mengonfirmasi payroll.");
                                }
                              }}
                              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                            >
                              Verifikasi &amp; Konfirmasi Gaji
                            </button>
                          )}
                        </>
                      )}
                      {!companyHasFinance && hrTier === 1 && (run.status === "HR_APPROVED" || run.status === "APPROVED") && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await api.post(`/api/v1/hr/payroll/${run.id}/hr-confirm`);
                              toast.success("Payroll diverifikasi & dikonfirmasi oleh HR Tier 1 (PAID). Slip gaji siap diakses karyawan.");
                              await loadData();
                            } catch (err: unknown) {
                              toast.error(err instanceof Error ? err.message : "Gagal memverifikasi & mengonfirmasi payroll.");
                            }
                          }}
                          className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Verifikasi &amp; Konfirmasi Gaji
                        </button>
                      )}
                      {companyHasFinance && financeTier <= 1 && run.status === "HR_APPROVED" && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.post(`/api/v1/hr/payroll/${run.id}/finance-review`, { decision: "APPROVE" });
                                toast.success("Finance menyetujui payroll (APPROVED). Siap Post ke GL.");
                                await loadData();
                              } catch (err: unknown) {
                                toast.error(err instanceof Error ? err.message : "Gagal ACC Finance.");
                              }
                            }}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            ACC Finance
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.post(`/api/v1/hr/payroll/${run.id}/finance-review`, {
                                  decision: "REJECT",
                                  note: "Dikembalikan Finance untuk peninjauan anggaran/lembur.",
                                });
                                toast.success("Payroll dikembalikan ke DRAFT.");
                                await loadData();
                              } catch (err: unknown) {
                                toast.error(err instanceof Error ? err.message : "Gagal menolak payroll.");
                              }
                            }}
                            className="rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            Tolak ke DRAFT
                          </button>
                        </>
                      )}
                      {companyHasFinance && financeTier <= 1 && run.status === "APPROVED" && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await api.post(`/api/v1/hr/payroll/${run.id}/post-gl`);
                              toast.success("Payroll berhasil diposting ke General Ledger (POSTED).");
                              await loadData();
                            } catch (err: unknown) {
                              toast.error(err instanceof Error ? err.message : "Gagal post GL. Periksa periode dan status COA 6101.");
                            }
                          }}
                          className="rounded-lg bg-[#163D64] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Post ke GL Akuntansi
                        </button>
                      )}
                    </div>
                  </div>
                  {isExpanded && <PayrollRunLinesBreakdown run={run} onInspectOvertime={setOvertimeDetailEmployee} />}
                  </div>
                  );
                })
              )}
            </div>
          </div>

          {hrTier === 1 && (
            <div className="hr-employee-panel rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden lg:col-span-12">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-base text-[#163D64]">
                  Profil &amp; Data Upah Karyawan ({employees.length})
                </span>
                <button type="button" onClick={() => setEmployeeCreateOpen((value) => !value)} className="hr-profile-add-button bg-[#0876CD] hover:bg-[#163D64] text-[11px] font-semibold text-white cursor-pointer">
                  {employeeCreateOpen ? "Tutup Form" : "+ Tambah Karyawan"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-[#F4FAFF] px-4 py-2 text-xs">
                <label htmlFor="default-overtime-rate-lead" className="font-semibold text-slate-700">Tarif lembur umum per jam</label>
                <input id="default-overtime-rate-lead" inputMode="numeric" value={formatAmountInput(defaultOvertimeRate)} disabled={savingDefaultOvertimeRate} onChange={(event) => { setDefaultOvertimeRate(parseAmountInput(event.target.value)); setDefaultOvertimeRateSaveStatus("idle"); }} onBlur={() => void saveDefaultOvertimeRate()} placeholder="Tarif umum" className="hr-profile-default-rate border border-slate-200 bg-white disabled:bg-slate-100" />
                <span className="text-slate-500">Tarif khusus karyawan akan menggantikan default. Kosong memakai rumus profil upah.</span>
                {savingDefaultOvertimeRate ? <span className="font-medium text-sky-700">Menyimpan…</span> : defaultOvertimeRateSaveStatus === "saved" ? <span className="font-medium text-emerald-700">Tersimpan</span> : null}
              </div>
              {employeeCreateOpen && (
                <form className="fixed inset-0 z-[70] m-auto grid max-h-[90dvh] w-[min(92vw,720px)] content-start gap-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_0_0_100vmax_rgba(15,23,42,0.35)] sm:grid-cols-2" onSubmit={async (event) => {
                  event.preventDefault();
                  try {
                    await api.post("/api/v1/hr/employees", {
                      employee_name: newEmployee.employee_name,
                      employee_number: newEmployee.employee_number,
                      monthly_salary: newEmployee.monthly_salary.trim() ? Number(newEmployee.monthly_salary) : null,
                      overtime_hourly_rate: newEmployee.overtime_hourly_rate.trim() ? Number(newEmployee.overtime_hourly_rate) : null,
                      cost_center_id: newEmployee.cost_center_id || null,
                      employment_status: "ACTIVE",
                    });
                    setNewEmployee({ employee_name: "", employee_number: "", monthly_salary: "", overtime_hourly_rate: "", cost_center_id: "" });
                    setEmployeeCreateOpen(false);
                    toast.success("Profil karyawan dibuat. Admin dapat menautkan akun user saat membuat akun.");
                    await loadData();
                  } catch (err: unknown) {
                    toast.error(err instanceof Error ? err.message : "Gagal membuat profil karyawan.");
                  }
                }}>
                  <div className="flex items-center justify-between sm:col-span-2"><h3 className="text-base font-bold text-[#163D64]">Tambah Karyawan</h3><button type="button" aria-label="Tutup form" onClick={() => setEmployeeCreateOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-600"><X size={16}/></button></div>
                  <label className="text-xs font-semibold text-slate-700">Nama lengkap <span className="text-red-600">*</span><input required placeholder="Nama lengkap karyawan" value={newEmployee.employee_name} onChange={(e) => setNewEmployee((value) => ({ ...value, employee_name: e.target.value }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3" /></label>
                  <label className="text-xs font-semibold text-slate-700">Kode karyawan <span className="text-red-600">*</span><input required placeholder="Nomor karyawan" value={newEmployee.employee_number} onChange={(e) => setNewEmployee((value) => ({ ...value, employee_number: e.target.value }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3" /></label>
                  <label className="text-xs font-semibold text-slate-700">Nominal gaji<input inputMode="numeric" placeholder="Nominal gaji" value={formatAmountInput(newEmployee.monthly_salary)} onChange={(e) => setNewEmployee((value) => ({ ...value, monthly_salary: parseAmountInput(e.target.value) }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-right tabular-nums" /></label>
                  <label className="text-xs font-semibold text-slate-700">Biaya lembur per jam<input inputMode="numeric" placeholder="Biaya lembur per jam" value={formatAmountInput(newEmployee.overtime_hourly_rate)} onChange={(e) => setNewEmployee((value) => ({ ...value, overtime_hourly_rate: parseAmountInput(e.target.value) }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-right tabular-nums" /></label>
                  <label className="text-xs font-semibold text-slate-700 sm:col-span-2">Posisi / Bidang<select value={newEmployee.cost_center_id} onChange={(e) => setNewEmployee((value) => ({ ...value, cost_center_id: e.target.value }))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3">
                    <option value="">Pilih posisi / bidang</option>
                    {costCenters.map((center) => <option key={center.id} value={center.id}>{center.cost_center_code} — {center.cost_center_name}</option>)}
                  </select></label>
                  <button type="submit" className="h-10 rounded-lg bg-emerald-600 px-3 font-semibold text-white sm:col-span-2">Simpan Karyawan</button>
                </form>
              )}
              <div className="overflow-x-auto">
                <table className="hr-employee-table">
                  <colgroup><col/><col/><col/><col/><col/><col/><col/><col/><col/></colgroup>
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr><th className="whitespace-nowrap px-4 py-3">Akun</th><th className="whitespace-nowrap px-4 py-3">Nama</th><th className="whitespace-nowrap px-4 py-3">Kode</th><th className="whitespace-nowrap px-4 py-3">Status</th><th className="whitespace-nowrap px-4 py-3">Posisi / Bidang</th><th className="whitespace-nowrap px-4 py-3 text-right">Nominal gaji</th><th className="whitespace-nowrap px-4 py-3 text-right">Biaya lembur / jam</th><th className="whitespace-nowrap px-4 py-3 text-right">Aksi</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.length === 0 ? <tr><td colSpan={9} className="p-6 text-center text-slate-500">Belum ada profil karyawan.</td></tr> : employees.map((emp) => (
                      <tr key={emp.id} className="align-middle hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          {emp.user_id ? <span className="block max-w-40 truncate text-slate-600" title={emp.linked_user?.full_name || emp.linked_user?.email || "Tertaut"}>{emp.linked_user?.full_name || emp.linked_user?.email || "Tertaut"}</span> : <select aria-label={`Tautkan akun ke ${emp.employee_name}`} value={employeeUserEdits[emp.id] ?? ""} onChange={(event) => setEmployeeUserEdits((current) => ({ ...current, [emp.id]: event.target.value }))} className="hr-profile-control hr-profile-control--account"><option value="">{employeeUserOptionsError ? "Akun gagal dimuat" : employeeUserOptions.length ? "Pilih akun" : "Tidak ada akun"}</option>{employeeUserOptions.map((account) => <option key={account.id} value={account.id}>{account.full_name} — {account.email}</option>)}</select>}
                        </td>
                        <td className="px-3 py-2.5"><input aria-label={`Nama karyawan ${emp.employee_name}`} value={employeeProfileEdits[emp.id]?.name ?? emp.employee_name} onChange={(event) => setEmployeeProfileEdits((current) => ({ ...current, [emp.id]: { name: event.target.value, number: current[emp.id]?.number ?? emp.employee_number, status: current[emp.id]?.status ?? emp.employment_status } }))} className="hr-profile-control hr-profile-control--name" /></td>
                        <td className="px-3 py-2.5"><input aria-label={`Kode karyawan ${emp.employee_name}`} value={employeeProfileEdits[emp.id]?.number ?? emp.employee_number} onChange={(event) => setEmployeeProfileEdits((current) => ({ ...current, [emp.id]: { name: current[emp.id]?.name ?? emp.employee_name, number: event.target.value, status: current[emp.id]?.status ?? emp.employment_status } }))} className="hr-profile-control hr-profile-control--code" /></td>
                        <td className="px-3 py-2.5"><select aria-label={`Status karyawan ${emp.employee_name}`} value={employeeProfileEdits[emp.id]?.status ?? emp.employment_status} onChange={(event) => setEmployeeProfileEdits((current) => ({ ...current, [emp.id]: { name: current[emp.id]?.name ?? emp.employee_name, number: current[emp.id]?.number ?? emp.employee_number, status: event.target.value } }))} className="hr-profile-control hr-profile-control--status"><option value="ACTIVE">Aktif</option><option value="INACTIVE">Nonaktif</option><option value="TERMINATED">Berakhir</option></select></td>
                        <td className="px-3 py-2.5"><select aria-label={`Posisi atau bidang ${emp.employee_name}`} value={costCenterEdits[emp.id] ?? ""} onChange={(event) => setCostCenterEdits((current) => ({ ...current, [emp.id]: event.target.value }))} className="hr-profile-control hr-profile-control--position"><option value="">Pilih bidang</option>{costCenters.map((center) => <option key={center.id} value={center.id}>{center.cost_center_code} — {center.cost_center_name}</option>)}</select></td>
                        <td className="px-4 py-2.5 text-right"><input inputMode="numeric" aria-label={`Nominal gaji ${emp.employee_name}`} placeholder="0" value={formatAmountInput(salaryEdits[emp.id] ?? emp.monthly_salary)} onChange={(event) => setSalaryEdits((current) => ({ ...current, [emp.id]: parseAmountInput(event.target.value) }))} className="hr-profile-control hr-profile-control--salary text-right tabular-nums" /></td>
                        <td className="px-4 py-2.5"><div className="flex items-center justify-end gap-2"><input inputMode="numeric" aria-label={`Biaya lembur per jam ${emp.employee_name}`} placeholder={formatAmountInput(defaultOvertimeRate) || "Tarif umum"} value={formatAmountInput(overtimeRateEdits[emp.id])} onChange={(event) => { setOvertimeRateEdits((current) => ({ ...current, [emp.id]: parseAmountInput(event.target.value) })); setSavedEmployeeOvertimeRates((current) => ({ ...current, [emp.id]: false })); }} onBlur={() => void saveEmployeeOvertimeRate(emp)} disabled={savingEmployeeOvertimeRates[emp.id]} className="hr-profile-control hr-profile-control--overtime text-right tabular-nums disabled:opacity-60" />{savingEmployeeOvertimeRates[emp.id] ? <span className="w-4 text-center text-[10px] text-sky-700">…</span> : savedEmployeeOvertimeRates[emp.id] ? <span className="w-4 text-center text-[10px] text-emerald-700">✓</span> : <span className="w-4" />}</div></td>
                        <td className="whitespace-nowrap px-2.5 py-2.5"><button type="button" aria-label={`Rincian lembur ${emp.employee_name}`} onClick={() => setOvertimeDetailEmployee({ id: emp.id, employee_name: emp.employee_name, employee_number: emp.employee_number })} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100"><Eye size={14}/>Lihat rincian</button></td><td className="whitespace-nowrap px-4 py-2.5 text-right"><div className="inline-flex items-center justify-end gap-2"><button type="button" aria-label={`Simpan profil ${emp.employee_name}`} onClick={async () => { try { await api.put(`/api/v1/hr/employees/${emp.id}`, { employee_name: employeeProfileEdits[emp.id]?.name ?? emp.employee_name, employee_number: employeeProfileEdits[emp.id]?.number ?? emp.employee_number, employment_status: employeeProfileEdits[emp.id]?.status ?? emp.employment_status, ...(employeeUserEdits[emp.id] ? { user_id: employeeUserEdits[emp.id] } : {}), cost_center_id: costCenterEdits[emp.id] || null, monthly_salary: salaryEdits[emp.id]?.trim() ? Number(salaryEdits[emp.id]) : null }); toast.success(employeeUserEdits[emp.id] ? "Akun user berhasil ditautkan." : "Profil karyawan diperbarui."); await loadData(); } catch (err: unknown) { toast.error(err instanceof Error ? err.message : "Gagal memperbarui profil."); } }} className="inline-flex h-9 min-w-[88px] items-center justify-center rounded-lg bg-[#0876CD] px-3 font-semibold text-white">Simpan</button>{emp.employment_status === "ACTIVE" && <button type="button" aria-label={`Nonaktifkan ${emp.employee_name}`} title="Nonaktifkan: karyawan disembunyikan dari payroll baru, data & riwayat tetap tersimpan, bisa diaktifkan lagi" onClick={async () => { if (!await showConfirm(`NONAKTIFKAN ${emp.employee_name}?\n\nData & riwayat payroll tetap tersimpan dan status bisa diaktifkan kembali.`)) return; try { await api.delete(`/api/v1/hr/employees/${emp.id}`); toast.success("Karyawan dinonaktifkan."); await loadData(); } catch (err: unknown) { toast.error(err instanceof Error ? err.message : "Gagal menonaktifkan karyawan."); } }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100"><UserX size={14}/>Nonaktifkan</button>}<button type="button" aria-label={`Hapus permanen ${emp.employee_name}`} title="Hapus permanen: data karyawan dihapus dan tidak bisa dikembalikan" onClick={async () => { if (!await showConfirm(`HAPUS PERMANEN ${emp.employee_name}?\n\nData dihapus dan TIDAK DAPAT dikembalikan.\nJika karyawan sudah punya riwayat (payroll/absensi), penghapusan ditolak dan sebaiknya gunakan Nonaktifkan.`)) return; try { await api.delete(`/api/v1/hr/employees/${emp.id}?permanent=true`); toast.success("Karyawan dihapus permanen."); await loadData(); } catch (err: unknown) { toast.error(err instanceof Error ? err.message : "Gagal menghapus karyawan."); } }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100"><Trash2 size={14}/>Hapus</button></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
      {selectedOvertime && <OvertimeDetailModal overtime={selectedOvertime} onClose={() => setSelectedOvertime(null)} />}
      {editingOvertime && <EditOvertimeModal overtime={editingOvertime} onClose={() => setEditingOvertime(null)} onSaved={async () => { setEditingOvertime(null); await loadData(); }} />}
      {overtimeDetailEmployee && <EmployeeOvertimeDetailModal employee={overtimeDetailEmployee} onClose={() => setOvertimeDetailEmployee(null)} />}
      {(section === "ops" || section === "lead") && hrTier <= 2 && <LeavePolicyPanel hrTier={hrTier} />}
    </div>
  );
}

const OVERTIME_STATUS_BADGE: Record<string, { label: string; className: string; locked: boolean }> = {
  SUBMITTED: { label: "Belum diverifikasi · Bisa diedit", className: "bg-amber-50 text-amber-800 border border-amber-200", locked: false },
  VERIFIED_HR_STAFF: { label: "Terverifikasi HR · Terkunci", className: "bg-sky-50 text-sky-800 border border-sky-200", locked: true },
  APPROVED: { label: "Disetujui · Terkunci", className: "bg-emerald-50 text-emerald-800 border border-emerald-200", locked: true },
  REJECTED: { label: "Ditolak · Terkunci", className: "bg-red-50 text-red-700 border border-red-200", locked: true },
  PAID: { label: "Sudah dibayar · Terkunci", className: "bg-slate-100 text-slate-700 border border-slate-200", locked: true },
};

function OvertimeReviewTable({
  rows, employees, defaultRate = 0, mode, currentUserId, onDetail, onEdit, onReload,
}: {
  rows: OvertimeItem[];
  employees: EmployeeItem[];
  defaultRate?: number;
  mode: "ops" | "lead" | "personal";
  currentUserId?: string;
  onDetail: (row: OvertimeItem) => void;
  onEdit?: (row: OvertimeItem) => void;
  onReload: () => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [month, setMonth] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      const workDate = String(row.work_date).slice(0, 10);
      const employee = employees.find((item) => item.id === row.employee_id);
      const searchText = [row.id, overtimeEmployeeLabel({ employee_name: employee?.employee_name ?? row.employee_name, employee_number: employee?.employee_number ?? row.employee_number }), row.reason, row.project_name, row.project_code].join(" ").toLowerCase();
      if (q && !searchText.includes(q)) return false;
      if (employeeId && row.employee_id !== employeeId) return false;
      if (month && !workDate.startsWith(month)) return false;
      if (fromDate && workDate < fromDate) return false;
      if (toDate && workDate > toDate) return false;
      if (status !== "ALL" && row.status !== status) return false;
      return true;
    }).sort((left, right) => String(right.work_date).localeCompare(String(left.work_date)));
  }, [rows, employees, mode, query, employeeId, month, fromDate, toDate, status]);

  const maxPage = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, maxPage);
  const pageRows = visibleRows.slice((safePage - 1) * pageSize, safePage * pageSize);
  const changeFilter = (setter: (value: string) => void) => (value: string) => { setter(value); setPage(1); };

  const runAction = async (row: OvertimeItem, action: "verify" | "approve" | "reject") => {
    setBusyId(row.id);
    try {
      if (action === "reject") await api.post(`/api/v1/hr/overtimes/${row.id}/reject`, { reason: "Ditolak oleh HR" });
      else await api.post(`/api/v1/hr/overtimes/${row.id}/${action}`);
      toast.success(action === "verify" ? "Lembur diverifikasi." : action === "approve" ? "Lembur disetujui." : "Lembur ditolak.");
      await onReload();
    } catch (error: unknown) {
      const responseData = (error as { response?: { data?: unknown } })?.response?.data;
      const serverMessage = typeof responseData === "string" ? responseData : JSON.stringify(responseData ?? "");
      if (/status lembur tidak valid|sudah diproses|status.{0,20}(APPROVED|REJECTED|VERIFIED)/i.test(serverMessage)) {
        await onReload();
        toast.error("Status lembur sudah berubah. Daftar telah dimuat ulang; periksa status terbaru.");
      } else {
        toast.error(getApiErrorDetail(error, "Aksi belum berhasil. Periksa status dan kelengkapan tarif karyawan, lalu muat ulang."));
      }
    } finally { setBusyId(null); }
  };

  const availableStatuses = Array.from(new Set(rows.map((row) => row.status))).sort();
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      <div className="grid shrink-0 items-end gap-2 border-b border-slate-100 bg-[#F8FAFC] p-3 sm:grid-cols-2 xl:grid-cols-[repeat(14,minmax(0,1fr))]">
        <label className="relative flex flex-col gap-1 sm:col-span-2 xl:col-span-4">
          <span className="text-[10px] font-semibold text-slate-500">Cari</span>
          <Search size={14} className="absolute left-3 top-[29px] text-slate-400" />
          <input value={query} onChange={(event) => changeFilter(setQuery)(event.target.value)} placeholder="Karyawan, alasan, proyek…" className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3" />
        </label>
        {mode !== "personal" && <label className="flex min-w-0 flex-col gap-1 xl:col-span-2"><span className="text-[10px] font-semibold text-slate-500">Karyawan</span><select value={employeeId} onChange={(event) => changeFilter(setEmployeeId)(event.target.value)} className="h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5"><option value="">Semua karyawan</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employee_name} ({employee.employee_number})</option>)}</select></label>}
        <label className="relative flex min-w-0 flex-col gap-1 xl:col-span-2"><span className="text-[10px] font-semibold text-slate-500">Bulan kerja</span><CalendarDays size={14} className="absolute left-3 top-[29px] text-slate-400" /><input aria-label="Bulan kerja — menyaring pengajuan dalam bulan yang dipilih" title="Pilih bulan untuk menyaring pengajuan lembur pada bulan tersebut" type="month" value={month} onChange={(event) => changeFilter(setMonth)(event.target.value)} className="h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white pl-9 pr-2" /></label>
        <label className="flex min-w-0 flex-col gap-1 xl:col-span-2"><span className="text-[10px] font-semibold text-slate-500">Dari tanggal</span><input aria-label="Dari tanggal — batas awal rentang" title="Batas awal rentang tanggal lembur" type="date" value={fromDate} onChange={(event) => changeFilter(setFromDate)(event.target.value)} className="h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2" /></label>
        <label className="flex min-w-0 flex-col gap-1 xl:col-span-2"><span className="text-[10px] font-semibold text-slate-500">Sampai tanggal</span><input aria-label="Sampai tanggal — batas akhir rentang" title="Batas akhir rentang tanggal lembur" type="date" value={toDate} onChange={(event) => changeFilter(setToDate)(event.target.value)} className="h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2" /></label>
        <label className="flex min-w-0 flex-col gap-1 xl:col-span-2"><span className="text-[10px] font-semibold text-slate-500">Status</span><select aria-label="Status pengajuan" value={status} onChange={(event) => changeFilter(setStatus)(event.target.value)} className="h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5"><option value="ALL">Semua status</option>{availableStatuses.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left">
          <thead className="bg-[#F8FAFC] text-[10px] uppercase tracking-wide text-slate-500"><tr>
            {mode !== "personal" && <th className="px-4 py-3 font-bold">Karyawan</th>}
            <th className="px-4 py-3 font-bold">Tanggal &amp; Waktu</th><th className="px-4 py-3 font-bold">Durasi</th><th className="px-4 py-3 font-bold">Tarif / Estimasi</th><th className="px-4 py-3 font-bold">Alasan &amp; Proyek</th><th className="px-4 py-3 font-bold">Status</th><th className="px-4 py-3 text-right font-bold">Aksi</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {pageRows.map((row) => {
              const employee = employees.find((item) => item.id === row.employee_id);
              const price = resolveOvertimePrice(row, employee, defaultRate);
              const canDecide = ["SUBMITTED", "VERIFIED_HR_STAFF"].includes(row.status);
              const duplicateTime = row.status !== "REJECTED" && rows.some((other) => other.id !== row.id && other.status !== "REJECTED" && other.employee_id === row.employee_id && String(other.work_date).slice(0, 10) === String(row.work_date).slice(0, 10) && other.start_time < row.end_time && other.end_time > row.start_time);
              return <tr key={row.id} className="align-top hover:bg-slate-50/70">
                {mode !== "personal" && <td className="px-4 py-3"><div className="font-semibold text-slate-900">{overtimeEmployeeLabel({ employee_name: employee?.employee_name ?? row.employee_name, employee_number: employee?.employee_number ?? row.employee_number })}</div><div className="mt-1 font-mono text-[10px] text-slate-400">{row.id.slice(0, 8)}</div></td>}
                <td className="whitespace-nowrap px-4 py-3"><div className="font-semibold text-slate-800">{String(row.work_date).slice(0, 10)}</div><div className="mt-1 text-slate-500">{row.start_time || "—"}–{row.end_time || "—"}</div>{duplicateTime&&<span className="mt-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-bold text-amber-800">Jam tumpang tindih</span>}</td>
                <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-700">{formatDurationWithMinutes(row.duration_hours, row.start_time, row.end_time)}</td>
                <td className="whitespace-nowrap px-4 py-3"><div className="text-slate-500">{price ? `${formatIdr(price.rate)}/jam` : "Tarif belum tersedia"}</div><div className="mt-1 font-bold text-[#0876CD]">{price ? formatIdr(price.amount) : "Belum dihitung"}</div></td>
                <td className="max-w-[300px] px-4 py-3"><div className="line-clamp-2 font-medium text-slate-800">{row.reason || "—"}</div><div className="mt-1 line-clamp-1 text-[10px] text-slate-500">{row.project_id ? `${row.project_code || ""} ${row.project_name || ""}`.trim() : "Proyek tidak tertaut"}</div>{row.status === "REJECTED" && row.rejection_reason && <div className="mt-1 text-[10px] text-red-700">Alasan tolak: {row.rejection_reason}</div>}</td>
                <td className="px-4 py-3">
                  {(() => {
                    const badge = OVERTIME_STATUS_BADGE[row.status] ?? { label: row.status, className: "bg-slate-100 text-slate-700", locked: row.status !== "SUBMITTED" };
                    return (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold ${badge.className}`}>
                        {badge.locked && <Lock size={10} />}
                        {badge.label}
                      </span>
                    );
                  })()}
                </td>
                <td className="px-4 py-3"><div className="flex min-w-max justify-end gap-1.5">
                  <button type="button" onClick={() => onDetail(row)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-semibold text-[#163D64]"><Eye size={13}/>Detail</button>
                  {mode === "personal" && (
                    row.status === "SUBMITTED" && onEdit ? (
                      <button type="button" onClick={() => onEdit(row)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 font-semibold text-[#0876CD] hover:bg-sky-100"><Pencil size={13}/>Edit</button>
                    ) : (
                      <span title="Pengajuan lembur sudah diverifikasi/diproses dan tidak dapat diubah" className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-500"><Lock size={12}/>Terkunci</span>
                    )
                  )}
                  {mode === "ops" && row.status === "SUBMITTED" && (!currentUserId || row.user_id !== currentUserId) && <button type="button" disabled={!price || busyId === row.id} onClick={() => void runAction(row, "verify")} className="h-8 rounded-lg bg-[#0876CD] px-2.5 font-semibold text-white disabled:opacity-50">Verifikasi</button>}
                  {mode !== "personal" && canDecide && (!currentUserId || row.user_id !== currentUserId) && <>
                    <button type="button" disabled={!price || busyId === row.id} onClick={() => void runAction(row, "approve")} className="h-8 rounded-lg bg-emerald-600 px-2.5 font-semibold text-white disabled:opacity-50">{busyId === row.id ? "Menyimpan…" : "ACC"}</button>
                    <button type="button" disabled={busyId === row.id} onClick={() => void runAction(row, "reject")} className="h-8 rounded-lg bg-red-600 px-2.5 font-semibold text-white disabled:opacity-50">Tolak</button>
                  </>}
                  {mode !== "personal" && canDecide && Boolean(currentUserId && row.user_id === currentUserId) && (
                    <span className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-800"><Lock size={11}/>ACC oleh Direktur</span>
                  )}
                </div></td>
              </tr>;
            })}
            {pageRows.length === 0 && <tr><td colSpan={mode === "personal" ? 6 : 7} className="px-4 py-12 text-center text-slate-500">Tidak ada pengajuan lembur yang cocok dengan filter.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="mt-auto flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-600">
        <div className="flex items-center gap-2"><span>Menampilkan {visibleRows.length ? (safePage - 1) * pageSize + 1 : 0}–{Math.min(safePage * pageSize, visibleRows.length)} dari {visibleRows.length}</span><label className="ml-2 flex items-center gap-1.5">Baris<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="h-8 rounded-lg border border-slate-200 bg-white px-2"><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label></div>
        <div className="flex items-center gap-1"><button type="button" aria-label="Halaman sebelumnya" disabled={safePage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={15}/></button><span className="min-w-16 text-center">Halaman {safePage} / {maxPage}</span><button type="button" aria-label="Halaman berikutnya" disabled={safePage >= maxPage} onClick={() => setPage((value) => Math.min(maxPage, value + 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={15}/></button></div>
      </div>
    </div>
  );
}

function OvertimeDetailModal({ overtime, onClose }: { overtime: OvertimeItem; onClose: () => void }) {
  const [imageUrl, setImageUrl] = useState("");
  const [imageError, setImageError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    if (overtime.evidence_url?.startsWith("hr-attachment:")) {
      void loadHrEvidence(overtime.evidence_url, true).then((url) => {
        objectUrl = url;
        if (active) setImageUrl(url); else URL.revokeObjectURL(url);
      }).catch(() => { if (active) setImageError("Foto bukti tidak dapat dimuat."); });
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [overtime.evidence_url]);

  const price = resolveOvertimePrice(overtime);
  const evidence = overtime.evidence_url ?? "";
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="overtime-detail-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
      <header className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
        <div><h2 id="overtime-detail-title" className="text-base font-bold text-[#163D64]">Detail Pengajuan Lembur</h2><p className="text-xs text-slate-500">Periksa waktu, tarif, alasan, dan bukti sebelum memberi keputusan.</p></div>
        <button type="button" onClick={onClose} aria-label="Tutup detail" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={18}/></button>
      </header>
      <div className="grid gap-3 p-5 sm:grid-cols-2">
        <DetailValue label="Karyawan" value={overtimeEmployeeLabel(overtime)}/>
        <DetailValue label="Tanggal kerja" value={String(overtime.work_date).slice(0,10)}/>
        <DetailValue label="Jam lembur" value={`${overtime.start_time || "—"} – ${overtime.end_time || "—"}`}/>
        <DetailValue label="Durasi" value={`${overtime.duration_hours} jam`}/>
        <DetailValue label="Tarif tambahan per jam" value={price ? formatIdr(price.rate) : "Belum dapat dihitung"}/>
        <DetailValue label="Perkiraan uang lembur" value={price ? formatIdr(price.amount) : "Belum dapat dihitung"}/>
        <DetailValue label="Status" value={overtime.status}/>
        <DetailValue label="Proyek" value={overtime.project_id ? `${overtime.project_code || ""} ${overtime.project_name || ""}`.trim() : "Proyek tidak tertaut"}/>
        <div className="rounded-xl border border-slate-200 p-3 sm:col-span-2"><div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Alasan lembur</div><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{overtime.reason || "—"}</p></div>
        <div className="rounded-xl border border-slate-200 p-3 sm:col-span-2"><div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Bukti lembur</div>
          {!evidence ? <p className="mt-2 text-xs text-amber-700">Belum ada bukti terlampir pada pengajuan ini.</p> : evidence.startsWith("hr-attachment:") ? imageUrl ? <img src={imageUrl} alt="Foto bukti penyelesaian lembur" className="mt-3 max-h-[55vh] w-full rounded-lg border border-slate-200 object-contain"/> : <p className="mt-2 text-xs text-slate-500">{imageError || "Memuat foto bukti…"}</p> : <a href={evidence} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-sm font-semibold text-blue-700 underline">Buka tautan bukti lembur</a>}
        </div>
      </div>
      <footer className="border-t border-slate-200 px-5 py-3 text-right"><button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Tutup</button></footer>
    </section>
  </div>;
}

function DetailValue({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-200 p-3"><div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</div><div className="mt-1 text-sm font-semibold text-slate-900">{value}</div></div>;
}

function PayrollRunLinesBreakdown({
  run,
  onInspectOvertime,
}: {
  run: PayrollRun;
  onInspectOvertime: (employee: { id: string; employee_name: string; employee_number: string }) => void;
}) {
  const lines = run.lines ?? [];
  if (lines.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
        Belum ada baris rincian karyawan pada payroll run ini.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/60">
      <table className="w-full min-w-[780px] border-collapse text-left text-xs">
        <thead className="bg-slate-100 text-[10px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2">Karyawan</th>
            <th className="px-3 py-2 text-right">Gaji Pokok + Tunjangan</th>
            <th className="px-3 py-2 text-right">Jam Lembur</th>
            <th className="px-3 py-2 text-right">Upah Lembur</th>
            <th className="px-3 py-2 text-right">Potongan</th>
            <th className="px-3 py-2 text-right">Gaji Bersih</th>
            <th className="px-3 py-2 text-right">Rincian Lembur</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white">
          {lines.map((line) => {
            const baseAndAllowance = Number(line.gross_salary ?? 0) + Number(line.allowances ?? 0);
            const deductions = Number(line.employee_tax ?? 0) + Number(line.employee_bpjs ?? 0);
            const otHours = Number(line.overtime_hours ?? 0);
            const otPay = Number(line.overtime_pay ?? 0);
            return (
              <tr key={line.id} className="hover:bg-slate-50/70">
                <td className="px-3 py-2">
                  <div className="font-semibold text-slate-900">{line.employee_name || line.employee_number || "Karyawan"}</div>
                  {line.employee_number && <div className="font-mono text-[10px] text-slate-400">{line.employee_number}</div>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{formatIdr(baseAndAllowance)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{otHours > 0 ? `${otHours} jam` : "0 jam"}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums text-[#0876CD]">{formatIdr(otPay)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-600">{formatIdr(deductions)}</td>
                <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-900">{formatIdr(line.net_salary)}</td>
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() =>
                      onInspectOvertime({
                        id: line.employee_id,
                        employee_name: line.employee_name || line.employee_number || "Karyawan",
                        employee_number: line.employee_number || "",
                      })
                    }
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer"
                  >
                    <Eye size={12} /> Detail Lembur
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EditOvertimeModal({
  overtime,
  onClose,
  onSaved,
}: {
  overtime: OvertimeItem;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [workDate, setWorkDate] = useState(String(overtime.work_date).slice(0, 10));
  const [startTime, setStartTime] = useState(overtime.start_time || "17:00");
  const [endTime, setEndTime] = useState(overtime.end_time || "20:00");
  const [reason, setReason] = useState(overtime.reason || "");
  const [evidenceUrl, setEvidenceUrl] = useState(overtime.evidence_url || "");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const duration = useMemo(() => computeOvertimeDuration(startTime, endTime), [startTime, endTime]);
  const durationHours = duration.hours;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (durationHours <= 0 || durationHours > 16) {
      toast.error("Durasi lembur harus lebih dari 0 menit hingga maksimal 16 jam.");
      return;
    }
    if (!reason.trim()) {
      toast.error("Alasan lembur wajib diisi.");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/api/v1/hr/overtimes/my/${overtime.id}`, {
        work_date: workDate,
        start_time: startTime,
        end_time: endTime,
        duration_hours: durationHours,
        reason: reason.trim(),
        evidence_url: evidenceUrl.trim() || null,
      });
      toast.success("Pengajuan lembur berhasil diperbarui.");
      await onSaved();
    } catch (err: unknown) {
      toast.error(getApiErrorDetail(err, "Gagal memperbarui pengajuan lembur."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/55 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form onSubmit={(event) => void handleSubmit(event)} role="dialog" aria-modal="true" aria-labelledby="edit-overtime-title" className="w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="edit-overtime-title" className="text-base font-bold text-[#163D64]">Edit Pengajuan Lembur</h2>
            <p className="text-xs text-slate-500">Hanya dapat diubah selama status masih <strong>Belum Diverifikasi</strong>.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup edit lembur" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </header>
        <div className="space-y-3 p-5 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-slate-700">Tanggal</span>
              <input type="date" required value={workDate} onChange={(e) => setWorkDate(e.target.value)} className="h-9 rounded-lg border border-slate-200 px-2" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-slate-700">Mulai</span>
              <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} className="h-9 rounded-lg border border-slate-200 px-2" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-slate-700">Selesai</span>
              <input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} className="h-9 rounded-lg border border-slate-200 px-2" />
            </label>
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
            Durasi terhitung: <strong>{duration.label}</strong>
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-700">Alasan / Pekerjaan Lembur</span>
            <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-lg border border-slate-200 p-2" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-700">Foto Bukti Baru (opsional)</span>
            <input
              type="file"
              accept="image/*"
              disabled={uploading}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setUploading(true);
                try {
                  const uploaded = await uploadHrEvidence(file);
                  setEvidenceUrl(uploaded);
                  toast.success("Foto bukti baru berhasil diunggah.");
                } catch (err: unknown) {
                  toast.error(err instanceof Error ? err.message : "Gagal mengunggah foto bukti.");
                } finally {
                  setUploading(false);
                }
              }}
              className="rounded-lg border border-slate-200 p-1.5"
            />
            {evidenceUrl && <span className="text-[11px] text-emerald-700">Bukti terlampir siap disimpan.</span>}
          </label>
        </div>
        <footer className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-semibold text-slate-700">Batal</button>
          <button type="submit" disabled={saving || uploading} className="h-9 rounded-lg bg-[#0876CD] px-4 text-xs font-semibold text-white disabled:opacity-50">
            {saving ? "Menyimpan…" : "Simpan Perubahan"}
          </button>
        </footer>
      </form>
    </div>
  );
}
