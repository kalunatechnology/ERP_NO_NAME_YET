"use client";
import { showPrompt } from "@/components/ui/GlobalDialogProvider";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Check, Copy, Mail, PanelRightClose, RefreshCw, Users, X } from "lucide-react";
import { DynamicContact, RealAlertItem, approveCrmProjectHandoff, fetchDynamicRightPanelData, fetchRealAlertsList, markNotificationAsRead, publishNotificationStateChange, rejectCrmProjectHandoff, subscribeToNotificationStateChange } from "@/lib/api/feed.api";
import { NotificationList } from "@/components/notifications/NotificationList";
import { canAccessRoute } from "@/lib/access/module-contract";
import { useAuth } from "@/contexts/AuthContext";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/utils";
import toast from "react-hot-toast";
import { getUserFacingApiError } from "@/lib/api/error-message";

interface RightPanelProps {
  onToggleCollapse?: () => void;
  isMobile?: boolean;
  onClose?: () => void;
}

/** Compact right panel based on the Frame 397 real-time alert layout. */
export function RightPanel({ onToggleCollapse, isMobile = false, onClose }: RightPanelProps) {
  const router = useRouter();
  const { user, userRole, company } = useAuth();
  const [alerts, setAlerts] = useState<RealAlertItem[]>([]);
  const [contacts, setContacts] = useState<DynamicContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showAllContacts, setShowAllContacts] = useState(false);
  const [selectedContact, setSelectedContact] = useState<DynamicContact | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [handoffActionId, setHandoffActionId] = useState<string | null>(null);
  const closeNotifications = useCallback(() => setShowNotifications(false), []);
  useEffect(() => {
    closeNotifications();
  }, [company, user?.id, user?.active_role_code, closeNotifications]);

  const checkCanAccess = useCallback((href?: string): boolean => {
    if (!href) return true;
    const allowed = canAccessRoute({
      pathname: href,
      enabledModules: user?.enabled_modules,
      delegatedModules: user?.delegated_modules,
      activeRoleCode: user?.active_role_code,
      isSuperAdmin: userRole === "super_admin",
    });
    if (!allowed) toast.error("Tautan ini tidak tersedia untuk role dan module aktif Anda.");
    return allowed;
  }, [user?.active_role_code, user?.delegated_modules, user?.enabled_modules, userRole]);

  const loadFeed = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const [data, realAlerts] = await Promise.all([
        fetchDynamicRightPanelData({
          enabledModules: user?.enabled_modules,
          delegatedModules: user?.delegated_modules,
          activeRoleCode: user?.active_role_code,
          isSuperAdmin: userRole === "super_admin",
        }),
        fetchRealAlertsList({
          enabledModules: user?.enabled_modules,
          delegatedModules: user?.delegated_modules,
          activeRoleCode: user?.active_role_code,
          isSuperAdmin: userRole === "super_admin",
        }),
      ]);
      setAlerts(realAlerts.slice(0, 5));
      setContacts(data.contacts || []);
      setLoadError(null);
    } catch (error) {
      setLoadError(getUserFacingApiError(error, "Data real-time belum dapat disinkronkan. Coba segarkan kembali."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.active_role_code, user?.delegated_modules, user?.enabled_modules, userRole]);

  useEffect(() => {
    loadFeed();
    const timer = setInterval(() => loadFeed(true), 45000);
    return () => clearInterval(timer);
  }, [loadFeed]);

  useEffect(() => subscribeToNotificationStateChange(({ notificationId, action }) => {
    if (action === "refresh") {
      void loadFeed(true);
      return;
    }
    const markRead = (item: RealAlertItem) => action === "all_read" || String(item.id) === notificationId
      ? { ...item, isHighlighted: false }
      : item;
    setAlerts(previous => previous.map(markRead));
  }), [loadFeed]);

  const openAlert = async (item: RealAlertItem) => {
    if (!item.href || !checkCanAccess(item.href)) return;
    if (item.isHighlighted) {
      setAlerts(prev => prev.map(a => a.id === item.id ? { ...a, isHighlighted: false } : a));
      publishNotificationStateChange(String(item.id));
      try {
        await markNotificationAsRead(String(item.id));
      } catch (error) {
        publishNotificationStateChange(undefined, "refresh");
        toast.error(getUserFacingApiError(error, "Notifikasi belum dapat ditandai sudah dibuka. Coba segarkan daftar."));
      }
    }
    closeNotifications();
    router.push(item.href);
    if (isMobile) onClose?.();
  };

  const handleApproveHandoff = async (e: React.MouseEvent, handoffId: string) => {
    e.stopPropagation();
    if (handoffActionId) return;
    setHandoffActionId(handoffId);
    try {
      await approveCrmProjectHandoff(handoffId);
      setAlerts(prev => prev.filter(a => a.handoffId !== handoffId));
      toast.success("Permintaan proyek dari CRM berhasil di-ACC dan dibuat!");
      void loadFeed(true);
    } catch (error) {
      toast.error(getUserFacingApiError(error, "Gagal meng-ACC permintaan proyek dari CRM."));
    } finally {
      setHandoffActionId(null);
    }
  };

  const handleRejectHandoff = async (e: React.MouseEvent, handoffId: string) => {
    e.stopPropagation();
    if (handoffActionId) return;
    const reason = await showPrompt("Masukkan alasan penolakan permintaan proyek ini:", "Belum siap dikerjakan / data belum lengkap");
    if (reason === null) return;
    setHandoffActionId(handoffId);
    try {
      await rejectCrmProjectHandoff(handoffId, reason.trim());
      setAlerts(prev => prev.filter(a => a.handoffId !== handoffId));
      toast.success("Permintaan proyek dari CRM telah ditolak.");
      void loadFeed(true);
    } catch (error) {
      toast.error(getUserFacingApiError(error, "Gagal menolak permintaan proyek dari CRM."));
    } finally {
      setHandoffActionId(null);
    }
  };

  const copyContactEmail = (email?: string) => {
    if (!email) return;
    navigator.clipboard.writeText(email);
    setCopiedEmail(true);
    toast.success(`Email ${email} disalin ke clipboard!`);
    setTimeout(() => setCopiedEmail(false), 2000);
  };

  const visibleContacts = showAllContacts ? contacts : contacts.slice(0, 4);

  return (
    <>
      <aside
        className={cn(
          "flex h-full min-w-0 w-full select-none flex-col overflow-y-auto overscroll-contain bg-[#DCE5EF] px-4 pb-6 pt-5",
          isMobile && "w-[min(360px,100vw)] shadow-2xl"
        )}
        role="complementary"
        aria-label="Alert dan kontak real-time"
      >
        <section aria-labelledby="right-panel-alert-title" aria-busy={loading || refreshing}>
          <header className="flex items-start justify-between gap-3 border-b border-[#EFEFEF] pb-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[#0876CD]">
                <Bell size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                <h2
                  id="right-panel-alert-title"
                  className="text-sm font-extrabold uppercase tracking-[0.02em]"
                >
                  Alert
                </h2>
              </div>

              <div className="mt-1 flex items-center gap-1.5 pl-6">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#66D575] animate-pulse" aria-hidden="true" />
                <span className="text-[11px] font-semibold leading-none text-[#64748B] whitespace-nowrap">
                  Real Time
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => loadFeed(true)}
                disabled={refreshing}
                className={cn(
                  "inline-flex h-8 w-8 items-center justify-center rounded-lg",
                  "text-[#64748B] transition-colors duration-150",
                  "hover:bg-[#E7F2FF] hover:text-[#163D64]",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0876CD]/30",
                  "disabled:pointer-events-none disabled:opacity-50"
                )}
                aria-label="Segarkan alert"
                title="Segarkan alert"
              >
                <RefreshCw
                  size={15}
                  strokeWidth={2}
                  className={cn(refreshing && "animate-spin")}
                />
              </button>

              <button
                type="button"
                onClick={isMobile ? onClose : onToggleCollapse}
                className={cn(
                  "inline-flex h-8 w-8 items-center justify-center rounded-lg",
                  "text-[#64748B] transition-colors duration-150",
                  "hover:bg-[#E7F2FF] hover:text-[#163D64]",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0876CD]/30"
                )}
                aria-label={isMobile ? "Tutup panel kanan" : "Sembunyikan panel kanan"}
                title={isMobile ? "Tutup panel kanan" : "Sembunyikan panel kanan"}
              >
                {isMobile ? <X size={15} strokeWidth={2} /> : <PanelRightClose size={15} strokeWidth={2} />}
              </button>
            </div>
          </header>

          {loadError && <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-[10px] leading-relaxed text-amber-900" role="status">{loadError}</div>}

          <div className="mt-4">
            <div
              className="right-panel-alert-scroll flex max-h-[min(45vh,360px)] flex-col gap-2.5 overflow-y-auto overscroll-contain pr-1"
              role="region"
              aria-label="Daftar alert terbaru"
              tabIndex={0}
            >
              {loading ? [1, 2, 3, 4, 5].map((item) => (
                <div key={item} className="h-[70px] animate-pulse rounded-md border border-[#E5E5E5] bg-white p-3">
                  <div className="h-2.5 w-2/5 rounded bg-[#E7F2FF]" />
                  <div className="mt-3 h-2.5 w-4/5 rounded bg-[#EFEFEF]" />
                  <div className="mt-2 h-2 w-3/5 rounded bg-[#EFEFEF]" />
                </div>
              )) : alerts.length === 0 ? (
                <div
                  className="flex min-h-[80px] items-center justify-center rounded-[11px] border border-[#E2E8F0] bg-white px-4 py-4 text-center text-xs font-medium text-[#64748B]"
                  role="status"
                  aria-live="polite"
                >
                  Belum ada alert baru saat ini.
                </div>
              ) : alerts.map((item) => {
                const isMention = item.category?.toLowerCase().includes("mention");
                const isBusyHandoff = Boolean(item.handoffId && handoffActionId === item.handoffId);
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => void openAlert(item)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void openAlert(item);
                      }
                    }}
                    className={cn(
                      "flex min-h-[72px] w-full cursor-pointer flex-col justify-center rounded-[10px] border px-3.5 py-2.5 text-left transition-all hover:-translate-y-0.5 hover:border-[#BAE6FD] hover:shadow-xs",
                      item.isHighlighted ? "border-blue-200 border-l-4 border-l-[#163D64] bg-blue-50/70" : "border-[#E5E7EB] border-l-4 border-l-transparent bg-white"
                    )}
                    title={item.title}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 truncate text-[10px] font-bold text-[#0F172A]">
                        <span className={cn("h-2 w-2 shrink-0 rounded-full", item.isHighlighted ? "bg-blue-600 ring-2 ring-blue-200" : "bg-[#66D575]")} />
                        <span className="truncate">{item.category}</span>
                        {isMention && (
                          <span className="ml-1 px-1.5 py-0.2 text-[9px] font-extrabold bg-amber-100 text-amber-800 rounded">
                            @Mention
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-[10px] font-medium text-[#64748B] whitespace-nowrap">{item.time}</span>
                    </span>
                    <strong className={cn("mt-1 truncate text-xs leading-tight font-bold", item.isHighlighted ? "text-slate-900" : "text-[#64748B]")}>{item.title}</strong>
                    <span className="mt-1 truncate text-[10px] leading-relaxed text-[#64748B]">{item.snippet}</span>
                    {item.handoffId && (
                      <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-blue-100/80 pt-2">
                        <button
                          type="button"
                          disabled={Boolean(handoffActionId)}
                          onClick={(e) => void handleRejectHandoff(e, item.handoffId!)}
                          className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          Tolak
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(handoffActionId)}
                          onClick={(e) => void handleApproveHandoff(e, item.handoffId!)}
                          className="rounded-md bg-[#0876CD] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#163D64] disabled:opacity-50"
                        >
                          {isBusyHandoff ? "Memproses..." : "✓ ACC & Buat Proyek"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <button type="button" onClick={() => setShowNotifications(true)} className="mt-3 w-full rounded-lg border border-[#D9E5FF] px-3 py-2 text-xs font-bold text-[#0876CD] hover:bg-[#E7F2FF]">
            Lihat semua notifikasi
          </button>
          <p className="mt-2 text-center text-[10px] text-[#6B7280]">Notifikasi tersimpan selama 3 hari.</p>
        </section>

        <section className="mt-8" aria-labelledby="right-panel-contacts-title">
          <div className="flex items-center justify-between border-b border-[#EFEFEF] pb-2">
            <h2 id="right-panel-contacts-title" className="text-sm font-extrabold uppercase tracking-[0.02em] text-[#0876CD]">Contacts</h2>
            <Users size={15} className="text-[#0876CD]" aria-hidden="true" />
          </div>
          <div className="mt-4 flex flex-col gap-3">
            {loading ? [1, 2, 3, 4].map((item) => (
              <div key={item} className="flex h-8 animate-pulse items-center gap-2.5">
                <div className="h-8 w-8 rounded-full bg-[#E7F2FF]" />
                <div className="flex-1"><div className="h-2.5 w-4/5 rounded bg-[#EFEFEF]" /><div className="mt-1.5 h-2 w-1/2 rounded bg-[#EFEFEF]" /></div>
              </div>
            )) : visibleContacts.length === 0 ? (
              <p className="text-[10px] text-[#64748B]">Belum ada anggota tim aktif.</p>
            ) : visibleContacts.map((contact) => (
              <button key={contact.id} type="button" onClick={() => setSelectedContact(contact)} className="group flex w-full items-center gap-2.5 rounded-lg text-left transition-colors hover:bg-[#E7F2FF]" title={`${contact.name} · ${contact.role}`}>
                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-[#163D64]" style={{ background: contact.color }}>
                  {contact.initials}
                  <span className={cn("absolute bottom-0 right-0 h-2 w-2 rounded-full ring-1 ring-white", contact.status === "online" ? "bg-[#66D575]" : contact.status === "away" ? "bg-amber-400" : "bg-[#E2E8F0]")} />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-[11px] leading-tight text-[#0F172A] group-hover:text-[#163D64]">{contact.name}</strong>
                  <span className="mt-0.5 block truncate text-[10px] leading-tight text-[#64748B]">{contact.role}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <button
          type="button"
          onClick={() => contacts.length > 4 && setShowAllContacts((current) => !current)}
          disabled={contacts.length <= 4}
          className="mt-auto min-h-10 w-full rounded-xl bg-[#E7F2FF] px-4 text-[11px] font-bold text-[#163D64] transition-colors hover:bg-[#DCEEFF] disabled:cursor-default disabled:hover:bg-[#E7F2FF]"
        >
          {contacts.length > 4
            ? showAllContacts ? "Tampilkan lebih sedikit" : `Lihat semua kontak (${contacts.length})`
            : "Semua kontak ditampilkan"}
        </button>
      </aside>

      <Modal isOpen={showNotifications} onClose={closeNotifications} title="Semua Notifikasi" subtitle="Pusat notifikasi dan catatan rapat. Klik item untuk membuka langsung." size="lg">
        <div className="p-4">
          <NotificationList onItemClick={closeNotifications} />
        </div>
      </Modal>
      {selectedContact && (
        <Modal isOpen onClose={() => setSelectedContact(null)} title="Detail Anggota Tim" size="sm">
          <div className="flex flex-col items-center gap-4 p-4 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full text-xl font-bold text-[#163D64] shadow-sm" style={{ background: selectedContact.color }}>{selectedContact.initials}</div>
            <div><h3 className="text-base font-bold text-[#0F172A]">{selectedContact.name}</h3><p className="mt-0.5 text-xs text-[#64748B]">{selectedContact.role}</p></div>
            {selectedContact.email && (
              <div className="flex w-full items-center justify-between gap-2 rounded-[11px] border border-[#E2E8F0] bg-[#FDFDFD] p-3 text-xs">
                <div className="flex min-w-0 items-center gap-2 text-[#0F172A]"><Mail size={14} className="shrink-0 text-[#163D64]" /><span className="truncate">{selectedContact.email}</span></div>
                <button type="button" onClick={() => copyContactEmail(selectedContact.email)} className="shrink-0 rounded-lg p-1.5 text-[#64748B] hover:bg-white hover:text-[#163D64]" title="Salin email">{copiedEmail ? <Check size={14} /> : <Copy size={14} />}</button>
              </div>
            )}
            <div className="flex w-full gap-2 pt-2">
              <button type="button" onClick={() => setSelectedContact(null)} className="btn-ghost flex-1 py-2 text-xs">Tutup</button>
              {selectedContact.email && <a href={`mailto:${selectedContact.email}`} className="btn-primary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-bold"><Mail size={14} />Kirim Email</a>}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export default RightPanel;
