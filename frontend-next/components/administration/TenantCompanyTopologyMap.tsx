"use client";

import { useMemo, useState } from "react";
import {
  Building,
  Building2,
  Users,
  Sliders,
  Network,
  Search,
  CheckCircle2,
  AlertTriangle,
  Plus,
  ArrowRight,
  Layers,
  ShieldCheck,
  Briefcase,
  FileText,
} from "lucide-react";
import { TenantItem } from "./TenantManagement";
import { CompanyDetail } from "./CompanyManagement";

interface TopologyUser {
  id: string;
  full_name?: string;
  email: string;
  tenant_id?: string;
  is_active?: boolean;
}

interface TenantCompanyTopologyMapProps {
  tenants: TenantItem[];
  companies: CompanyDetail[];
  users: TopologyUser[];
  loading: boolean;
  onOpenTenantTab: () => void;
  onOpenCompaniesForTenant: (tenantId: string) => void;
  onOpenModulesForCompany: (companyId: string) => void;
  onOpenUsersForCompany: (companyId: string) => void;
}

type StructureFilter = "ALL" | "HOLDING" | "SINGLE" | "EMPTY";

export function TenantCompanyTopologyMap({
  tenants,
  companies,
  users,
  loading,
  onOpenTenantTab,
  onOpenCompaniesForTenant,
  onOpenModulesForCompany,
  onOpenUsersForCompany,
}: TenantCompanyTopologyMapProps) {
  const [search, setSearch] = useState("");
  const [structureFilter, setStructureFilter] = useState<StructureFilter>("ALL");

  const { grouped, orphanCompanies, metrics } = useMemo(() => {
    const companiesByTenant = new Map<string, CompanyDetail[]>();
    const orphans: CompanyDetail[] = [];

    for (const c of companies) {
      if (c.tenant_id) {
        const list = companiesByTenant.get(c.tenant_id) ?? [];
        list.push(c);
        companiesByTenant.set(c.tenant_id, list);
      } else {
        orphans.push(c);
      }
    }

    const userCountByTenant = new Map<string, number>();
    for (const u of users) {
      if (u.tenant_id) {
        userCountByTenant.set(u.tenant_id, (userCountByTenant.get(u.tenant_id) ?? 0) + 1);
      }
    }

    const q = search.trim().toLowerCase();
    let holdingCount = 0;
    let activeCompanies = 0;
    for (const c of companies) {
      if ((c.status || "ACTIVE").toUpperCase() === "ACTIVE") activeCompanies += 1;
    }

    const allNodes = tenants.map((tenant) => {
      const tenantCompanies = companiesByTenant.get(tenant.id) ?? [];
      if (tenantCompanies.length > 1) holdingCount += 1;
      const type: Exclude<StructureFilter, "ALL"> =
        tenantCompanies.length > 1 ? "HOLDING" : tenantCompanies.length === 1 ? "SINGLE" : "EMPTY";
      return {
        tenant,
        companies: tenantCompanies,
        userCount: userCountByTenant.get(tenant.id) ?? 0,
        type,
      };
    });

    const filteredNodes = allNodes.filter((node) => {
      if (structureFilter !== "ALL" && node.type !== structureFilter) return false;
      if (!q) return true;
      const matchTenant =
        node.tenant.name.toLowerCase().includes(q) ||
        node.tenant.code.toLowerCase().includes(q);
      const matchCompany = node.companies.some((c) => {
        const name = (c.legal_name || c.name || "").toLowerCase();
        const code = (c.company_code || "").toLowerCase();
        const tax = (c.tax_number || "").toLowerCase();
        return name.includes(q) || code.includes(q) || tax.includes(q);
      });
      return matchTenant || matchCompany;
    });

    return {
      grouped: filteredNodes,
      orphanCompanies: orphans,
      metrics: {
        totalTenants: tenants.length,
        holdingTenants: holdingCount,
        totalCompanies: companies.length,
        activeCompanies,
        totalUsers: users.length,
      },
    };
  }, [tenants, companies, users, search, structureFilter]);

  return (
    <div className="space-y-6">
      {/* Visual Architecture Flow Banner */}
      <div className="rounded-2xl border border-[#DCE8F5] bg-gradient-to-r from-[#F4F9FF] via-white to-[#F8FAFC] p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#163D64] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
              <Network size={11} /> Peta Relasi Multi-Tenant &amp; Holding
            </div>
            <h2 className="mt-2 text-base font-bold text-[#0F172A]">
              Alur Struktur Platform &rarr; Tenant (Grup) &rarr; Perusahaan (PT)
            </h2>
            <p className="mt-1 text-xs text-[#475569] max-w-2xl">
              Setiap <strong>Tenant</strong> adalah batas isolasi data utama pelanggan. Satu Tenant dapat menaungi <strong>1 Perusahaan (Tunggal)</strong> maupun <strong>banyak Anak Usaha PT (Holding)</strong> dengan NPWP, pembukuan, modul, dan pengguna yang terpisah rapi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-[#163D64]">
              <ShieldCheck size={14} className="text-[#0876CD]" /> Super Admin
            </span>
            <ArrowRight size={14} className="text-[#94A3B8]" />
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[#1E3A8A]">
              <Building size={14} /> 1 Tenant (Grup)
            </span>
            <ArrowRight size={14} className="text-[#94A3B8]" />
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-[#166534]">
              <Building2 size={14} /> 1..N Perusahaan (PT)
            </span>
          </div>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#EFEFEF] bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-[#64748B]">
            <span>Total Tenant (Grup)</span>
            <Building size={16} className="text-[#163D64]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#0F172A]">{metrics.totalTenants}</p>
          <p className="mt-0.5 text-[11px] text-[#64748B]">Payung isolasi pelanggan aktif</p>
        </div>

        <div className="rounded-2xl border border-[#EFEFEF] bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-[#64748B]">
            <span>Tenant Holding (Multi-PT)</span>
            <Layers size={16} className="text-[#0876CD]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#0876CD]">{metrics.holdingTenants}</p>
          <p className="mt-0.5 text-[11px] text-[#64748B]">Tenant dengan &ge; 2 entitas PT</p>
        </div>

        <div className="rounded-2xl border border-[#EFEFEF] bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-[#64748B]">
            <span>Entitas Perusahaan (PT)</span>
            <Building2 size={16} className="text-[#16A34A]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#0F172A]">
            {metrics.activeCompanies}
            <span className="text-sm font-medium text-[#94A3B8]"> / {metrics.totalCompanies}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[#64748B]">Perusahaan aktif siap transaksi</p>
        </div>

        <div className="rounded-2xl border border-[#EFEFEF] bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-[#64748B]">
            <span>Total Pengguna Platform</span>
            <Users size={16} className="text-[#6366F1]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#0F172A]">{metrics.totalUsers}</p>
          <p className="mt-0.5 text-[11px] text-[#64748B]">1 akun non-Super Admin = 1 PT</p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#EFEFEF] bg-white p-4 shadow-2xs md:flex-row md:items-center md:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama/kode tenant, nama PT, atau NPWP..."
            className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 text-xs text-[#0F172A] outline-none focus:border-[#0876CD] focus:bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "ALL", label: "Semua Struktur" },
              { id: "HOLDING", label: "Holding (Multi-PT)" },
              { id: "SINGLE", label: "Tunggal (1 PT)" },
              { id: "EMPTY", label: "Belum Ada PT" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setStructureFilter(opt.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                structureFilter === opt.id
                  ? "bg-[#163D64] text-white"
                  : "border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Orphan Companies Warning (if any) */}
      {orphanCompanies.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle size={16} className="text-amber-600" />
            Perhatian: {orphanCompanies.length} Perusahaan Belum Terhubung ke Tenant Induk
          </div>
          <p className="mt-1 text-amber-800">
            Perusahaan berikut belum memiliki <code>tenant_id</code>. Segera periksa di tab Entitas Company agar isolasi data tetap aman:
            {" "}
            {orphanCompanies.map((c) => c.legal_name || c.name || c.company_code).join(", ")}.
          </p>
        </div>
      )}

      {/* Visual Tree Cards: Tenant -> Branch -> Companies */}
      {loading ? (
        <div className="rounded-2xl border border-[#EFEFEF] bg-white p-10 text-center text-xs text-[#64748B]">
          Memuat peta struktur Tenant &amp; Perusahaan...
        </div>
      ) : grouped.length === 0 ? (
        <div className="rounded-2xl border border-[#EFEFEF] bg-white p-10 text-center text-xs text-[#64748B]">
          Tidak ada Tenant atau Perusahaan yang cocok dengan filter saat ini.
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map(({ tenant, companies: childCompanies, userCount, type }) => {
            const isActiveTenant = (tenant.status || "ACTIVE").toUpperCase() === "ACTIVE";
            return (
              <section
                key={tenant.id}
                className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs"
              >
                {/* Tenant Parent Header */}
                <div className="flex flex-col gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#163D64] text-white shadow-2xs">
                      <Building size={18} />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-[#0F172A]">{tenant.name}</h3>
                        <span className="rounded-md bg-[#E2E8F0] px-2 py-0.5 font-mono text-[10px] font-bold text-[#334155]">
                          {tenant.code}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            type === "HOLDING"
                              ? "bg-indigo-100 text-indigo-700"
                              : type === "SINGLE"
                                ? "bg-sky-100 text-sky-700"
                                : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {type === "HOLDING"
                            ? `HOLDING · ${childCompanies.length} PT`
                            : type === "SINGLE"
                              ? "TUNGGAL · 1 PT"
                              : "BELUM ADA PT"}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            isActiveTenant ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {isActiveTenant ? "AKTIF" : tenant.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        {childCompanies.length} Entitas Perusahaan &bull; {userCount} Pengguna terdaftar pada grup ini
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenCompaniesForTenant(tenant.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0876CD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163D64] cursor-pointer"
                    >
                      <Plus size={13} /> Kelola / Tambah PT
                    </button>
                    <button
                      type="button"
                      onClick={onOpenTenantTab}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                    >
                      Edit Tenant
                    </button>
                  </div>
                </div>

                {/* Branch Connector + Child Company Cards */}
                <div className="p-4 sm:p-5">
                  {childCompanies.length === 0 ? (
                    <div className="flex flex-col items-center justify-between gap-3 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 text-center sm:flex-row sm:text-left">
                      <div className="text-xs text-[#64748B]">
                        Tenant ini belum memiliki entitas perusahaan (PT). Tambahkan minimal 1 PT agar transaksi operasional dan modul bisa diaktifkan.
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenCompaniesForTenant(tenant.id)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#0876CD] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#0876CD] hover:bg-[#DBEAFE] cursor-pointer"
                      >
                        <Plus size={13} /> Buat PT Pertama
                      </button>
                    </div>
                  ) : (
                    <div className="relative pl-5 sm:pl-7">
                      {/* Vertical Tree Line */}
                      <div
                        aria-hidden="true"
                        className="absolute left-2 top-0 bottom-4 w-0.5 rounded-full bg-[#CBD5E1] sm:left-3"
                      />

                      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                        {childCompanies.map((comp) => {
                          const activeComp = (comp.status || "ACTIVE").toUpperCase() === "ACTIVE";
                          return (
                            <div
                              key={comp.id}
                              className="relative flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FDFEFF] p-4 transition hover:border-[#0876CD]/60 hover:shadow-xs"
                            >
                              {/* Horizontal Branch Tick */}
                              <span
                                aria-hidden="true"
                                className="absolute -left-3.5 top-6 h-0.5 w-3.5 bg-[#CBD5E1] sm:-left-4 sm:w-4"
                              />

                              <div>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E7F2FF] text-[#0876CD]">
                                      <Building2 size={15} />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="truncate text-xs font-bold text-[#0F172A]" title={comp.legal_name || comp.name}>
                                        {comp.legal_name || comp.name || "Tanpa Nama"}
                                      </div>
                                      <div className="font-mono text-[10px] font-semibold text-[#64748B]">
                                        {comp.company_code || "-"}
                                      </div>
                                    </div>
                                  </div>
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      activeComp ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    <CheckCircle2 size={10} />
                                    {activeComp ? "AKTIF" : comp.status}
                                  </span>
                                </div>

                                <div className="mt-3 space-y-1.5 border-t border-[#F1F5F9] pt-2.5 text-[11px] text-[#475569]">
                                  <div className="flex items-center gap-1.5">
                                    <Briefcase size={12} className="text-[#94A3B8] shrink-0" />
                                    <span className="truncate">
                                      Kategori: <strong className="text-[#1E293B]">{comp.business_category || "Umum"}</strong>
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <FileText size={12} className="text-[#94A3B8] shrink-0" />
                                    <span className="truncate font-mono">
                                      NPWP: <strong className="text-[#1E293B]">{comp.tax_number || "-"}</strong>
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-[#F1F5F9] pt-3">
                                <button
                                  type="button"
                                  onClick={() => onOpenModulesForCompany(comp.id)}
                                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#EFF6FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#0876CD] hover:bg-[#DBEAFE] cursor-pointer"
                                >
                                  <Sliders size={12} /> Atur Modul
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenUsersForCompany(comp.id)}
                                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                                >
                                  <Users size={12} /> Lihat User
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
