"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { formatDate, localDateKey } from "@/lib/utils";
import { getCRMPeriodCalendar, type CRMPeriodCalendar } from "@/lib/api/crm.api";
import { getUserFacingApiError } from "@/lib/api/error-message";

export function useCRMPeriodFilter() {
  const [today] = useState(() => localDateKey());
  const [requestedMonth, setRequestedMonth] = useState<string>();
  const [calendarData, setCalendarData] = useState<CRMPeriodCalendar | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [week, setWeek] = useState("ALL");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void getCRMPeriodCalendar(today, requestedMonth).then(result => {
      if (!cancelled) setCalendarData(result);
    }).catch(failure => {
      if (!cancelled) {
        setCalendarData(null);
        setError(getUserFacingApiError(failure, "Gagal memuat periode CRM. Silakan coba kembali."));
      }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [today, requestedMonth, revision]);

  const calendar = {
    month: requestedMonth ?? calendarData?.month ?? "",
    periods: calendarData && calendarData.month === (requestedMonth ?? calendarData.month) ? calendarData.periods : [],
    loading,
    error,
  };
  const changeMonth = (month: string) => {
    if (month) setRequestedMonth(month);
    setWeek("ALL");
  };
  const reset = () => {
    setRequestedMonth(undefined);
    setWeek("ALL");
  };

  const matches = useCallback((value: unknown) => {
    const dateKey = value instanceof Date && !Number.isNaN(value.getTime())
      ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
      : typeof value === "string" ? value.slice(0, 10) : "";
    // Keep CRM records visible during initial calendar loading or if the CRM
    // calendar endpoint is temporarily unavailable.
    if (dateKey.length < 10) return false;
    if (!calendar.month || error) return true;
    if (dateKey.slice(0, 7) !== calendar.month) return false;
    if (week === "ALL") return true;
    const selectedPeriod = calendar.periods.find(period => period.week === Number(week));
    if (!selectedPeriod) return false;
    const start = selectedPeriod.filter_start || selectedPeriod.start;
    const end = selectedPeriod.filter_end || selectedPeriod.end;
    return dateKey >= start && dateKey <= end;
  }, [calendar.month, calendar.periods, week, error]);

  return { calendar, week, setWeek, changeMonth, matches, reset, retry: () => setRevision(value => value + 1) };
}

export type CRMPeriodFilter = ReturnType<typeof useCRMPeriodFilter>;

export function CRMPeriodToolbar({ filter, rightContent }: { filter: CRMPeriodFilter; rightContent?: ReactNode }) {
  const { calendar, week, setWeek, changeMonth, reset, retry } = filter;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-slate-50/70 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 inline-flex h-9 items-center gap-1.5 text-xs font-semibold text-text-secondary"><CalendarDays size={14} /> Periode</span>
        <input aria-label="Bulan" type="month" value={calendar.month} onChange={event => changeMonth(event.target.value)} className="input !w-auto min-w-[150px] h-9 bg-white text-xs" />
        <button type="button" onClick={reset} className="btn-ghost h-9 px-2.5 text-xs">Bulan ini</button>
        <select aria-label="Minggu" value={week} disabled={calendar.loading || Boolean(calendar.error)} onChange={event => setWeek(event.target.value)} className="input !w-auto min-w-[190px] h-9 bg-white text-xs disabled:opacity-50">
          <option value="ALL">Semua minggu</option>
          {calendar.periods.map(period => <option key={period.id} value={period.week}>Minggu {period.week} · {formatDate(period.start)}–{formatDate(period.end)}</option>)}
        </select>
        {calendar.loading && <span className="text-[10px] text-text-secondary">Memuat periode…</span>}
        {calendar.error && <span className="text-[10px] text-red-700">Periode tidak dapat dimuat. {calendar.error}</span>}
        {calendar.error && <button type="button" onClick={retry} className="btn-ghost h-8 px-2 text-[10px]">Coba lagi</button>}
      </div>
      {rightContent && <div className="flex flex-wrap items-center">{rightContent}</div>}
    </div>
  );
}
