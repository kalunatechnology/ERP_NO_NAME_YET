/**
 * File: frontend-next/components/layout/Topbar.tsx
 *
 * Purpose: Defines the React component and its user-facing responsibility in the Marka+/Arsalynk frontend.
 * Integration: Called by Next routing or parent components; API and browser-state effects are documented on the responsible functions below.
 * Boundary: This file owns presentation/orchestration only and relies on shared context/API modules for identity and persistence.
 */
"use client";

import { useState, useRef, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Search, Bell, CalendarCheck, Menu, ChevronDown, ChevronRight, Check, Building2, LogOut, ShieldCheck, Lock, Globe2, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { canAccessRoute } from "@/lib/access/module-contract";
import { fetchNotifications, subscribeToNotificationStateChange } from "@/lib/api/feed.api";
import { getUserFacingApiError } from "@/lib/api/error-message";
import toast from "react-hot-toast";

interface TopbarProps {
  onMenuToggle?: () => void;
  onDesktopSidebarToggle?: () => void;
  sidebarHidden?: boolean;
  onNotificationClick?: () => void;
  onAiChatToggle?: () => void;
}

/* ── Breadcrumb builder ─────────────────────────── */
function buildBreadcrumb(pathname: string): { label: string; href: string }[] {
  const LABELS: Record<string, string> = {
    dashboard:  "Dashboard",
    projects:   "Projects",
    tasks:      "Tasks",
    finance:    "Finance",
    crm:        "CRM & Sales",
    resources:  "Data Explorer",
    administration: "Company & Access",
    reporting:  "Reporting",
    settings:   "Settings",
  };
  const parts = pathname.split("/").filter(Boolean);
  return parts.map((part, i) => ({
    label: LABELS[part] || part.charAt(0).toUpperCase() + part.slice(1),
    href: "/" + parts.slice(0, i + 1).join("/"),
  }));
}

import { GlobalCommandPalette } from "./GlobalCommandPalette";
import { UserProfileSettingsModal } from "@/components/ui/UserProfileSettingsModal";
import { User, KeyRound, Sparkles } from "lucide-react";

export function Topbar({ onMenuToggle, onDesktopSidebarToggle, sidebarHidden = false, onNotificationClick, onAiChatToggle }: TopbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, userRole, logout, company, setCompany, companies, setActiveRole } = useAuth();
  const { language, setLanguage, dict } = useLanguage();
  const crumbs = buildBreadcrumb(pathname);
  const canOpenReporting = canAccessRoute({
    pathname: "/reporting",
    enabledModules: user?.enabled_modules,
    moduleAccessModes: user?.module_access_modes,
    delegatedModules: user?.delegated_modules,
    moduleAccess: user?.module_access,
    moduleAssignments: user?.module_assignments,
    permissionOverrides: user?.permission_overrides,
    activeRoleCode: user?.active_role_code,
    isSuperAdmin: userRole === "super_admin",
  });

  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isCompanyDropdownOpen, setIsCompanyDropdownOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [switchingRole, setSwitchingRole] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let active = true;
    const checkUnread = async () => {
      try {
        const res = await fetchNotifications('unread');
        if (active) setUnreadCount(res.unreadCount || 0);
      } catch { /* ignore */ }
    };
    checkUnread();
    const unsubscribe = subscribeToNotificationStateChange(() => { void checkUnread(); });
    const interval = setInterval(checkUnread, 30000);
    return () => { active = false; clearInterval(interval); unsubscribe(); };
  }, [company, user?.id]);

  const menuRef = useRef<HTMLDivElement>(null);
  const compRef = useRef<HTMLDivElement>(null);

  // Shortcut Ctrl+K / Cmd+K to open Command Palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setIsCommandPaletteOpen(true);
  };

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
      if (compRef.current && !compRef.current.contains(e.target as Node)) {
        setIsCompanyDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const initial = user?.full_name?.[0] ?? user?.email?.[0]?.toUpperCase() ?? "U";
  const displayName = user?.full_name || user?.email?.split("@")[0] || "User";
  const roleName = user?.roles?.find((role) => role.role_code === user.active_role_code)?.role_name || user?.roles?.[0]?.role_name || "Team Member";

  return (
    <header
      className="flex items-center justify-between bg-white border-b border-[#E2E8F0] flex-shrink-0 px-4 sm:px-6 gap-3 sm:gap-4 z-30 relative shadow-2xs"
      style={{ height: "var(--topbar-h, 68px)" }}
    >
      {/* Left: Hamburger (mobile) + Clean Breadcrumb */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        {/* Hamburger: always visible, activates mobile sidebar below lg */}
        <button
          onClick={onMenuToggle}
          className="flex-shrink-0 p-1.5 rounded-lg text-[#64748B] hover:text-[#163D64] hover:bg-[#E7F2FF] transition-colors lg:hidden cursor-pointer"
          id="topbar-menu-btn"
          aria-label="Buka menu"
        >
          <Menu size={20} aria-hidden="true" />
        </button>

        {/* Desktop sidebar hide/show toggle */}
        {onDesktopSidebarToggle && (
          <button
            type="button"
            onClick={onDesktopSidebarToggle}
            className="hidden lg:inline-flex flex-shrink-0 p-1.5 rounded-lg text-[#64748B] hover:text-[#163D64] hover:bg-[#E7F2FF] transition-colors cursor-pointer"
            id="topbar-desktop-sidebar-toggle"
            title={sidebarHidden ? "Tampilkan sidebar" : "Sembunyikan sidebar"}
            aria-label={sidebarHidden ? "Tampilkan sidebar" : "Sembunyikan sidebar"}
          >
            {sidebarHidden ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
          </button>
        )}

        <nav aria-label="Breadcrumb" className="min-w-0">
          <ol className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            {crumbs.length === 0 ? (
              <li className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs sm:text-sm font-semibold text-[#0F172A]">Dashboard</span>
              </li>
            ) : (
              crumbs.map((crumb, i) => {
                const isLast = i === crumbs.length - 1;
                return (
                  <li key={crumb.href} className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    {i > 0 && (
                      <ChevronRight size={13} className="text-[#BAE6FD] flex-shrink-0" aria-hidden="true" />
                    )}
                    {isLast ? (
                      <span
                        className="text-xs sm:text-sm font-semibold text-[#0F172A] truncate"
                        aria-current="page"
                      >
                        {crumb.label}
                      </span>
                    ) : (
                      <Link
                        href={crumb.href}
                        className="text-xs sm:text-sm text-[#64748B] hover:text-[#163D64] transition-colors truncate"
                      >
                        {crumb.label}
                      </Link>
                    )}
                  </li>
                );
              })
            )}
          </ol>
        </nav>
      </div>

      {/* Right: Company Context + Language + Search + Attendance + Notification + User Profile */}
      <div className="flex items-center gap-2 sm:gap-2.5 flex-shrink-0">

        {/* Company Selector Box */}
        {(() => {
          const canSwitchCompany = userRole === "super_admin" || userRole === "company_tenant";
          const activeCompanyName =
            companies.find((c) => String(c.id) === String(company))?.name || (canSwitchCompany ? "Semua PT" : "Company tidak tersedia");

          if (["staff", "om"].includes(userRole)) return null;

          return canSwitchCompany ? (
            /* Only Super Admin can select a company context for global read/governance. */
            <div className="relative hidden md:block" ref={compRef}>
              <button
                onClick={() => setIsCompanyDropdownOpen(!isCompanyDropdownOpen)}
                className="flex items-center gap-1.5 sm:gap-2 h-9 px-3 rounded-full bg-white border border-[#EFEFEF] hover:border-[#BAE6FD] hover:bg-[#FDFDFD] text-xs shadow-2xs transition-all cursor-pointer"
                title={`Company context: ${activeCompanyName}`}
              >
                <Building2 size={13} className="text-[#163D64] flex-shrink-0" />
                <span className="text-[#64748B] font-medium hidden lg:inline">{dict.topbar.selectCompany}:</span>
                <strong className="text-[#163D64] font-semibold truncate max-w-[110px] md:max-w-[140px] xl:max-w-[190px]">{activeCompanyName}</strong>
                <span className="hidden xl:inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#E7F2FF] text-[#163D64]">Admin Pick</span>
                <ChevronDown size={12} className="text-[#64748B] flex-shrink-0" />
              </button>

              {isCompanyDropdownOpen && (
                <div className="absolute left-0 mt-2 w-64 bg-white rounded-2xl border border-[#EFEFEF] shadow-card-lg p-2 z-50 animate-in fade-in zoom-in-95">
                  <div className="px-2 py-1 text-2xs font-bold text-[#64748B] uppercase tracking-wider">Pilih Context Company</div>
                  <div className="flex flex-col gap-1 mt-1">
                    <button
                      onClick={() => {
                        setCompany(null);
                        setIsCompanyDropdownOpen(false);
                        toast.success("Context Global aktif.");
                      }}
                      className={cn(
                        "w-full text-left p-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#E7F2FF]/50 transition-colors",
                        !company && "bg-[#E7F2FF] font-bold text-[#163D64]"
                      )}
                    >
                      <span>Global · Semua company</span>
                      {!company && <Check size={13} className="text-[#163D64]" />}
                    </button>
                    {companies.map(c => (
                      <button
                        key={c.id}
                        onClick={() => {
                          setCompany(String(c.id));
                          setIsCompanyDropdownOpen(false);
                          toast.success(`Company aktif: ${c.name}`);
                        }}
                        className={cn(
                          "w-full text-left p-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#E7F2FF]/50 transition-colors",
                          company === String(c.id) && "bg-[#E7F2FF] font-bold text-[#163D64]"
                        )}
                      >
                        <span className="truncate">{c.name}</span>
                        {company === String(c.id) && <Check size={13} className="text-[#163D64]" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Non-admin dynamically bound to their company */
            <div className="hidden md:flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#E7F2FF]/60 border border-[#BAE6FD]/40 text-xs" title={`Akun Anda terikat resmi ke ${activeCompanyName}`}>
              <Building2 size={13} className="text-[#163D64] flex-shrink-0" />
              <span className="text-[#64748B] font-medium hidden lg:inline">{dict.topbar.selectCompany}:</span>
              <strong className="text-[#163D64] font-semibold truncate max-w-[130px] xl:max-w-[180px]">{activeCompanyName}</strong>
              <Lock size={11} className="text-[#163D64] flex-shrink-0" />
            </div>
          );
        })()}

        {/* Global bilingual control */}
        <div
          className="hidden sm:inline-flex h-9 flex-shrink-0 items-center gap-1 rounded-full border border-[#E2E8F0] bg-white p-1 shadow-2xs"
          data-no-translate
          role="group"
          aria-label={dict.common.selectLanguageAria}
        >
          <span
            className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[#163D64]"
            aria-hidden="true"
          >
            <Globe2 size={14} strokeWidth={2} />
          </span>

          {(["id", "en"] as const).map((locale) => {
            const isActive = language === locale;

            return (
              <button
                key={locale}
                type="button"
                onClick={() => setLanguage(locale)}
                className={cn(
                  "inline-flex h-7 min-w-8 items-center justify-center rounded-full px-2 text-[10px] font-extrabold uppercase tracking-[0.02em] transition-all duration-150",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0876CD]/30 focus-visible:ring-offset-1",
                  isActive
                    ? "bg-[#163D64] text-white shadow-2xs"
                    : "text-[#64748B] hover:bg-[#E7F2FF] hover:text-[#163D64]"
                )}
                aria-pressed={isActive}
                aria-label={locale === "id" ? "Gunakan Bahasa Indonesia" : "Use English"}
                title={locale === "id" ? "Bahasa Indonesia" : "English"}
              >
                {locale}
              </button>
            );
          })}
        </div>

        {/* Search Input / Command Palette Trigger */}
        <button
          type="button"
          onClick={() => setIsCommandPaletteOpen(true)}
          className="flex items-center gap-1.5 sm:gap-2 h-9 px-2.5 sm:px-3.5 rounded-full bg-[#F8FAFC] hover:bg-white border border-[#E2E8F0] hover:border-[#BAE6FD] transition-all text-xs text-[#64748B] cursor-pointer shadow-2xs flex-shrink-0"
          title="Pencarian Cepat & Navigasi (Ctrl+K)"
        >
          <Search size={14} className="text-[#64748B] flex-shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline whitespace-nowrap text-xs text-[#64748B]">Cari data, proyek, menu…</span>
          <span className="hidden lg:inline xl:hidden whitespace-nowrap text-xs text-[#64748B]">Cari…</span>
          <kbd className="hidden xl:inline-flex px-1.5 py-0.5 text-[9px] text-[#64748B] bg-white rounded-md border border-[#E2E8F0] font-mono shadow-2xs ml-0.5">
            Ctrl+K
          </kbd>
        </button>

        {canOpenReporting && (
          <button
            type="button"
            onClick={() => router.push('/reporting?tab=attendance')}
            className="flex-shrink-0 h-9 px-3 rounded-full bg-white border border-[#EFEFEF] hover:border-[#BAE6FD] hover:bg-[#E7F2FF]/30 text-[#64748B] hover:text-[#163D64] active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs"
            aria-label="Buka laporan kehadiran"
            title="Laporan Kehadiran"
          >
            <CalendarCheck size={15} className="text-[#163D64]" aria-hidden="true" />
            <span className="hidden 2xl:inline text-xs font-semibold">Attendance</span>
          </button>
        )}

        {/* Notification Bell / Mobile Right Drawer Trigger */}
        <button
          type="button"
          onClick={onNotificationClick ? onNotificationClick : () => toast("Semua notifikasi dan alert tersinkronisasi.")}
          className="flex-shrink-0 h-9 w-9 rounded-full bg-white border border-[#EFEFEF] hover:border-[#BAE6FD] hover:bg-[#E7F2FF]/30 text-[#64748B] hover:text-[#163D64] active:scale-95 transition-all relative cursor-pointer flex items-center justify-center shadow-2xs"
          aria-label="Buka Notifikasi & Feed Tim"
          title={unreadCount > 0 ? `${unreadCount} notifikasi belum dibuka` : "Buka Notifikasi & Feed Tim"}
        >
          <Bell size={16} aria-hidden="true" />
          {unreadCount > 0 ? (
            <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 bg-blue-600 text-white rounded-full text-[10px] font-black flex items-center justify-center ring-2 ring-white">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          ) : (
            <span className="absolute top-2 right-2 w-2 h-2 bg-[#66D575] rounded-full ring-2 ring-white" aria-hidden="true" />
          )}
        </button>

        {/* User Avatar & Profile Pop-up */}
        <div className="relative flex-shrink-0" ref={menuRef}>
          <button
            onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            className="flex items-center gap-2 h-9 p-1 pl-1 pr-2.5 rounded-full bg-white border border-[#EFEFEF] hover:border-[#BAE6FD] hover:bg-[#FDFDFD] transition-all shadow-2xs cursor-pointer"
            aria-label="Menu profil pengguna"
          >
            <div
              className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-extrabold text-white shadow-2xs flex-shrink-0"
              style={{ background: "linear-gradient(135deg, #0876CD 0%, #163D64 100%)" }}
            >
              {initial}
            </div>
            <span className="hidden xl:inline text-xs font-semibold text-[#0F172A] truncate max-w-[110px] 2xl:max-w-[150px]">
              {displayName}
            </span>
            <ChevronDown size={13} className="text-[#64748B] flex-shrink-0" />
          </button>

          {/* User Profile Pop-up Menu */}
          {isUserMenuOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-white rounded-2xl border border-[#EFEFEF] shadow-card-lg py-2 z-50 animate-in fade-in zoom-in-95 duration-150 ease-out">
              {/* User Header */}
              <div className="px-4 py-3 border-b border-[#EFEFEF] flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-extrabold text-white shadow-2xs flex-shrink-0"
                  style={{ background: "linear-gradient(135deg, #0876CD 0%, #163D64 100%)" }}
                >
                  {initial}
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-bold text-[#0F172A] truncate">{displayName}</span>
                  <span className="text-2xs text-[#64748B] truncate font-mono">{user?.email}</span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-3xs font-semibold bg-[#E7F2FF] text-[#163D64] mt-1 w-fit">
                    {roleName}
                  </span>
                </div>
              </div>

              {/* Menu Actions */}
              <div className="p-1.5 flex flex-col gap-0.5">
                {(user?.roles || []).length > 1 && (
                  <div className="mb-1 border-b border-text-tertiary/60 pb-2">
                    <div className="px-3 pb-1.5 text-3xs font-bold uppercase tracking-wider text-text-secondary">Peran Aktif</div>
                    <div className="flex flex-col gap-1">
                      {user?.roles?.map((role) => {
                        const code = role.role_code || role.role || "";
                        const active = code === user.active_role_code;
                        return (
                          <button
                            key={`${code}-${role.company_id || "company"}`}
                            type="button"
                            disabled={switchingRole || active || !code}
                            onClick={async () => {
                              try {
                                setSwitchingRole(true);
                                await setActiveRole(code);
                                setIsUserMenuOpen(false);
                                toast.success(`Akses aktif: ${role.role_name || code}`);
                              } catch (error) {
                                toast.error(getUserFacingApiError(error, "Role aktif belum dapat diganti. Periksa hak akses dan coba lagi."));
                              } finally {
                                setSwitchingRole(false);
                              }
                            }}
                            className={cn("flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-colors", active ? "bg-[#E7F2FF] font-bold text-[#163D64]" : "text-text-primary hover:bg-bg-light", switchingRole && "opacity-60")}
                          >
                            <span>{role.role_name || code}</span>
                            {active && <Check size={13} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <button
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    setIsSettingsModalOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-text-primary hover:bg-bg-light hover:text-brand-deep-green transition-colors text-left cursor-pointer active:scale-[0.99]"
                >
                  <KeyRound size={15} className="text-text-secondary" />
                  <span>Ganti Password & Ubah Profil</span>
                </button>
                <Link
                  href="/account/privacy"
                  onClick={() => setIsUserMenuOpen(false)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-text-primary hover:bg-bg-light hover:text-brand-deep-green transition-colors text-left cursor-pointer active:scale-[0.99]"
                >
                  <ShieldCheck size={15} className="text-text-secondary" />
                  <span>Privasi &amp; Hak Data (DSR)</span>
                </Link>
              </div>

              {/* Log Out */}
              <div className="p-1.5 pt-1 border-t border-text-tertiary/60">
                <button
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    logout();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors text-left cursor-pointer active:scale-[0.99]"
                >
                  <LogOut size={15} />
                  <span>Log Out Sesi</span>
                </button>
              </div>
            </div>
          )}
        </div>

      </div>

      {/* Global Command Palette Modal (Cmd+K / Ctrl+K) */}
      <GlobalCommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
      />

      {/* User Profile Settings Modal (Ganti Password & Ubah Email) */}
      <UserProfileSettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
      />
    </header>
  );
}
