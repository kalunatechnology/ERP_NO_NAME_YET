"use client";
import { showConfirm, showPrompt } from "@/components/ui/GlobalDialogProvider";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, AtSign, Bold, Calendar, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Clock3, Coffee, Briefcase, Eye, FileDown, FileSpreadsheet, FileText, Filter, Italic, Link2, List, LayoutGrid, Lock, MapPin, Pencil, Plus, Repeat, Save, Search, Send, ShieldCheck, Strikethrough, Trash2, UserCircle2, Video, X, ClipboardList } from "lucide-react";
import toast from "react-hot-toast";
import { MeetingDetail, MeetingRequestSummary, MyLeavePolicy, NonMeetingRequest, requestApi } from "@/lib/api/request.api";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { getUserFacingApiError } from "@/lib/api/error-message";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { HrPayrollTabs } from "@/components/hr/HrPayrollTabs";
import { HrLeadOvertimeInbox, HrRecapDashboard } from "@/components/hr/HrLeaveOvertimePanels";
import { loadHrEvidence, uploadHrEvidence } from "@/lib/api/hr-evidence.api";
import api from "@/lib/api/axios";

type Member = { id: string; name: string; email: string; role: string };
type CreateForm = { title:string; description:string; date:string; recurrenceEndDate:string; startTime:string; endTime:string; location:string; meetingType:string; recurrenceType:"RECURRING"|"NON_RECURRING"; recurringDays:number[]; assigneeId:string; notetakerId:string; participantIds:string[]; agenda:string };
const initialCreate: CreateForm = { title:"",description:"",date:"",recurrenceEndDate:"",startTime:"",endTime:"",location:"",meetingType:"MEETING",recurrenceType:"RECURRING",recurringDays:[1,2,3,4,5],assigneeId:"",notetakerId:"",participantIds:[],agenda:"" };
const initialMinutes = { summary:"",opening_notes:"",general_discussion:"",conclusion:"",decisions:"",action_items:"" };
const weekDays=[{value:1,label:"Sen"},{value:2,label:"Sel"},{value:3,label:"Rab"},{value:4,label:"Kam"},{value:5,label:"Jum"},{value:6,label:"Sab"},{value:0,label:"Min"}];

function localIso(date:string,time:string){const value=new Date(`${date}T${time}`);if(Number.isNaN(value.getTime()))throw new Error("Waktu tidak valid");return value.toISOString();}
function displayDate(value:string){return new Date(value).toLocaleString("id-ID",{dateStyle:"medium",timeStyle:"short"});}
function displayDateOnly(value:string){return new Date(value).toLocaleDateString("id-ID",{dateStyle:"medium"});}
function localDateBoundaryIso(date:string,endOfDay=false){const value=new Date(`${date}T00:00:00`);if(Number.isNaN(value.getTime()))throw new Error("Tanggal cuti tidak valid");if(endOfDay)value.setHours(23,59,59,999);return value.toISOString();}
function displayOccurrenceDate(value:string){return new Date(`${value}T00:00:00`).toLocaleDateString("id-ID",{weekday:"long",day:"numeric",month:"short",year:"numeric"});}
function isHttpUrl(value:string){return /^https?:\/\/\S+$/i.test(value.trim());}
function isVideoMeetingUrl(value:string){return isHttpUrl(value)&&/(meet\.google\.com|zoom\.us|teams\.microsoft\.com|webex\.com)/i.test(value);}
function richTextToPlainText(value:string){
  if(typeof window!=="undefined"){
    const container=document.createElement("div");
    container.innerHTML=value;
    return (container.textContent??"").trim();
  }
  return value.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
}

export default function RequestsClient(){
  const {user,userRole}=useAuth();
  const hrTier = useMemo(() => {
    if (userRole === "super_admin") return 1;
    const hrAssignments = (user?.module_assignments ?? []).filter(
      (a) => ["HR", "HRMS", "REQUESTS"].includes(String(a.module_code || "").toUpperCase()) && String(a.status || "").toUpperCase() === "ACTIVE",
    );
    if (!hrAssignments.length) return 3;
    const tiers = hrAssignments.map((a) => Number(a.tier_level ?? 3)).filter((t) => Number.isFinite(t));
    return tiers.length ? Math.min(...tiers) : 3;
  }, [user?.module_assignments, userRole]);
  const financeTier = useMemo(() => {
    if (userRole === "super_admin") return 1;
    const finAssignment = (user?.module_assignments ?? []).find(
      (a) => String(a.module_code || "").toUpperCase() === "FINANCE" && String(a.status || "").toUpperCase() === "ACTIVE",
    );
    if (finAssignment) return Number(finAssignment.tier_level ?? 3);
    return userRole === "finance" ? 1 : 99;
  }, [user?.module_assignments, userRole]);
  const companyHasFinance = useMemo(
    () => (user?.enabled_modules ?? []).some((m) => String(m || "").toUpperCase() === "FINANCE"),
    [user?.enabled_modules],
  );
  const canDeleteMeeting = userRole === "super_admin" || hrTier <= 2;
  // Hanya Direktur/Executive yang memutuskan cuti & lembur milik HR Tier 1 (Admin & Super Admin tidak ikut).
  const isExecutive =
    ["executive", "director"].includes(String(userRole ?? "").toLowerCase()) ||
    ["ROLE-DIRECTOR", "DIRECTOR"].includes(String(user?.active_role_code ?? "").toUpperCase());
  const [activeTab,setActiveTab]=useState<'meeting'|'request'|'overtime'|'hr_ops'|'hr_lead'|'hr_recap'>('meeting');
  const [meetingView, setMeetingView] = useState<'cards' | 'table'>('cards');
  useEffect(() => {
    if (activeTab === "hr_ops" && hrTier > 2) {
      setActiveTab("overtime");
    } else if (activeTab === "hr_lead" && hrTier !== 1) {
      setActiveTab("overtime");
    }
  }, [activeTab, hrTier]);
  const [editingMeeting, setEditingMeeting] = useState<MeetingDetail | null>(null);
  const [meetings,setMeetings]=useState<MeetingRequestSummary[]>([]);
  const [nonMeetingRequests,setNonMeetingRequests]=useState<NonMeetingRequest[]>([]);
  const [members,setMembers]=useState<Member[]>([]);
  const [selected,setSelected]=useState<MeetingDetail|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [leaveDecisionBusyId,setLeaveDecisionBusyId]=useState<string | null>(null);
  const [cancelActionBusyId,setCancelActionBusyId]=useState<string | null>(null);
  const [rejectingLeaveId,setRejectingLeaveId]=useState<string | null>(null);
  const [leaveRejectionRemarks,setLeaveRejectionRemarks]=useState("");
  const [createOpen,setCreateOpen]=useState(false);
  const [notesOpen,setNotesOpen]=useState(false);
  const [createForm,setCreateForm]=useState<CreateForm>(initialCreate);
  const [minutes,setMinutes]=useState(initialMinutes);
  const [savedMinutes,setSavedMinutes]=useState(initialMinutes);
  const [personInCharge,setPersonInCharge]=useState("");
  const [requestModalOpen,setRequestModalOpen]=useState(false);
  const [editingLeave,setEditingLeave]=useState<NonMeetingRequest|null>(null);
  const [searchQuery,setSearchQuery]=useState("");
  const [statusFilter,setStatusFilter]=useState<'ALL'|'DRAFT'|'SCHEDULED'|'COMPLETED'>('ALL');
  const [typeFilter,setTypeFilter]=useState<'ALL'|'RECURRING'|'NON_RECURRING'>('ALL');
  const [nonMeetingTypeFilter,setNonMeetingTypeFilter]=useState<'ALL'|'LEAVE'|'OTHER'>('ALL');
  const [requestEmployeeFilter,setRequestEmployeeFilter]=useState('');
  const [requestStatusFilter,setRequestStatusFilter]=useState('ALL');
  const [requestMonthFilter,setRequestMonthFilter]=useState('');
  const [requestFromDate,setRequestFromDate]=useState('');
  const [requestToDate,setRequestToDate]=useState('');
  const [requestPage,setRequestPage]=useState(1);
  const [requestPageSize,setRequestPageSize]=useState(10);

  const meetingCounts = useMemo(() => {
    let draft = 0;
    let scheduled = 0;
    let completed = 0;
    for (const m of meetings) {
      if (m.status === 'DRAFT' || m.request?.status === 'DRAFT') draft++;
      else if (m.status === 'COMPLETED') completed++;
      else scheduled++;
    }
    return { all: meetings.length, draft, scheduled, completed };
  }, [meetings]);

  const nonMeetingCounts = useMemo(() => {
    let leave = 0;
    let other = 0;
    for (const r of nonMeetingRequests) {
      if (r.request_type === 'LEAVE') leave++;
      else other++;
    }
    return { all: nonMeetingRequests.length, leave, other };
  }, [nonMeetingRequests]);

  const filteredMeetings = useMemo(() => {
    return meetings.filter(item => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const title = item.request?.title?.toLowerCase() ?? '';
        const num = item.request?.request_number?.toLowerCase() ?? '';
        const desc = item.request?.description?.toLowerCase() ?? '';
        if (!title.includes(q) && !num.includes(q) && !desc.includes(q)) return false;
      }
      if (statusFilter !== 'ALL') {
        const isDraft = item.status === 'DRAFT' || item.request?.status === 'DRAFT';
        if (statusFilter === 'DRAFT' && !isDraft) return false;
        if (statusFilter === 'SCHEDULED' && (isDraft || item.status === 'COMPLETED')) return false;
        if (statusFilter === 'COMPLETED' && item.status !== 'COMPLETED') return false;
      }
      if (typeFilter !== 'ALL') {
        if (item.recurrence_type !== typeFilter) return false;
      }
      return true;
    });
  }, [meetings, searchQuery, statusFilter, typeFilter]);

  const filteredNonMeeting = useMemo(() => {
    return nonMeetingRequests.filter(item => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const title = item.title?.toLowerCase() ?? '';
        const num = item.request_number?.toLowerCase() ?? '';
        const desc = item.description?.toLowerCase() ?? '';
        if (!title.includes(q) && !num.includes(q) && !desc.includes(q)) return false;
      }
      if (nonMeetingTypeFilter !== 'ALL') {
        if (item.request_type !== nonMeetingTypeFilter) return false;
      }
      if (requestEmployeeFilter && item.created_by_id !== requestEmployeeFilter) return false;
      if (requestStatusFilter !== 'ALL' && item.status !== requestStatusFilter) return false;
      const filterDate = String(item.start_at || item.created_at || '').slice(0, 10);
      if (requestMonthFilter && !filterDate.startsWith(requestMonthFilter)) return false;
      if (requestFromDate && filterDate < requestFromDate) return false;
      if (requestToDate && filterDate > requestToDate) return false;
      return true;
    });
  }, [nonMeetingRequests, searchQuery, nonMeetingTypeFilter, requestEmployeeFilter, requestStatusFilter, requestMonthFilter, requestFromDate, requestToDate]);
  const requestEmployees = useMemo(() => {
    const unique = new Map<string, string>();
    for (const item of nonMeetingRequests) if (item.created_by_id) unique.set(item.created_by_id, item.requester_user?.name || 'Karyawan');
    return Array.from(unique.entries()).sort((a,b)=>a[1].localeCompare(b[1],'id'));
  }, [nonMeetingRequests]);
  const requestStatuses = useMemo(() => Array.from(new Set(nonMeetingRequests.map((item)=>item.status))).sort(), [nonMeetingRequests]);
  const requestMaxPage = Math.max(1, Math.ceil(filteredNonMeeting.length / requestPageSize));
  const safeRequestPage = Math.min(requestPage, requestMaxPage);
  const pagedNonMeeting = filteredNonMeeting.slice((safeRequestPage - 1) * requestPageSize, safeRequestPage * requestPageSize);
  useEffect(() => { setRequestPage(1); }, [searchQuery, nonMeetingTypeFilter, requestEmployeeFilter, requestStatusFilter, requestMonthFilter, requestFromDate, requestToDate]);

  const openMeeting=useCallback(async(id:string,occurrenceDate?:string)=>{try{const detail=await requestApi.getMeeting(id,occurrenceDate);setSelected(detail);setPersonInCharge(detail.request?.assignee_user_id??detail.notetaker_user_id??"");const loadedMinutes={summary:detail.minutes?.summary??"",opening_notes:detail.minutes?.opening_notes??"",general_discussion:markdownToRichText(detail.minutes?.general_discussion??""),conclusion:detail.minutes?.conclusion??"",decisions:detail.minutes?.decisions.map(item=>item.decision_text).join("\n")??"",action_items:detail.minutes?.action_items.map(item=>item.title).join("\n")??""};setMinutes(loadedMinutes);setSavedMinutes(loadedMinutes);return detail;}catch(error){toast.error(getUserFacingApiError(error,"Detail meeting belum dapat dimuat. Muat ulang halaman, lalu coba lagi."));return null;}},[]);
  const load=useCallback(async()=>{setLoading(true);try{const [rows,team,nonMeet]=await Promise.all([requestApi.listMeetings(),requestApi.listTeamMembers(),requestApi.listNonMeetingRequests()]);setMeetings(rows);setMembers(team);setNonMeetingRequests(nonMeet.rows??[]);if(typeof window!=="undefined"){const params=new URLSearchParams(window.location.search);const id=params.get("meeting");const date=params.get("date")||params.get("occurrenceDate");const shouldOpenNotes=params.get("note")==="1"||params.get("openNotes")==="1"||params.get("openNotes")==="true";if(id){const detail=await openMeeting(id,date||undefined);if(detail&&shouldOpenNotes){setNotesOpen(true);}}}}catch(error){toast.error(getUserFacingApiError(error,"Data meeting dan request belum dapat dimuat. Periksa akses, lalu coba lagi."));}finally{setLoading(false);}},[openMeeting]);
  const searchParams = useSearchParams();
  useEffect(() => {
    const requestedTab = searchParams?.get('tab');
    if (requestedTab === 'hr_ops' && hrTier <= 2) setActiveTab('hr_ops');
    else if (requestedTab === 'hr_lead' && hrTier === 1) setActiveTab('hr_lead');
    else if (requestedTab === 'overtime') setActiveTab('overtime');
    else if (requestedTab === 'request') setActiveTab('request');
  }, [searchParams, hrTier]);
  const queryRequestId = searchParams?.get('requestId');
  const queryMeetingId = searchParams?.get('meeting') || searchParams?.get('meetingId');
  const queryMinuteId = searchParams?.get('minuteId') || searchParams?.get('date') || searchParams?.get('occurrenceDate');
  const queryNoteId = searchParams?.get('noteId');
  const shouldOpenNotes = searchParams?.get('note') === '1' || searchParams?.get('openNotes') === '1' || searchParams?.get('openNotes') === 'true' || Boolean(queryNoteId);

  useEffect(() => { void load(); }, [load]);

  async function decideLeaveRequest(request: NonMeetingRequest, decision: 'APPROVE' | 'REJECT') {
    const remarks = leaveRejectionRemarks.trim();
    if (decision === 'REJECT' && !remarks) {
      toast.error('Isi alasan penolakan cuti terlebih dahulu.');
      return;
    }
    setLeaveDecisionBusyId(request.id);
    try {
      await requestApi.decideLeaveRequest(request.id, decision, remarks || undefined);
      toast.success(decision === 'APPROVE' ? 'Pengajuan cuti disetujui.' : 'Pengajuan cuti ditolak. Pemohon sudah diberi notifikasi.');
      setRejectingLeaveId(null);
      setLeaveRejectionRemarks("");
      await load();
    } catch (error) {
      const responseData = (error as { response?: { data?: unknown } })?.response?.data;
      const serverMessage = typeof responseData === 'string' ? responseData : JSON.stringify(responseData ?? '');
      if (/sudah diproses|tidak menunggu HR|sudah disetujui|status.{0,20}APPROVED/i.test(serverMessage)) {
        await load();
        if (/sudah disetujui|status.{0,20}APPROVED/i.test(serverMessage)) {
          toast.success('Pengajuan ini sudah disetujui. Daftar telah diperbarui.');
        } else {
          toast.error('Status pengajuan sudah berubah. Daftar telah dimuat ulang; periksa status terbaru.');
        }
      } else {
        toast.error(getUserFacingApiError(error, 'Keputusan cuti belum tersimpan. Muat ulang daftar dan coba lagi.'));
      }
    } finally {
      setLeaveDecisionBusyId(null);
    }
  }

  async function cancelRequest(request: NonMeetingRequest) {
    if (!await showConfirm(`Batalkan request ${request.request_number}? Request yang sudah disetujui akan menunggu persetujuan HR Tier 1.`)) return;
    const reason = (await showPrompt('Alasan pembatalan (opsional):'))?.trim() || '';
    setCancelActionBusyId(request.id);
    try {
      const result = await requestApi.cancelRequest(request.id, reason);
      toast.success(result?.approval_required ? 'Permintaan pembatalan dikirim dan menunggu persetujuan HR.' : 'Request berhasil dibatalkan.');
      await load();
    } catch (error) {
      toast.error(getUserFacingApiError(error, 'Request belum dapat dibatalkan. Muat ulang daftar dan coba lagi.'));
    } finally { setCancelActionBusyId(null); }
  }

  async function decideCancellation(request: NonMeetingRequest, decision: 'APPROVE' | 'REJECT') {
    setCancelActionBusyId(request.id);
    try {
      await requestApi.decideRequestCancellation(request.id, decision);
      toast.success(decision === 'APPROVE' ? 'Pembatalan disetujui; request dibatalkan.' : 'Pembatalan ditolak; status request dipulihkan.');
      await load();
    } catch (error) {
      toast.error(getUserFacingApiError(error, 'Keputusan pembatalan belum tersimpan. Muat ulang daftar dan coba lagi.'));
    } finally { setCancelActionBusyId(null); }
  }

  useEffect(() => {
    const targetMeeting = queryMeetingId
      ? meetings.find(m => m.id === queryMeetingId)
      : queryRequestId
      ? meetings.find(m => m.id === queryRequestId || m.request_id === queryRequestId || m.request?.id === queryRequestId)
      : null;

    const targetMeetingId = targetMeeting ? targetMeeting.id : (queryMeetingId || null);

    if (targetMeetingId) {
      void openMeeting(targetMeetingId, queryMinuteId || undefined).then(detail => {
        if (detail && shouldOpenNotes) {
          setNotesOpen(true);
        }
      });
    }
  }, [queryRequestId, queryMeetingId, queryMinuteId, queryNoteId, shouldOpenNotes, meetings, openMeeting]);

  async function submitMeeting(event:FormEvent,draft:boolean){event.preventDefault();if(createForm.recurrenceType==="RECURRING"&&(!createForm.recurrenceEndDate||!createForm.recurringDays.length)){toast.error("Pilih tanggal akhir dan minimal satu hari recurring.");return;}setBusy(true);try{const ids=new Set(createForm.participantIds);if(createForm.notetakerId)ids.add(createForm.notetakerId);if(createForm.assigneeId)ids.add(createForm.assigneeId);const venue=createForm.location.trim();const videoMeetingUrl=isVideoMeetingUrl(venue);await requestApi.createMeeting({title:createForm.title,description:createForm.description,start_at:localIso(createForm.date,createForm.startTime),end_at:localIso(createForm.date,createForm.endTime),recurrence_type:createForm.recurrenceType,recurrence_end_at:createForm.recurrenceType==="RECURRING"?localIso(createForm.recurrenceEndDate,"23:59"):undefined,recurrence_days:createForm.recurringDays,location:venue&&!videoMeetingUrl?venue:undefined,meeting_url:videoMeetingUrl?venue:undefined,meeting_type:"INTERNAL",assignee_user_id:createForm.assigneeId||undefined,notetaker_user_id:createForm.notetakerId||undefined,is_draft:draft,tagged_users:Array.from(ids).map(id=>({id,name:members.find(member=>member.id===id)?.name??id})),agenda_items:createForm.agenda.split("\n").map(title=>title.trim()).filter(Boolean).map(title=>({title}))});toast.success(draft?"Draft request berhasil disimpan.":"Meeting berhasil dibuat dan seluruh peserta telah diberi notifikasi.");setCreateOpen(false);setCreateForm(initialCreate);await load();}catch(error){toast.error(getUserFacingApiError(error,"Meeting belum dapat disimpan. Periksa jadwal dan data wajib, lalu coba lagi."));}finally{setBusy(false);}}
  async function reassign(){if(!selected?.request||!personInCharge)return toast.error("Pilih person in charge.");setBusy(true);try{await requestApi.assignRequest(selected.request.id,personInCharge);toast.success("Person in charge diperbarui.");await openMeeting(selected.id);}catch(error){toast.error(getUserFacingApiError(error,"Penanggung jawab belum dapat diperbarui. Periksa role aktif dan status meeting."));}finally{setBusy(false);}}
  const mentionedUserIds=useMemo(()=>{const text=`${minutes.general_discussion} ${minutes.summary} ${minutes.opening_notes}`;const matches=Array.from(text.matchAll(/data-user-id=["']([0-9a-f-]{36})["']/gi)).map(m=>m[1]);return Array.from(new Set(matches));},[minutes.general_discussion,minutes.summary,minutes.opening_notes]);
  const minutesPayload=useMemo(()=>({occurrence_date:selected?.selected_occurrence_date??"",summary:minutes.summary||richTextToPlainText(minutes.general_discussion).split("\n")[0]||"Notulensi meeting",opening_notes:minutes.opening_notes,general_discussion:minutes.general_discussion,conclusion:minutes.conclusion,decisions:minutes.decisions.split("\n").map(text=>text.trim()).filter(Boolean).map(text=>({text})),action_items:minutes.action_items.split("\n").map(title=>title.trim()).filter(Boolean).map(title=>({title})),mentioned_user_ids:mentionedUserIds}),[minutes,selected?.selected_occurrence_date,mentionedUserIds]);
  const hasUnsavedMinutes=useMemo(()=>JSON.stringify(minutes)!==JSON.stringify(savedMinutes),[minutes,savedMinutes]);
  async function saveNotes(publish=false){
    if(!selected)return;
    // Publish flow: save draft first, then publish
    if(publish){
      // Frontend guard: can_publish is computed by backend (draft exists + has edit rights)
      if(!selected.permissions?.can_publish){
        // Edge case: maybe draft was not saved yet — save first, then publish
        if(!selected.minutes||selected.minutes.status==='PUBLISHED'){
          toast.error("Tidak ada draft notulensi yang dapat dipublikasikan.");return;
        }
      }
      setBusy(true);
      try{
        // 1. Always save the latest draft content first
        let detail=await requestApi.saveMinutes(selected.id,minutesPayload);
        if(detail.minutes?.status==='PUBLISHED'){setSelected(detail);toast.error("Notulensi ini sudah dipublikasikan.");return;}
        setSavedMinutes(minutes);
        // 2. Then publish
        detail=await requestApi.publishMinutes(selected.id,detail.selected_occurrence_date,mentionedUserIds);
        setSelected(detail);setNotesOpen(false);
        toast.success("Notulensi dipublikasikan. Seluruh peserta meeting telah diberi notifikasi.");
        await load();
      }catch(err:unknown){
        const msg=getUserFacingApiError(err,"Notulensi belum dapat dipublikasikan. Periksa ringkasan, status meeting, dan hak akses.");
        toast.error(msg.includes('sudah dipublikasikan')?"Notulensi ini sudah dipublikasikan.":msg);
      }finally{setBusy(false);}
      return;
    }
    // Draft save: no publish, no notification
    const isPublishedEdit = selected.minutes?.status === "PUBLISHED" && Boolean(selected.permissions?.can_edit_published_minutes);
    if(!selected.permissions?.can_edit_minutes && !isPublishedEdit){
      toast.error(selected.recurrence_type==="RECURRING"?"Hanya peserta meeting yang dapat mengubah notulensi.":"Hanya notulis yang ditugaskan yang dapat mengubah notulensi.");return;
    }
    setBusy(true);
    try{
      const detail=await requestApi.saveMinutes(selected.id,minutesPayload);
      setSelected(detail);
      setSavedMinutes(minutes);
      toast.success(isPublishedEdit ? "Pembaruan notulensi terpublikasi berhasil disimpan." : "Draft notulensi disimpan. Belum dikirim notifikasi — publikasikan untuk memberi tahu peserta.");
    }catch(error){
      toast.error(getUserFacingApiError(error,"Draft notulensi belum dapat disimpan. Periksa data wajib dan hak akses, lalu coba lagi."));
    }finally{setBusy(false);}
  }
  async function publishMeeting(meetingId:string){
    setBusy(true);
    try{
      const updated=await requestApi.submitDraftMeeting(meetingId);
      setSelected(updated);
      toast.success("Meeting Request berhasil dipublikasikan! Seluruh peserta telah menerima undangan.");
      await load();
    }catch(err:any){
      toast.error(err?.response?.data?.message||"Gagal mempublikasikan meeting draft.");
    }finally{
      setBusy(false);
    }
  }
  async function deleteMeeting(meetingId:string){
    if(!canDeleteMeeting||!await showConfirm('Hapus meeting ini dari daftar?'))return;
    setBusy(true);
    try{
      await requestApi.deleteMeeting(meetingId);
      if(selected?.id===meetingId){setSelected(null);setNotesOpen(false);}
      const url=new URL(window.location.href);
      if(url.searchParams.get('meeting')===meetingId){url.searchParams.delete('meeting');window.history.replaceState(null,'',url);}
      toast.success('Meeting berhasil dihapus.');
      await load();
    }catch(err:any){toast.error(err?.response?.data?.message||'Gagal menghapus meeting.');}
    finally{setBusy(false);}
  }
  async function openNotes(occurrenceDate:string){if(!selected)return;const detail=await openMeeting(selected.id,occurrenceDate);if(detail)setNotesOpen(true);}

  return (
    <div className="flex w-full max-w-full flex-col gap-4 text-[#0F172A]">
      {/* ── Page Header Card ── */}
      <section className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs">
      <div className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-3xs font-extrabold uppercase tracking-widest text-[#163D64] px-2 py-0.5 rounded-md bg-[#E7F2FF]">
              MODUL HR &amp; KOORDINASI
            </span>
          </div>
          <h1 className="mt-1 text-lg sm:text-xl font-black text-[#0F172A] tracking-tight">
            HR — Meeting, Request, Lembur &amp; Payroll
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Kelola agenda rapat rutin, notulensi hasil kesepakatan, cuti/izin, lembur karyawan, dan payroll perusahaan.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {activeTab === 'meeting' && (
            <button
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#163D64] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-all hover:bg-[#203D91] active:scale-95"
            >
              <Plus size={15} strokeWidth={2.5} />
              <span>Meeting Baru</span>
            </button>
          )}
          {activeTab === 'request' && (
            <button
              onClick={() => setRequestModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#2B7A42] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-all hover:bg-[#226135] active:scale-95"
            >
              <Plus size={15} strokeWidth={2.5} />
              <span>Buat Request</span>
            </button>
          )}
        </div>
      </div>

      {/* ── Unified Toolbar (Tabs, Type, Status & Search) ── */}
      <div className="flex flex-col gap-2.5 border-t border-[#E7ECF2] bg-[#FBFCFE] p-3 sm:p-4">
        {/* Top Row: Module Tabs & Search Input */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Main Module Tabs Switcher */}
          <div className="flex max-w-full flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F6FB] border border-[#E2E8F0] text-xs font-bold">
            <button
              onClick={() => setActiveTab('meeting')}
              className={cn(
                "flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-all",
                activeTab === 'meeting'
                  ? "bg-white text-[#163D64] shadow-2xs font-extrabold"
                  : "text-[#64748B] hover:text-[#0F172A]"
              )}
            >
              <Calendar size={14} />
              <span>Meeting</span>
              <span className={cn(
                "px-1.5 py-0.2 rounded-full text-3xs font-extrabold",
                activeTab === 'meeting' ? "bg-[#E7F2FF] text-[#163D64]" : "bg-neutral-200 text-neutral-600"
              )}>
                {meetings.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('request')}
              className={cn(
                "flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-all",
                activeTab === 'request'
                  ? "bg-white text-[#2B7A42] shadow-2xs font-extrabold"
                  : "text-[#64748B] hover:text-[#0F172A]"
              )}
            >
              <ClipboardList size={14} />
              <span>Request</span>
              <span className={cn(
                "px-1.5 py-0.2 rounded-full text-3xs font-extrabold",
                activeTab === 'request' ? "bg-emerald-100 text-[#2B7A42]" : "bg-neutral-200 text-neutral-600"
              )}>
                {nonMeetingRequests.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('overtime')}
              className={cn(
                "flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-all",
                activeTab === 'overtime'
                  ? "bg-white text-[#0876CD] shadow-2xs font-extrabold"
                  : "text-[#64748B] hover:text-[#0F172A]"
              )}
            >
              <Clock size={14} />
              <span>Overtime</span>
            </button>

            {hrTier <= 2 && (
              <button
                onClick={() => setActiveTab('hr_ops')}
                className={cn(
                  "flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-all",
                  activeTab === 'hr_ops'
                    ? "bg-white text-[#0876CD] shadow-2xs font-extrabold"
                    : "text-[#64748B] hover:text-[#0F172A]"
                )}
              >
                <FileSpreadsheet size={14} />
                <span>Operational</span>
              </button>
            )}

            {hrTier === 1 && (
              <button
                onClick={() => setActiveTab('hr_lead')}
                className={cn(
                  "flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-all",
                  activeTab === 'hr_lead'
                    ? "bg-white text-[#163D64] shadow-2xs font-extrabold"
                    : "text-[#64748B] hover:text-[#0F172A]"
                )}
              >
                <ShieldCheck size={14} />
                <span>Manage HR</span>
              </button>
            )}

            {(hrTier <= 2 || isExecutive) && (
              <button
                onClick={() => setActiveTab('hr_recap')}
                className={cn(
                  "flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-all",
                  activeTab === 'hr_recap'
                    ? "bg-white text-[#163D64] shadow-2xs font-extrabold"
                    : "text-[#64748B] hover:text-[#0F172A]"
                )}
              >
                <LayoutGrid size={14} />
                <span>Dashboard HR</span>
              </button>
            )}
          </div>

        </div>

        {/* Bottom Row: Segmented Filters for Meeting */}
        {activeTab === 'meeting' && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F0F0F0] xl:flex-nowrap">
            <div className="relative min-w-[180px] flex-1 xl:max-w-xs"><Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400"/><input type="text" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Cari meeting..." className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-white pl-9 pr-8 text-xs outline-none focus:border-[#163D64]"/>{searchQuery&&<button type="button" onClick={()=>setSearchQuery("")} aria-label="Hapus pencarian" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"><X size={13}/></button>}</div>
            {/* Type Filter */}
            <div className="flex items-center gap-2">
              <span className="text-3xs font-bold text-[#64748B] uppercase tracking-wider hidden sm:inline">Tipe:</span>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F6FB] border border-[#E2E8F0] text-2xs font-bold text-[#64748B]">
                {(['ALL', 'RECURRING', 'NON_RECURRING'] as const).map(t => (
                  <button
                    key={t}
                    onClick={() => setTypeFilter(t)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg transition-all",
                      typeFilter === t ? "bg-white text-[#163D64] shadow-2xs font-extrabold" : "hover:text-[#0F172A]"
                    )}
                  >
                    {t === 'ALL' ? 'Semua Tipe' : t === 'RECURRING' ? 'Recurring' : 'Sekali'}
                  </button>
                ))}
              </div>
            </div>

            {/* Status Filter as Segmented Control */}
            <div className="flex min-w-0 flex-1 items-center justify-end gap-2 overflow-x-auto pb-0.5 sm:pb-0">
              <span className="text-3xs font-bold text-[#64748B] uppercase tracking-wider hidden sm:inline">Status:</span>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F6FB] border border-[#E2E8F0] text-2xs font-bold text-[#64748B]">
                {(['ALL', 'SCHEDULED', 'DRAFT', 'COMPLETED'] as const).map(status => {
                  const count = status === 'ALL' ? meetingCounts.all : status === 'DRAFT' ? meetingCounts.draft : status === 'SCHEDULED' ? meetingCounts.scheduled : meetingCounts.completed;
                  const label = status === 'ALL' ? 'Semua' : status === 'DRAFT' ? 'Draft' : status === 'SCHEDULED' ? 'Terjadwal' : 'Selesai';
                  const isActive = statusFilter === status;
                  return (
                    <button
                      key={status}
                      onClick={() => setStatusFilter(status)}
                      className={cn(
                        "flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all whitespace-nowrap",
                        isActive
                          ? "bg-white text-[#163D64] shadow-2xs font-extrabold"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      )}
                    >
                      <span>{label}</span>
                      <span className={cn(
                        "px-1.5 py-0.2 rounded-full text-3xs font-extrabold",
                        isActive ? "bg-[#E7F2FF] text-[#163D64]" : "bg-neutral-200/80 text-neutral-600"
                      )}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white p-1" role="group" aria-label="Tampilan meeting">
              <button type="button" onClick={() => setMeetingView('cards')} aria-pressed={meetingView==='cards'} title="Tampilan kartu" className={cn("grid h-7 w-8 place-items-center rounded-lg",meetingView==='cards'?"bg-[#E7F2FF] text-[#163D64]":"text-slate-500")}><LayoutGrid size={14}/></button>
              <button type="button" onClick={() => setMeetingView('table')} aria-pressed={meetingView==='table'} title="Tampilan tabel" className={cn("grid h-7 w-8 place-items-center rounded-lg",meetingView==='table'?"bg-[#E7F2FF] text-[#163D64]":"text-slate-500")}><List size={14}/></button>
            </div>
          </div>
        )}

        {/* Bottom Row: Segmented Filters for Request (Leave / Other) */}
        {activeTab === 'request' && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#F0F0F0] pt-2">
            <div className="relative min-w-[180px] flex-1 xl:max-w-[260px]"><Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400"/><input type="text" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Cari request..." className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-white pl-9 pr-8 text-xs outline-none focus:border-[#163D64]"/>{searchQuery&&<button type="button" onClick={()=>setSearchQuery("")} aria-label="Hapus pencarian" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"><X size={13}/></button>}</div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-3xs font-bold text-[#64748B] uppercase tracking-wider hidden sm:inline">Kategori:</span>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F6FB] border border-[#E2E8F0] text-2xs font-bold text-[#64748B]">
                {(['ALL', 'LEAVE', 'OTHER'] as const).map(t => {
                  const count = t === 'ALL' ? nonMeetingCounts.all : t === 'LEAVE' ? nonMeetingCounts.leave : nonMeetingCounts.other;
                  const label = t === 'ALL' ? 'Semua' : t === 'LEAVE' ? 'Cuti / Izin' : 'Other';
                  const isActive = nonMeetingTypeFilter === t;
                  return (
                    <button
                      key={t}
                      onClick={() => setNonMeetingTypeFilter(t)}
                      className={cn(
                        "flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all whitespace-nowrap",
                        isActive
                          ? "bg-white text-[#2B7A42] shadow-2xs font-extrabold"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      )}
                    >
                      <span>{label}</span>
                      <span className={cn(
                        "px-1.5 py-0.2 rounded-full text-3xs font-extrabold",
                        isActive ? "bg-emerald-100 text-[#2B7A42]" : "bg-neutral-200/80 text-neutral-600"
                      )}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <select aria-label="Filter karyawan" value={requestEmployeeFilter} onChange={(event)=>setRequestEmployeeFilter(event.target.value)} className="h-9 min-w-36 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs text-[#334155]"><option value="">Semua karyawan</option>{requestEmployees.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
            <select aria-label="Filter status" value={requestStatusFilter} onChange={(event)=>setRequestStatusFilter(event.target.value)} className="h-9 min-w-32 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs text-[#334155]"><option value="ALL">Semua status</option>{requestStatuses.map((status)=><option key={status} value={status}>{status}</option>)}</select>
            <label className="relative flex items-center gap-1.5 shrink-0"><span className="text-[10px] font-semibold text-slate-500">Bulan</span><CalendarDays size={14} className="pointer-events-none absolute left-11 top-1/2 -translate-y-1/2 text-slate-400"/><input aria-label="Filter bulan pengajuan" type="month" value={requestMonthFilter} onChange={(event)=>setRequestMonthFilter(event.target.value)} className="h-9 w-36 rounded-lg border border-[#E2E8F0] bg-white pl-7 pr-2 text-xs"/></label>
            <label className="flex items-center gap-1.5 shrink-0"><span className="text-[10px] font-semibold text-slate-500">Dari</span><input aria-label="Filter tanggal mulai pengajuan" type="date" value={requestFromDate} onChange={(event)=>setRequestFromDate(event.target.value)} className="h-9 w-34 rounded-lg border border-[#E2E8F0] bg-white px-2 text-xs"/></label>
            <label className="flex items-center gap-1.5 shrink-0"><span className="text-[10px] font-semibold text-slate-500">Sampai</span><input aria-label="Filter tanggal akhir pengajuan" type="date" value={requestToDate} onChange={(event)=>setRequestToDate(event.target.value)} className="h-9 w-34 rounded-lg border border-[#E2E8F0] bg-white px-2 text-xs"/></label>
            {(searchQuery || nonMeetingTypeFilter !== 'ALL' || requestEmployeeFilter || requestStatusFilter !== 'ALL' || requestMonthFilter || requestFromDate || requestToDate) && (
              <button type="button" onClick={() => { setSearchQuery(''); setNonMeetingTypeFilter('ALL'); setRequestEmployeeFilter(''); setRequestStatusFilter('ALL'); setRequestMonthFilter(''); setRequestFromDate(''); setRequestToDate(''); setRequestPage(1); }} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">Reset</button>
            )}
            <div className="ml-auto shrink-0 whitespace-nowrap text-3xs text-[#64748B]">Total <strong>{filteredNonMeeting.length}</strong></div>
          </div>
        )}
      </div>
      </section>

      {/* ── Meeting Tab Content ── */}
      {activeTab === 'meeting' && (
        <div className={meetingView === 'cards' ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-3.5" : "block overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white"}>
          {loading && [1, 2, 3, 4, 5, 6].map(item => (
            <div key={item} className="h-44 rounded-[20px] bg-white border border-[#E2E8F0] animate-pulse p-4.5" />
          ))}

          {!loading && filteredMeetings.length === 0 && (
            <div className="col-span-full rounded-[20px] bg-white border border-[#E2E8F0] p-12 text-center text-xs text-[#64748B]">
              Tidak ada agenda meeting yang sesuai dengan filter atau kata kunci pencarian.
            </div>
          )}

          {meetingView === 'table' && !loading && filteredMeetings.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Meeting</th><th className="px-4 py-3">Jenis</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Tanggal</th><th className="px-4 py-3">Aksi</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{filteredMeetings.map((row) => { const isDraft = row.status === "DRAFT" || row.request?.status === "DRAFT"; const isCompleted = row.status === "COMPLETED"; const isRecurring = row.recurrence_type === "RECURRING"; const venueValues = [row.location, row.meeting_url].filter(Boolean) as string[]; const joinUrl = row.meeting_url || (row.location && !isHttpUrl(row.location) ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.location)}` : row.location); return <tr key={row.id} className="hover:bg-slate-50/70"><td className="max-w-[360px] px-4 py-3"><button type="button" onClick={() => void openMeeting(row.id)} className="text-left"><span className="block font-semibold text-slate-900">{row.request?.title || "Tanpa Judul"}</span><span className="mt-0.5 block truncate text-slate-500">{row.request?.description || "Tanpa deskripsi"}</span></button></td><td className="px-4 py-3">{isRecurring ? "Recurring" : "Sekali"}</td><td className="px-4 py-3">{isDraft ? "Draft" : isCompleted ? "Selesai" : "Terjadwal"}</td><td className="whitespace-nowrap px-4 py-3 text-slate-600">{displayDate(row.start_at)}</td><td className="whitespace-nowrap px-4 py-3"><div className="flex items-center gap-2">{canDeleteMeeting&&<button type="button" title="Hapus meeting" aria-label="Hapus meeting" onClick={() => void deleteMeeting(row.id)} className="grid h-8 w-8 place-items-center rounded-lg border border-red-200 text-red-700"><Trash2 size={14}/></button>}{!isDraft&&venueValues.length>0&&<a href={joinUrl || "#"} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 font-semibold text-[#163D64]"><Video size={13}/>Bergabung</a>}<button type="button" onClick={() => void openMeeting(row.id)} className="font-semibold text-[#163D64]">Detail →</button></div></td></tr>; })}</tbody>
              </table>
            </div>
          )}

          {meetingView === 'cards' && filteredMeetings.map(row => {
            const isDraft = row.status === "DRAFT" || row.request?.status === "DRAFT";
            const isCompleted = row.status === "COMPLETED";
            const isRecurring = row.recurrence_type === "RECURRING";
            const venueValues = [row.location, row.meeting_url].filter(Boolean) as string[];

            return (
              <div
                key={row.id}
                onClick={() => void openMeeting(row.id)}
                className="group relative min-w-0 flex flex-col justify-between p-4.5 rounded-[20px] bg-white border border-[#E2E8F0] hover:border-[#163D64]/60 hover:shadow-card-md hover:-translate-y-0.5 transition-all duration-150 cursor-pointer shadow-2xs gap-3"
              >
                <div className="space-y-2.5">
                  {/* Card Top: Icon Box + Identifier + Status Badge */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={cn(
                        "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border",
                        isRecurring
                          ? "bg-[#E7F2FF] border-[#E2E8F0] text-[#163D64]"
                          : "bg-[#F4F6FB] border-[#E2E8F0] text-[#64748B]"
                      )}>
                        {isRecurring ? <Repeat size={16} /> : <Calendar size={16} />}
                      </div>
                      <div className="min-w-0">
                        <span className="text-3xs font-mono font-bold text-[#64748B] uppercase block tracking-wider truncate">
                          {row.request?.request_number || `REQ-${row.id.slice(0, 6)}`}
                        </span>
                        <span className={cn(
                          "inline-block px-1.5 py-0.2 rounded text-[10px] font-extrabold uppercase",
                          isRecurring ? "bg-[#E7F2FF] text-[#163D64]" : "bg-neutral-100 text-neutral-600"
                        )}>
                          {isRecurring ? "Recurring" : "Sekali"}
                        </span>
                      </div>
                    </div>
                    {isDraft ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[9px] font-extrabold uppercase text-amber-800"><Clock3 size={11}/>Draft</span>
                    ) : isCompleted ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[9px] font-extrabold uppercase text-emerald-800"><CheckCircle2 size={11}/>Selesai</span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#163D64]/30 bg-[#E7F2FF] px-2.5 py-1 text-[9px] font-extrabold uppercase text-[#163D64]"><Check size={11}/>Terjadwal</span>
                    )}
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h4 className="text-sm font-bold leading-snug text-[#0F172A] transition-colors line-clamp-2 group-hover:text-[#163D64]">
                      {row.request?.title || "Tanpa Judul"}
                    </h4>
                    <p className="mt-1 text-xs text-[#64748B] line-clamp-2 leading-relaxed min-h-[34px]">
                      {row.request?.description || "Tanpa deskripsi"}
                    </p>
                    <div className="mt-2 flex items-center gap-1.5 text-[10px] font-medium text-[#64748B]"><Clock3 size={12} className="text-[#163D64]"/><span>{displayDate(row.start_at)}</span></div>
                  </div>

                </div>

                {/* Footer actions: Hapus, Bergabung, Detail */}
                <div className="border-t border-[#F0F0F0] pt-2.5 flex items-center justify-end gap-2 text-2xs">
                  <div className="flex flex-wrap items-center gap-2">
                  {canDeleteMeeting && <button type="button" disabled={busy} onClick={event => { event.stopPropagation(); void deleteMeeting(row.id); }} aria-label={`Hapus meeting ${row.request?.title ?? ""}`} title="Hapus" className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50"><Trash2 size={14} /></button>}
                  {!isDraft && venueValues.length > 0 && <a href={row.meeting_url || (row.location && !isHttpUrl(row.location) ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.location)}` : row.location || "#")} target="_blank" rel="noreferrer" onClick={event => event.stopPropagation()} className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 text-2xs font-bold text-[#163D64]"><Video size={13}/>Bergabung</a>}
                  {isDraft ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void publishMeeting(row.id);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#163D64] hover:bg-[#203D91] text-white text-2xs font-extrabold shadow-2xs hover:shadow-xs active:scale-95 transition-all"
                    >
                      <Send size={11} />
                      <span>Publikasikan</span>
                    </button>
                  ) : (
                    <button type="button" onClick={event => { event.stopPropagation(); void openMeeting(row.id); }} className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg px-2 text-2xs font-bold text-[#163D64] hover:bg-[#E7F2FF] transition-colors">
                      Detail <ArrowRight size={12} />
                    </button>
                  )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Request Izin / Cuti Tab Content ── */}
      {activeTab === 'request' && (
        <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div><h2 className="text-sm font-bold text-[#163D64]">Daftar Pengajuan Cuti &amp; Request</h2><p className="mt-0.5 text-[11px] text-slate-500">Periksa pemohon, tanggal, lampiran, status, dan keputusan.</p></div>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{filteredNonMeeting.length} data</span>
          </div>
          {loading ? <div className="p-12 text-center text-xs text-slate-500">Memuat daftar pengajuan…</div> : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-3">Nomor / Jenis</th><th className="px-3 py-3">Pemohon / Detail</th><th className="px-3 py-3">Tanggal Cuti</th><th className="px-3 py-3">Tgl Pengajuan</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">PIC</th><th className="px-3 py-3 text-right">Aksi</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedNonMeeting.map((req) => {
                    const isLeave = req.request_type === 'LEAVE';
                    const awaitingHr = isLeave && ['PENDING_HR', 'REGISTERED'].includes(req.status);
                    const approved = ['APPROVED', 'COMPLETED'].includes(req.status);
                    const cancellationPending = req.status === 'CANCELLATION_PENDING';
                    const requesterCanCancel = req.created_by_id === user?.id && ['PENDING_HR', 'REGISTERED', 'APPROVED', 'COMPLETED', 'IN_PROGRESS', 'DISBURSED'].includes(req.status);
                    return <tr key={req.id} className="align-top hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-3"><div className="font-mono font-bold text-[#163D64]">#{req.request_number}</div><span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[9px] font-bold ${isLeave?'bg-amber-100 text-amber-800':'bg-emerald-100 text-emerald-800'}`}>{isLeave?'CUTI / IZIN':'REQUEST LAIN'}</span></td>
                      <td className="min-w-[180px] max-w-[300px] px-3 py-3"><div className="font-semibold text-slate-900">{req.requester_user?.name || 'Karyawan'} · {req.title}</div><p className="mt-1 whitespace-normal text-slate-600">{req.description || 'Tanpa deskripsi'}</p>{isLeave&&req.attachment_url&&<RequestAttachmentPreview attachmentUrl={req.attachment_url} forHr={hrTier<=2}/>}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-700">{isLeave&&req.start_at&&req.end_at?<><div className="font-semibold">{displayDateOnly(req.start_at)}</div><div className="mt-1 text-slate-500">s/d {displayDateOnly(req.end_at)}</div></>:<span className="text-slate-400">—</span>}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-600">{req.created_at?new Date(req.created_at).toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}):'—'}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold ${cancellationPending?'bg-amber-50 text-amber-800':approved?'bg-emerald-50 text-emerald-800':req.status==='REJECTED'?'bg-red-50 text-red-700':awaitingHr?'bg-amber-50 text-amber-800':'bg-slate-100 text-slate-700'}`}>
                            {isLeave && !awaitingHr && <Lock size={10} />}
                            {cancellationPending?'MENUNGGU ACC PEMBATALAN':awaitingHr?'BELUM DIVERIFIKASI':req.status==='APPROVED'?'DISETUJUI':req.status==='REJECTED'?'DITOLAK':req.status}
                          </span>
                          {isLeave && req.created_by_id === user?.id && (
                            awaitingHr
                              ? <span className="text-[10px] font-semibold text-[#0876CD]">Masih bisa diedit</span>
                              : <span className="inline-flex items-center gap-1 text-[10px] text-slate-500"><Lock size={9}/>Terkunci (sudah diproses)</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-600">{req.assignee_user?.name||'—'}</td>
                      <td className="px-3 py-3"><div className="flex flex-wrap justify-end gap-1.5">
                        {isLeave && req.created_by_id === user?.id && (
                          awaitingHr ? (
                            <button type="button" onClick={()=>setEditingLeave(req)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 font-semibold text-[#0876CD] hover:bg-sky-100"><Pencil size={13}/>Edit</button>
                          ) : (
                            <span title="Pengajuan cuti sudah diverifikasi/diproses dan tidak dapat diubah" className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-500"><Lock size={12}/>Terkunci</span>
                          )
                        )}
                        {(hrTier===1||isExecutive)&&awaitingHr&&req.created_by_id!==user?.id&&<>
                          {rejectingLeaveId===req.id?<div className="flex w-full flex-wrap justify-end gap-1.5"><input value={leaveRejectionRemarks} onChange={(event)=>setLeaveRejectionRemarks(event.target.value)} placeholder="Alasan penolakan wajib" aria-label="Alasan penolakan cuti" className="h-8 min-w-40 flex-1 rounded-lg border border-red-200 px-2" disabled={leaveDecisionBusyId===req.id}/><button type="button" onClick={()=>void decideLeaveRequest(req,'REJECT')} disabled={leaveDecisionBusyId===req.id||!leaveRejectionRemarks.trim()} className="h-8 rounded-lg bg-red-600 px-2.5 font-bold text-white disabled:opacity-50">{leaveDecisionBusyId===req.id?'…':'Konfirmasi Tolak'}</button><button type="button" onClick={()=>{setRejectingLeaveId(null);setLeaveRejectionRemarks('');}} className="h-8 rounded-lg border border-slate-200 px-2">Batal</button></div>:<><button type="button" onClick={()=>{setRejectingLeaveId(req.id);setLeaveRejectionRemarks('');}} className="h-8 rounded-lg border border-red-200 px-2.5 font-bold text-red-700">Tolak</button><button type="button" onClick={()=>void decideLeaveRequest(req,'APPROVE')} disabled={leaveDecisionBusyId===req.id} className="h-8 rounded-lg bg-emerald-600 px-2.5 font-bold text-white disabled:opacity-50">{leaveDecisionBusyId===req.id?'Menyimpan…':'ACC Cuti'}</button></>}
                        </>}
                        {hrTier===1&&cancellationPending&&<><button type="button" onClick={()=>void decideCancellation(req,'REJECT')} disabled={cancelActionBusyId===req.id} className="h-8 rounded-lg border border-red-200 px-2.5 font-bold text-red-700 disabled:opacity-50">Tolak Batal</button><button type="button" onClick={()=>void decideCancellation(req,'APPROVE')} disabled={cancelActionBusyId===req.id} className="h-8 rounded-lg bg-emerald-600 px-2.5 font-bold text-white disabled:opacity-50">ACC Batal</button></>}
                        {requesterCanCancel&&<button type="button" onClick={()=>void cancelRequest(req)} disabled={cancelActionBusyId===req.id} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 px-2.5 font-semibold text-red-700 disabled:opacity-50"><X size={13}/>{cancelActionBusyId===req.id?'Memproses…':'Batalkan'}</button>}
                        {isLeave&&req.attachment_url&&hrTier>2&&<span className="text-[10px] text-slate-400">Lampiran</span>}
                      </div></td>
                    </tr>;
                  })}
                  {pagedNonMeeting.length===0&&<tr><td colSpan={7} className="px-4 py-12 text-center text-slate-500">Tidak ada pengajuan yang cocok dengan filter.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-600">
            <div className="flex items-center gap-3"><span>Menampilkan {filteredNonMeeting.length?(safeRequestPage-1)*requestPageSize+1:0}–{Math.min(safeRequestPage*requestPageSize,filteredNonMeeting.length)} dari {filteredNonMeeting.length}</span><label className="flex items-center gap-1.5">Baris<select value={requestPageSize} onChange={(event)=>{setRequestPageSize(Number(event.target.value));setRequestPage(1);}} className="h-8 rounded-lg border border-slate-200 bg-white px-2"><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label></div>
            <div className="flex items-center gap-1"><button type="button" aria-label="Halaman sebelumnya" disabled={safeRequestPage<=1} onClick={()=>setRequestPage((value)=>Math.max(1,value-1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={15}/></button><span className="min-w-20 text-center">Halaman {safeRequestPage} / {requestMaxPage}</span><button type="button" aria-label="Halaman berikutnya" disabled={safeRequestPage>=requestMaxPage} onClick={()=>setRequestPage((value)=>Math.min(requestMaxPage,value+1))} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={15}/></button></div>
          </div>
        </div>
      )}

      {activeTab === 'hr_recap' && (hrTier <= 2 || isExecutive) && <HrRecapDashboard />}
      {activeTab === 'overtime' && isExecutive && <HrLeadOvertimeInbox />}
{(activeTab === 'overtime' || (activeTab === 'hr_ops' && hrTier <= 2) || (activeTab === 'hr_lead' && hrTier === 1)) && (
        <HrPayrollTabs
          section={activeTab === 'overtime' ? 'overtime' : activeTab === 'hr_ops' ? 'ops' : 'lead'}
          hrTier={hrTier}
          financeTier={financeTier}
          companyHasFinance={companyHasFinance}
        />
      )}

      {createOpen && <CreateRequestModal form={createForm} setForm={setCreateForm} members={members} busy={busy} onClose={() => setCreateOpen(false)} onSubmit={submitMeeting} />}
      {requestModalOpen && <NewNonMeetingRequestModal members={members} busy={busy} onClose={() => setRequestModalOpen(false)} onSuccess={() => { setRequestModalOpen(false); void load(); }} />}
      {editingLeave && <EditLeaveModal request={editingLeave} onClose={() => setEditingLeave(null)} onSuccess={() => { setEditingLeave(null); void load(); }} />}
      {selected && !notesOpen && !editingMeeting && <MeetingDetailModal detail={selected} members={members} personInCharge={personInCharge} setPersonInCharge={setPersonInCharge} busy={busy} onClose={() => setSelected(null)} onReassign={reassign} onNotes={date => void openNotes(date)} onPublishMeeting={() => void publishMeeting(selected.id)} canDeleteMeeting={canDeleteMeeting} canEditMeeting={canDeleteMeeting} onEditMeeting={() => setEditingMeeting(selected)} onDeleteMeeting={() => void deleteMeeting(selected.id)} />}
      {editingMeeting && <EditMeetingModal detail={editingMeeting} busy={busy} onClose={() => setEditingMeeting(null)} onSaved={(updated) => { setEditingMeeting(null); setSelected(updated); void load(); }} />}
      {selected && notesOpen && <NotesModal detail={selected} members={members} minutes={minutes} setMinutes={setMinutes} busy={busy} onClose={() => {if(busy){toast.error("Tunggu proses simpan selesai sebelum menutup notulensi.");return;}if(hasUnsavedMinutes){toast.error("Simpan draft notulensi terlebih dahulu sebelum menutup.");return;}setNotesOpen(false);}} onSave={saveNotes} />}
    </div>
  );
}

function ModalBackdrop({children,wide=false}:{children:React.ReactNode;wide?:boolean}){return <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-[#0F172A]/30 p-3 backdrop-blur-[1px] sm:p-5"><div className={`max-h-[calc(100dvh-2rem)] w-full overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl bg-white shadow-2xl [scrollbar-gutter:stable] sm:max-h-[calc(100dvh-2.5rem)] sm:w-[80vw] ${wide?"max-w-[928px]":"max-w-[784px]"}`}>{children}</div></div>;}

function CreateRequestModal({form,setForm,members,busy,onClose,onSubmit}:{form:CreateForm;setForm:(form:CreateForm)=>void;members:Member[];busy:boolean;onClose:()=>void;onSubmit:(event:FormEvent,draft:boolean)=>void}){const toggleDay=(day:number)=>setForm({...form,recurringDays:form.recurringDays.includes(day)?form.recurringDays.filter(item=>item!==day):[...form.recurringDays,day]});return <ModalBackdrop wide><form onSubmit={event=>{const submitter=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;onSubmit(event,submitter?.value==="draft");}} className="grid min-h-[520px] gap-6 p-6 sm:p-8 lg:grid-cols-[2fr_1fr]">
  <section><button type="button" onClick={onClose} className="mb-6 inline-flex items-center gap-3 text-lg font-extrabold text-[#0876CD]"><ArrowLeft size={18}/> New Meeting Request</button><div className="grid gap-4 md:grid-cols-3"><SelectField label="Meeting Type" value={form.recurrenceType} onChange={value=>setForm({...form,recurrenceType:value as CreateForm["recurrenceType"],recurringDays:value==="RECURRING"?(form.recurringDays.length?form.recurringDays:[1,2,3,4,5]):form.recurringDays})}><option value="RECURRING">Recurring</option><option value="NON_RECURRING">Non-Recurring</option></SelectField><Field label="Start Time" type="time" required value={form.startTime} onChange={value=>setForm({...form,startTime:value})}/><Field label="End Time" type="time" required value={form.endTime} onChange={value=>setForm({...form,endTime:value})}/></div><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label={form.recurrenceType==="RECURRING"?"Schedule Start":"Meeting Date"} type="date" required value={form.date} onChange={value=>setForm({...form,date:value,recurrenceEndDate:form.recurrenceEndDate||value})}/>{form.recurrenceType==="RECURRING"&&<Field label="Schedule End" type="date" required value={form.recurrenceEndDate} onChange={value=>setForm({...form,recurrenceEndDate:value})}/>}</div>{form.recurrenceType==="RECURRING"&&<div className="mt-4 rounded-2xl border border-[#CFE0F5] bg-[#F5FAFF] p-3.5"><p className="text-sm font-bold text-[#0876CD]">Repeating days</p><p className="mt-1 text-xs text-[#6B7280]">Default Senin–Jumat. Sabtu/Minggu hanya aktif jika dipilih secara khusus.</p><div className="mt-3 flex flex-wrap gap-2">{weekDays.map(day=><button key={day.value} type="button" aria-pressed={form.recurringDays.includes(day.value)} onClick={()=>toggleDay(day.value)} className={`h-9 min-w-11 rounded-xl border px-3 text-xs font-bold transition ${form.recurringDays.includes(day.value)?"border-[#0876CD] bg-[#0876CD] text-white":"border-[#C9D2E8] bg-white text-[#64748B]"}`}>{day.label}</button>)}</div></div>}<div className="mt-4"><Field label="Lokasi / tautan meeting (opsional)" value={form.location} placeholder="Alamat, Google Maps, Meet, Zoom, atau Teams" onChange={value=>setForm({...form,location:value})}/><p className="mt-1 text-[10px] font-normal text-[#6B7280]">Isi alamat atau satu tautan lokasi / meeting.</p></div><div className="mt-6 space-y-4"><Field label="Ticket Title" required value={form.title} onChange={value=>setForm({...form,title:value})}/><TextArea label="Request Details" rows={6} value={form.description} onChange={value=>setForm({...form,description:value})}/><TextArea label="Agenda — one item per line" rows={3} value={form.agenda} onChange={value=>setForm({...form,agenda:value})}/></div></section>
  <aside className="flex flex-col"><div className="space-y-7">{form.recurrenceType!=="RECURRING"?(<><SelectField icon={<UserCircle2 size={22}/>} label="Assign team (Opsional)" value={form.assigneeId} onChange={value=>setForm({...form,assigneeId:value})}><option value="">Pilih Staff (Opsional)</option>{members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}</SelectField><SelectField icon={<FileText size={22}/>} label="Notulis (Opsional)" value={form.notetakerId} onChange={value=>setForm({...form,notetakerId:value})}><option value="">Tanpa notulis khusus</option>{members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}</SelectField></>):(<div className="rounded-2xl border border-[#CFE0F5] bg-[#F5FAFF] p-4 text-xs text-[#0876CD]"><p className="font-extrabold uppercase tracking-wider">Recurring Meeting</p><p className="mt-1 leading-5 text-[#556987]">Notulensi dicatat per tanggal meeting.</p></div>)}<InvitePeoplePicker members={members} selectedIds={form.participantIds} onChange={participantIds=>setForm({...form,participantIds})}/></div><div className="mt-auto space-y-3 pt-10"><button type="submit" name="submit_intent" value="send" disabled={busy} className="flex h-12 w-full items-center justify-center gap-3 rounded-xl bg-[#0876CD] font-bold text-white disabled:opacity-50">Buat Meeting <ArrowRight size={18}/></button><button type="submit" name="submit_intent" value="draft" disabled={busy} className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border-2 border-[#3154C7] font-bold text-[#0876CD] disabled:opacity-50">Simpan Request <FileDown size={18}/></button></div></aside>
</form></ModalBackdrop>;}

function MeetingDetailModal({detail,members,personInCharge,setPersonInCharge,busy,onClose,onReassign,onNotes,onPublishMeeting,canDeleteMeeting,canEditMeeting,onEditMeeting,onDeleteMeeting}:{detail:MeetingDetail;members:Member[];personInCharge:string;setPersonInCharge:(id:string)=>void;busy:boolean;onClose:()=>void;onReassign:()=>void;onNotes:(date:string)=>void;onPublishMeeting:()=>void;canDeleteMeeting:boolean;canEditMeeting:boolean;onEditMeeting:()=>void;onDeleteMeeting:()=>void}){
  const hasMinutes=Boolean(detail.minutes);
  const published=detail.minutes?.status==="PUBLISHED";
  const isDraft=detail.minutes?.status!=null&&!published;
  const isMeetingDraft=detail.status==="DRAFT"||detail.request?.status==="DRAFT";
  const canEditMinutes=detail.permissions?.can_edit_minutes??false;
  const canEditPublished=detail.permissions?.can_edit_published_minutes??false;
  const canPublish=detail.permissions?.can_publish??false;
  // For non-recurring: user can open notes if it's published (read) or has edit rights
  const canOpenMinutes=published||canEditMinutes;
  const notetaker=detail.notetaker??detail.participants.find(item=>item.user_id===detail.notetaker_user_id)?.user??null;
  const notetakerName=notetaker?.full_name??notetaker?.email??"Belum ditentukan";
  const venueValues=[detail.location,detail.meeting_url].filter(Boolean) as string[];
  // Label for the non-recurring notes button
  const notesLabel=published?(canEditPublished?"Edit Notulensi (Admin)":"Lihat Notulensi"):isDraft?(canPublish?"Edit & Publikasikan":"Edit Draft"):canEditMinutes?"Buat Notulensi":"Khusus Notulis";
  return <ModalBackdrop><div>
    <header className="flex items-center justify-between rounded-t-[24px] bg-[#E7F2FF] px-6 py-5 sm:px-8"><div><p className="text-xs font-bold uppercase tracking-[.14em] text-[#5670B9]">Meeting Request</p><h2 className="mt-1 text-xl font-extrabold text-[#0876CD]">Scheduled Meeting</h2></div><button onClick={onClose} aria-label="Tutup detail meeting" className="grid h-10 w-10 place-items-center rounded-full text-[#0876CD] transition hover:bg-white"><X size={23}/></button></header>
    <div className="p-6 sm:p-8"><div className="flex flex-wrap items-center justify-between gap-3"><span className="rounded-lg bg-[#0876CD] px-4 py-2 text-xs font-bold tracking-wide text-white">MEETING</span><span className={`rounded-lg px-4 py-2 text-xs font-bold ${isMeetingDraft?"border border-[#F5C842] bg-[#FFF5D9] text-[#8A6100]":"bg-[#E7F2FF] text-[#0876CD]"}`}>{detail.status}</span></div>
      {isMeetingDraft&&<div className="mt-5 flex flex-col gap-3 rounded-2xl border border-[#F5C842] bg-[#FFF9E6] p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-extrabold uppercase tracking-wide text-[#8A6100]">Meeting ini masih berstatus DRAFT</p><p className="mt-1 text-xs text-[#7A5C00]">Meeting belum aktif dan undangan belum dikirim ke peserta. Klik tombol di samping untuk mempublikasikan meeting ini.</p></div><button disabled={busy} onClick={onPublishMeeting} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0876CD] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#203D91] disabled:opacity-50 shadow-sm"><Send size={15}/> Publikasikan Meeting</button></div>}
      <h3 className="mt-6 text-2xl font-extrabold text-[#0876CD]">{detail.request?.title}</h3><p className="mt-2 text-sm leading-6 text-[#64748B]">{detail.request?.description||"Tanpa deskripsi"}</p>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-[#64748B]"><span className="flex items-center gap-2"><Clock3 size={17}/>{displayDate(detail.start_at)}{detail.recurrence_type==="RECURRING"&&detail.recurrence_end_at?` – ${displayOccurrenceDate(detail.recurrence_end_at.slice(0,10))}`:""}</span></div>
      {detail.crm_opportunity&&<div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3"><div className="text-xs text-blue-900"><span className="font-bold">Terkait Opportunity CRM:</span> {detail.crm_opportunity.opportunity_name}</div><a href="/crm?tab=deals" className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100">Buka CRM</a></div>}
      {detail.recurrence_type!=="RECURRING"&&<div className="mt-7 rounded-2xl border border-[#E5E5E5] p-5"><label className="block text-xs font-extrabold tracking-wide text-[#0876CD]">PERSON IN CHARGE<div className="mt-2 flex flex-col gap-3 sm:flex-row"><select value={personInCharge} onChange={event=>setPersonInCharge(event.target.value)} className="h-11 min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm outline-none focus:border-[#0876CD]"><option value="">Pilih staff</option>{members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}</select><button disabled={busy||!personInCharge} onClick={onReassign} className="h-11 rounded-xl bg-[#0876CD] px-6 text-sm font-bold text-white transition hover:bg-[#203D91] disabled:opacity-50">Reassign</button></div></label></div>}
      <section className="mt-4 flex flex-col gap-3 rounded-2xl border border-[#CFE0F5] bg-[#F5FAFF] p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-extrabold tracking-wide text-[#0876CD]">NOTULENSI MEETING</p><p className="mt-1 text-xs text-[#6B7280]">{detail.recurrence_type==="RECURRING"?"Notulensi dicatat per tanggal meeting.":"Notulensi meeting."}</p></div>{detail.recurrence_type==="RECURRING"?(<div className="inline-flex items-center gap-2 self-start rounded-xl bg-white px-3 py-2 text-xs font-bold text-[#0876CD] shadow-sm sm:self-auto"><FileText size={17}/><span>Per tanggal</span></div>):(<div className="inline-flex items-center gap-2 self-start rounded-xl bg-white px-3 py-2 text-sm font-bold text-[#0876CD] shadow-sm sm:self-auto"><FileText size={17}/><span>{notetakerName}</span>{canEditMinutes&&<span className="rounded-md bg-[#0876CD] px-2 py-0.5 text-[10px] text-white">ANDA</span>}</div>)}</section>
      <div className="mt-5 grid gap-4 md:grid-cols-2"><section className="rounded-2xl border border-[#E5E5E5] p-4"><p className="text-xs font-extrabold tracking-wide text-[#2949B2]">INVITED PEOPLE</p><div className="mt-3 flex flex-wrap gap-2">{detail.participants.filter(item=>item.participant_role!=="ORGANIZER").map(item=><span key={item.id} className="inline-flex items-center gap-2 rounded-lg bg-[#E7F2FF] px-3 py-2 text-xs font-bold text-[#2949B2]"><UserCircle2 size={17}/>{item.user?.full_name??item.user?.email??item.external_name??item.external_email??"Team member"}</span>)}</div></section>{venueValues.length>0&&<section className="rounded-2xl border border-[#E5E5E5] p-4"><p className="text-xs font-extrabold tracking-wide text-[#2949B2]">LOKASI / TAUTAN MEETING</p><div className="mt-3 flex flex-col gap-2">{venueValues.map((value,index)=>isHttpUrl(value)?<a key={index} href={value} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 text-xs font-semibold text-[#163D64] hover:bg-[#E7F2FF] break-all"><Link2 size={15} className="shrink-0"/>{value}</a>:<span key={index} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 text-xs text-[#64748B]"><MapPin size={15} className="shrink-0"/>{value}</span>)}</div></section>}</div>
      {detail.recurrence_type==="RECURRING"&&<section className="mt-5 overflow-hidden rounded-2xl border border-[#DDE5F1]"><div className="flex items-center justify-between bg-[#F5FAFF] px-5 py-4"><div><p className="text-sm font-extrabold text-[#0876CD]">Notes</p><p className="mt-1 text-xs text-[#6B7280]">Satu notulensi untuk setiap tanggal meeting</p></div><span className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#0876CD]">Terbaru</span></div><div className="max-h-72 divide-y divide-[#EDF0F4] overflow-y-auto">{detail.notes.map(note=>{const notePublished=note.status==="COMPLETED";const noteDraft=note.status==="DRAFT";const canOpen=notePublished||canEditMinutes;const label=note.status==="NOT_CREATED"?"Belum dibuat":noteDraft?"Draft":"Dipublikasikan";return <div key={note.occurrence_date} className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${note.is_today?"bg-[#F0F7FF]/70":""}`}><div className="flex items-center gap-3"><span className={`grid h-9 w-9 place-items-center rounded-xl ${notePublished?"bg-[#E6F8EE] text-[#147A43]":noteDraft?"bg-[#FFF5D9] text-[#8A6100]":"bg-[#F1F3F7] text-[#6B7280]"}`}>{notePublished?<Check size={17}/>:<FileText size={17}/>}</span><div><div className="flex items-center gap-2"><p className="text-sm font-bold text-[#243B7A]">{displayOccurrenceDate(note.occurrence_date)}</p>{note.is_today&&<span className="rounded-md bg-[#0876CD] px-2 py-0.5 text-[10px] font-bold text-white tracking-wide">Hari Ini</span>}</div><p className="mt-0.5 text-xs text-[#6B7280]">{label}</p></div></div><button disabled={!canOpen} onClick={()=>onNotes(note.occurrence_date)} className={`h-9 rounded-xl border px-4 text-xs font-bold transition disabled:cursor-not-allowed disabled:border-[#E2E8F0] disabled:text-[#9CA3AF] ${notePublished?"border-[#147A43] text-[#147A43] hover:bg-[#E6F8EE]":noteDraft?"border-[#8A6100] bg-[#FFF5D9] text-[#8A6100] hover:bg-[#FFE9A0]":"border-[#0876CD] text-[#0876CD] hover:bg-[#E7F2FF]"}`}>{notePublished?(canEditPublished?"Edit (Admin)":"Lihat"):noteDraft?"Edit Draft":"Buat"}</button></div>})}</div></section>}
      <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between"><button onClick={onClose} className="h-11 rounded-xl px-5 text-sm font-semibold text-[#64748B] transition hover:bg-[#F4F4F4]">Tutup</button><div className="flex flex-wrap items-center gap-3">{canEditMeeting&&<button type="button" title="Edit Meeting" aria-label="Edit Meeting" disabled={busy} onClick={onEditMeeting} className="grid h-11 w-11 place-items-center rounded-xl border border-[#0876CD]/30 bg-[#E7F2FF] text-[#0876CD] hover:bg-[#D5E8FF] disabled:opacity-50"><Pencil size={18}/></button>}{canDeleteMeeting&&<button type="button" disabled={busy} onClick={onDeleteMeeting} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 text-sm font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"><Trash2 size={17}/>Hapus Meeting</button>}{isMeetingDraft&&<button disabled={busy} onClick={onPublishMeeting} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0876CD] px-6 text-sm font-bold text-white transition hover:bg-[#203D91] disabled:opacity-50 shadow-sm"><Send size={18}/> Kirim / Publikasikan Meeting</button>}{detail.recurrence_type!=="RECURRING"&&<div className="text-right">{!canOpenMinutes&&<p className="mb-2 text-xs text-[#6B7280]">Hanya {notetakerName} yang dapat membuka editor notulensi.</p>}{isDraft&&canEditMinutes&&!published&&<p className="mb-2 text-xs font-semibold text-[#8A6100]">Draft tersimpan — belum dipublikasikan. Peserta belum mendapat notifikasi.</p>}<button disabled={!canOpenMinutes} onClick={()=>onNotes(detail.selected_occurrence_date)} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0876CD] px-6 text-sm font-bold text-white transition hover:bg-[#203D91] disabled:cursor-not-allowed disabled:bg-[#AAB8DF]"><FileText size={18}/>{notesLabel}</button></div>}</div></div>
    </div>
  </div></ModalBackdrop>;
}

const richTextTags=new Set(["B","STRONG","I","EM","S","STRIKE","BR","DIV","P","UL","OL","LI","SPAN"]);
function sanitizeRichText(value:string){
  if(typeof window==="undefined")return value;
  const template=document.createElement("template");
  template.innerHTML=value;
  template.content.querySelectorAll("script,style,iframe,object,embed").forEach(node=>node.remove());
  Array.from(template.content.querySelectorAll("*")).reverse().forEach(element=>{
    if(richTextTags.has(element.tagName)){
      if(element.tagName==="SPAN" && element.hasAttribute("data-user-id")){
        const allowedAttrs=new Set(["data-user-id","data-user-name","class","contenteditable","id","data-note-id"]);
        Array.from(element.attributes).forEach(attr=>{if(!allowedAttrs.has(attr.name))element.removeAttribute(attr.name);});
      }else{
        Array.from(element.attributes).forEach(attribute=>element.removeAttribute(attribute.name));
      }
    }
    else element.replaceWith(...Array.from(element.childNodes));
  });
  return template.innerHTML;
}
function markdownToRichText(value:string){
  if(!value)return "";
  if(/<\/?[a-z][\s\S]*>/i.test(value))return sanitizeRichText(value);
  const escaped=value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  return escaped.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>").replace(/~~(.+?)~~/g,"<s>$1</s>").replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g,"$1<em>$2</em>").replace(/\r?\n/g,"<br>");
}
function normalizedEditorHtml(element:HTMLDivElement){
  const html=sanitizeRichText(element.innerHTML).replace(/^(<br>)+|(<br>)+$/g,"");
  return richTextToPlainText(html)?html:"";
}

function RichTextEditor({ value, onChange, disabled, members = [] }: { value: string; onChange: (value: string) => void; disabled: boolean; members?: Member[] }) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState({ bold: false, italic: false, strikeThrough: false });
  const [empty, setEmpty] = useState(!richTextToPlainText(value));
  const [mention, setMention] = useState<{ open: boolean; query: string; index: number }>({ open: false, query: "", index: 0 });

  const filteredMembers = useMemo(() => {
    if (!members || members.length === 0) return [];
    if (!mention.query) return members;
    const q = mention.query.toLowerCase();
    return members.filter(m => m.name.toLowerCase().includes(q) || (m.email && m.email.toLowerCase().includes(q)));
  }, [members, mention.query]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const incoming = sanitizeRichText(value);
    if (sanitizeRichText(editor.innerHTML) !== incoming) editor.innerHTML = incoming;
    setEmpty(!richTextToPlainText(incoming));
  }, [value]);

  useEffect(() => {
    const update = () => {
      const selection = document.getSelection();
      if (!editorRef.current || !selection?.anchorNode || !editorRef.current.contains(selection.anchorNode)) return;
      setActive({ bold: document.queryCommandState("bold"), italic: document.queryCommandState("italic"), strikeThrough: document.queryCommandState("strikeThrough") });
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, []);

  const emitChange = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const next = normalizedEditorHtml(editor);
    setEmpty(!richTextToPlainText(next));
    onChange(next);
  };

  const format = (command: "bold" | "italic" | "strikeThrough") => {
    if (disabled) return;
    editorRef.current?.focus();
    document.execCommand(command, false);
    emitChange();
    setActive(old => ({ ...old, [command]: document.queryCommandState(command) }));
  };

  const checkMentionTrigger = () => {
    const selection = window.getSelection();
    if (!selection || !editorRef.current || !selection.anchorNode) return;
    if (!editorRef.current.contains(selection.anchorNode)) return;

    if (selection.anchorNode.nodeType === Node.TEXT_NODE) {
      const text = selection.anchorNode.textContent || "";
      const offset = selection.anchorOffset;
      const textBefore = text.slice(0, offset);
      const match = /(?:^|\s)@([^\s@]*)$/.exec(textBefore);
      if (match) {
        setMention({ open: true, query: match[1], index: 0 });
        return;
      }
    }
    setMention(prev => (prev.open ? { ...prev, open: false } : prev));
  };

  const insertMention = (member: Member) => {
    if (disabled) return;
    const editor = editorRef.current;
    if (!editor) return;

    editor.focus();
    const selection = window.getSelection();

    const span = document.createElement("span");
    span.className = "mention inline-flex items-center gap-0.5 rounded bg-[#E7F2FF] px-1.5 py-0.5 text-xs font-bold text-[#163D64] select-none align-baseline";
    span.id = `note-item-mention-${member.id}`;
    span.setAttribute("data-note-id", member.id);
    span.setAttribute("data-user-id", member.id);
    span.setAttribute("data-user-name", member.name);
    span.setAttribute("contenteditable", "false");
    span.textContent = `@${member.name}`;

    const space = document.createTextNode("\u00A0");

    let range: Range | null = null;
    const anchor = selection?.anchorNode;
    if (selection && selection.rangeCount > 0 && anchor && editor.contains(anchor)) {
      range = selection.getRangeAt(0);

      if (anchor.nodeType === Node.TEXT_NODE) {
        const text = anchor.textContent || "";
        const offset = selection.anchorOffset;
        const lastAt = text.lastIndexOf("@", Math.max(0, offset - 1));
        if (lastAt !== -1) {
          const replaceRange = document.createRange();
          replaceRange.setStart(anchor, lastAt);
          replaceRange.setEnd(anchor, offset);
          replaceRange.deleteContents();
          range = replaceRange;
        }
      }
    }

    if (!range) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }

    range.insertNode(space);
    range.insertNode(span);

    range.setStartAfter(space);
    range.setEndAfter(space);
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }

    setMention({ open: false, query: "", index: 0 });
    emitChange();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!mention.open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setMention(prev => ({
        ...prev,
        index: filteredMembers.length ? (prev.index + 1) % filteredMembers.length : 0
      }));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setMention(prev => ({
        ...prev,
        index: filteredMembers.length ? (prev.index - 1 + filteredMembers.length) % filteredMembers.length : 0
      }));
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (filteredMembers.length > 0 && filteredMembers[mention.index]) {
        e.preventDefault();
        insertMention(filteredMembers[mention.index]);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMention({ open: false, query: "", index: 0 });
    }
  };

  const toggleMentionMenu = () => {
    if (disabled) return;
    if (mention.open) {
      setMention({ open: false, query: "", index: 0 });
    } else {
      editorRef.current?.focus();
      setMention({ open: true, query: "", index: 0 });
    }
  };

  const formats: ["bold" | "italic" | "strikeThrough", string, React.ReactNode][] = [
    ["bold", "Tebal", <Bold key="bold" size={18} />],
    ["italic", "Miring", <Italic key="italic" size={18} />],
    ["strikeThrough", "Coret", <Strikethrough key="strike" size={18} />]
  ];

  return (
    <section className="flex min-h-[360px] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white focus-within:border-[#0876CD] focus-within:ring-2 focus-within:ring-[#0876CD]/10 lg:min-h-0">
      <div className="flex items-center justify-between border-b border-[#E5E5E5] bg-[#F8FAFC] px-3 py-2">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[.12em] text-[#0876CD]">Catatan Utama</p>
          <p className="mt-0.5 text-xs text-[#6B7280]">Pilih teks untuk format atau ketik @ untuk tag anggota.</p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-[#DDE7F2] bg-white p-1" role="toolbar" aria-label="Format teks">
          {formats.map(([command, label, icon]) => (
            <button key={command} type="button" title={label} aria-label={label} aria-pressed={active[command]} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => format(command)} className={`grid h-9 w-9 place-items-center rounded-lg transition disabled:cursor-not-allowed disabled:opacity-40 ${active[command] ? "bg-[#0876CD] text-white" : "text-[#0876CD] hover:bg-[#E7F2FF]"}`}>
              {icon}
            </button>
          ))}
          <div className="mx-0.5 h-5 w-px bg-[#E5E7EB]" />
          <button
            type="button"
            title="Tag Anggota Meeting (@)"
            aria-label="Tag Anggota Meeting"
            aria-pressed={mention.open}
            disabled={disabled}
            onMouseDown={event => event.preventDefault()}
            onClick={toggleMentionMenu}
            className={`flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${mention.open ? "bg-[#0876CD] text-white" : "text-[#0876CD] hover:bg-[#E7F2FF]"}`}
          >
            <AtSign size={16} />
            <span className="hidden sm:inline">Tag User</span>
          </button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={editorRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Isi notulensi meeting"
          onInput={() => { emitChange(); checkMentionTrigger(); }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            const editor = editorRef.current;
            if (editor) {
              const clean = normalizedEditorHtml(editor);
              editor.innerHTML = clean;
              onChange(clean);
            }
          }}
          className={`h-full min-h-[300px] overflow-y-auto p-5 text-base leading-7 outline-none sm:p-6 ${disabled ? "cursor-default bg-[#FAFAFA]" : ""}`}
        />
        {empty && <span className="pointer-events-none absolute left-5 top-5 text-sm text-[#9CA3AF] sm:left-6 sm:top-6">Tulis pembahasan meeting di sini... (ketik @ untuk tag anggota)</span>}

        {mention.open && (
          <div
            className="absolute left-4 top-4 z-30 w-72 max-w-[calc(100%-2rem)] rounded-2xl border border-[#CFE0F5] bg-white p-2 shadow-xl ring-1 ring-black/5 animate-in fade-in zoom-in-95 duration-100"
            onMouseDown={e => e.preventDefault()}
          >
            <div className="flex items-center justify-between border-b border-[#F0F4FA] px-2.5 py-1.5 text-xs">
              <span className="flex items-center gap-1.5 font-bold text-[#0876CD]">
                <AtSign size={14} /> Tag Anggota Meeting
              </span>
              <span className="rounded bg-[#E7F2FF] px-1.5 py-0.5 text-[10px] font-bold text-[#0876CD]">
                {filteredMembers.length}
              </span>
            </div>
            <div className="mt-1 max-h-48 overflow-y-auto space-y-0.5">
              {filteredMembers.length === 0 ? (
                <p className="px-3 py-3 text-center text-xs text-[#6B7280]">
                  Tidak ada anggota meeting yang cocok.
                </p>
              ) : (
                filteredMembers.map((m, idx) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => insertMention(m)}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition text-xs ${
                      idx === mention.index ? "bg-[#E7F2FF] text-[#243B7A]" : "text-[#374151] hover:bg-[#F8FAFC]"
                    }`}
                  >
                    <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#0876CD]/10 text-xs font-bold text-[#0876CD]">
                      {m.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-xs">{m.name}</p>
                      <p className="truncate text-[10px] text-[#6B7280]">{m.role || m.email}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
            <div className="mt-1 border-t border-[#F0F4FA] px-2.5 pt-1.5 text-[10px] text-[#9CA3AF]">
              Tekan <kbd className="rounded border px-1 font-mono">↑↓</kbd> lalu <kbd className="rounded border px-1 font-mono">Enter</kbd> atau klik nama.
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function NotesModal({ detail, members = [], minutes, setMinutes, busy, onClose, onSave }: { detail: MeetingDetail; members?: Member[]; minutes: typeof initialMinutes; setMinutes: React.Dispatch<React.SetStateAction<typeof initialMinutes>>; busy: boolean; onClose: () => void; onSave: (publish?: boolean) => void }) {
  const published = detail.minutes?.status === "PUBLISHED";
  const canEditPublished = Boolean(detail.permissions?.can_edit_published_minutes);
  const readOnly = published && !canEditPublished;
  const searchParams = useSearchParams();
  const queryNoteId = searchParams?.get("noteId");

  useEffect(() => {
    if (!queryNoteId) return;

    const timer = setTimeout(() => {
      let targetElement =
        document.getElementById(`note-item-${queryNoteId}`) ||
        document.getElementById(queryNoteId);

      if (!targetElement) {
        targetElement = document.querySelector(`[data-note-id="${queryNoteId}"]`);
      }

      if (!targetElement) {
        const numMatch = queryNoteId.match(/\d+/);
        if (numMatch) {
          const index = Math.max(0, parseInt(numMatch[0], 10) - 1);
          const mentions = document.querySelectorAll(".mention, [data-user-id]");
          if (mentions.length > 0) {
            targetElement = (mentions[index] || mentions[0]) as HTMLElement;
          } else {
            const blocks = document.querySelectorAll(
              "[contenteditable] > div, [contenteditable] > p, [contenteditable] > li"
            );
            if (blocks.length > 0) {
              targetElement = (blocks[index] || blocks[0]) as HTMLElement;
            }
          }
        } else {
          targetElement = document.querySelector(`[data-user-id="${queryNoteId}"]`) as HTMLElement;
        }
      }

      if (targetElement) {
        targetElement.scrollIntoView({ behavior: "smooth", block: "center" });
        targetElement.classList.add(
          "ring-2",
          "ring-amber-500",
          "bg-amber-100",
          "transition-all",
          "duration-500",
          "rounded",
          "p-0.5"
        );
        const clearTimer = setTimeout(() => {
          targetElement?.classList.remove("ring-2", "ring-amber-500", "bg-amber-100");
        }, 4000);
        return () => clearTimeout(clearTimer);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [queryNoteId, detail.selected_occurrence_date, detail.minutes?.id]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onClose]);

  const taggableMembers = useMemo(() => {
    const meetingMemberIds = new Set<string>();
    if (detail.organizer_user_id) meetingMemberIds.add(detail.organizer_user_id);
    if (detail.notetaker_user_id) meetingMemberIds.add(detail.notetaker_user_id);
    detail.participants?.forEach(p => {
      if (p.user_id) meetingMemberIds.add(p.user_id);
      if (p.user?.id) meetingMemberIds.add(p.user.id);
    });

    const list: Member[] = [];
    const seen = new Set<string>();

    (members || []).forEach(m => {
      if (meetingMemberIds.has(m.id) && !seen.has(m.id)) {
        seen.add(m.id);
        list.push(m);
      }
    });

    detail.participants?.forEach(p => {
      const uid = p.user_id || p.user?.id;
      if (uid && !seen.has(uid)) {
        seen.add(uid);
        list.push({
          id: uid,
          name: p.user?.full_name || p.user?.email || "Peserta Meeting",
          email: p.user?.email || "",
          role: p.participant_role || "MEMBER"
        });
      }
    });

    return list;
  }, [members, detail]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden bg-[#0F172A]/35 p-2 backdrop-blur-[1px] sm:p-4">
      <div className="flex max-h-[calc(100dvh-1rem)] min-h-0 w-full max-w-[1008px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:w-[80vw]">
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[#EAEAEA] px-4 py-4 sm:px-7">
          <button onClick={onClose} className="inline-flex min-w-0 items-center gap-3 text-left text-[#0876CD]">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#E7F2FF]">
              <ArrowLeft size={18} />
            </span>
            <span className="min-w-0">
              <strong className="block truncate text-lg">{detail.request?.title}</strong>
            </span>
          </button>
          <div className="shrink-0 text-right"><span className="block text-xs font-semibold text-[#6B7280]">{displayOccurrenceDate(detail.selected_occurrence_date)}</span>{published&&<span className="mt-1 inline-block rounded-lg bg-[#E7F2FF] px-2.5 py-1 text-[10px] font-extrabold text-[#0876CD]">PUBLISHED</span>}</div>
        </header>
        {published && (
          <div className="mx-4 mt-4 rounded-xl border border-[#CFE3F6] bg-[#F1F8FE] px-4 py-3 text-sm text-[#0876CD] sm:mx-7">
            {canEditPublished
              ? "Notulensi ini sudah dipublikasikan. Sebagai Company Admin, Anda memiliki akses untuk mengedit dan menyimpan pembaruan isi notulensi."
              : "Notulensi ini telah dipublikasikan dan ditampilkan dalam mode baca. Seluruh peserta sudah mendapat notifikasi."}
          </div>
        )}
        {!published && detail.minutes && (
          <div className="mx-4 mt-4 rounded-xl border border-[#F5C842] bg-[#FFF9E6] px-4 py-3 text-xs text-[#7A5C00] sm:mx-7">
            <strong>Draft tersimpan.</strong> Notulensi ini belum dipublikasikan — peserta belum mendapat notifikasi. Klik <strong>Publikasikan</strong> setelah selesai mengedit.
          </div>
        )}
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-gutter:stable] sm:p-6 lg:grid-cols-[minmax(0,1.8fr)_minmax(300px,1fr)] lg:overflow-hidden">
          <RichTextEditor disabled={readOnly} value={minutes.general_discussion} onChange={value => setMinutes(old => ({ ...old, general_discussion: value }))} members={taggableMembers} />
          <aside className="grid content-start gap-4 overflow-visible lg:overflow-y-auto lg:pr-1">
            <div className="rounded-2xl border border-[#E5E5E5] bg-[#FCFCFC] p-4">
              <TextArea disabled={readOnly} label="Ringkasan" hint="Gambaran singkat hasil meeting" rows={3} value={minutes.summary} onChange={value => setMinutes(old => ({ ...old, summary: value }))} />
            </div>
            <div className="rounded-2xl border border-[#E5E5E5] bg-[#FCFCFC] p-4">
              <TextArea disabled={readOnly} label="Action Item" hint="Tulis satu tindak lanjut per baris" rows={4} value={minutes.action_items} onChange={value => setMinutes(old => ({ ...old, action_items: value }))} />
            </div>
          </aside>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[#EAEAEA] bg-white px-4 py-3 sm:px-7">
          {published && canEditPublished && (
            <button disabled={busy} onClick={() => void onSave(false)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0876CD] px-4 text-sm font-bold text-white transition hover:bg-[#163D64] disabled:opacity-50">
              <Save size={17} />
              Simpan Perubahan Notulensi
            </button>
          )}
          {!published && (
            <>
              <button disabled={busy} onClick={() => void onSave(false)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#0876CD] px-4 text-sm font-bold text-[#0876CD] transition hover:bg-[#E7F2FF] disabled:opacity-50">
                <Save size={17} />
                Simpan Draft
              </button>
              <button disabled={busy} onClick={() => void onSave(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#147A43] px-5 text-sm font-bold text-white transition hover:bg-[#0e5c32] disabled:opacity-50">
                <CheckCircle2 size={17} />
                Publikasikan
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

function Field({label,value,onChange,type="text",required=false,placeholder}:{label:string;value:string;onChange:(value:string)=>void;type?:string;required?:boolean;placeholder?:string}){return <label className="block text-xs font-bold text-[#0F172A]">{label}<input required={required} type={type} value={value} placeholder={placeholder} onChange={event=>onChange(event.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-xs text-[#0F172A] outline-none placeholder:text-[#9CA3AF] focus:border-[#163D64] focus:ring-1 focus:ring-[#163D64]/20 transition-all"/></label>;}
function SelectField({label,value,onChange,children,icon}:{label:string;value:string;onChange:(value:string)=>void;children:React.ReactNode;icon?:React.ReactNode}){return <label className="block text-xs font-bold text-[#0F172A]"><span className="mb-1.5 flex items-center gap-1.5">{icon&&<span className="text-[#163D64]">{icon}</span>}{label}</span><select value={value} onChange={event=>onChange(event.target.value)} className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] outline-none focus:border-[#163D64] focus:ring-1 focus:ring-[#163D64]/20 transition-all">{children}</select></label>;}
function InvitePeoplePicker({members,selectedIds,onChange}:{members:Member[];selectedIds:string[];onChange:(ids:string[])=>void}){const selected=new Set(selectedIds);const toggle=(id:string)=>onChange(selected.has(id)?selectedIds.filter(item=>item!==id):[...selectedIds,id]);return <fieldset><legend className="flex w-full items-center justify-between gap-3 text-xs font-bold text-[#0F172A]"><span className="flex items-center gap-2"><Link2 size={16} className="text-[#163D64]"/>Undang Anggota</span>{selectedIds.length>0&&<button type="button" onClick={()=>onChange([])} className="text-3xs font-semibold text-[#163D64] hover:underline">Hapus semua</button>}</legend><p className="mt-1 text-3xs font-normal text-[#6B7280]">Pilih anggota yang akan diundang ke meeting ini.</p><div className="mt-2.5 max-h-48 space-y-1 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-2" role="group" aria-label="Pilih anggota yang akan diundang">{members.length===0?<p className="px-3 py-4 text-center text-xs text-[#6B7280]">Belum ada anggota tim aktif.</p>:members.map(member=>{const checked=selected.has(member.id);return <button key={member.id} type="button" role="checkbox" aria-checked={checked} onClick={()=>toggle(member.id)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition text-xs", checked?"bg-[#163D64] text-white":"text-[#0F172A] hover:bg-[#E7F2FF]")}><span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", checked?"border-white bg-white text-[#163D64]":"border-[#E2E8F0] bg-white")}>{checked&&<Check size={12} strokeWidth={3}/>}</span><span className="min-w-0 flex-1"><strong className="block truncate text-xs">{member.name}</strong><span className={cn("block truncate text-3xs font-normal", checked?"text-blue-100":"text-[#6B7280]")}>{member.role} · {member.email}</span></span></button>})}</div><div className="mt-1.5 flex items-center justify-between text-3xs"><span className={selectedIds.length?"font-bold text-[#163D64]":"text-[#6B7280]"}>{selectedIds.length} anggota dipilih</span>{selectedIds.length>0&&<span className="text-[#6B7280]">Klik untuk membatalkan</span>}</div></fieldset>;}
function TextArea({label,value,onChange,rows,hint,disabled=false}:{label:string;value:string;onChange:(value:string)=>void;rows:number;hint?:string;disabled?:boolean}){return <label className="block text-xs font-bold text-[#0F172A]">{label}{hint&&<span className="mt-0.5 block text-3xs font-normal text-[#6B7280]">{hint}</span>}<textarea disabled={disabled} rows={rows} value={value} onChange={event=>onChange(event.target.value)} className="mt-1.5 w-full resize-none rounded-xl border border-[#E2E8F0] bg-white p-3 text-xs leading-5 text-[#0F172A] outline-none focus:border-[#163D64] focus:ring-1 focus:ring-[#163D64]/20 disabled:cursor-default disabled:bg-neutral-50 transition-all"/></label>;}

function RequestAttachmentPreview({attachmentUrl,forHr}:{attachmentUrl:string;forHr:boolean}){
  const [open,setOpen]=useState(false);
  const [imageUrl,setImageUrl]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!open||!attachmentUrl.startsWith('hr-attachment:'))return;
    let active=true;let objectUrl='';
    void loadHrEvidence(attachmentUrl,forHr).then(url=>{objectUrl=url;if(active)setImageUrl(url);else URL.revokeObjectURL(url);}).catch(()=>{if(active)setError('Lampiran tidak dapat dibuka dengan akses akun ini.');});
    return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[open,attachmentUrl,forHr]);
  if(!attachmentUrl.startsWith('hr-attachment:'))return <a href={attachmentUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs font-semibold text-blue-700 underline">Buka lampiran request</a>;
  return <><button type="button" onClick={()=>{setError('');setOpen(true);}} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-[#163D64]"><Eye size={13}/>Lihat lampiran foto</button>{open&&<div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" onMouseDown={event=>{if(event.target===event.currentTarget)setOpen(false);}}><div role="dialog" aria-modal="true" className="w-full max-w-3xl rounded-2xl bg-white p-4 shadow-2xl"><div className="mb-3 flex justify-between"><strong className="text-sm text-[#163D64]">Lampiran foto cuti</strong><button type="button" onClick={()=>setOpen(false)} aria-label="Tutup"><X size={18}/></button></div>{imageUrl?<img src={imageUrl} alt="Lampiran permohonan cuti" className="max-h-[75vh] w-full rounded-lg object-contain"/>:<p className="p-8 text-center text-sm text-slate-500">{error||'Memuat foto…'}</p>}</div></div>}</>;
}

function NewNonMeetingRequestModal({members,busy,onClose,onSuccess}:{members:Member[];busy:boolean;onClose:()=>void;onSuccess:()=>void}){
  const [type,setType]=useState<'LEAVE'|'OTHER'>('LEAVE');
  const [title,setTitle]=useState('');
  const [description,setDescription]=useState('');
  const [startAt,setStartAt]=useState('');
  const [endAt,setEndAt]=useState('');
  const [assigneeId,setAssigneeId]=useState('');
  const [submitting,setSubmitting]=useState(false);
  const [attachmentUrl,setAttachmentUrl]=useState("");
  const [attachmentName,setAttachmentName]=useState("");
  const [uploadingAttachment,setUploadingAttachment]=useState(false);
  const [leavePolicy,setLeavePolicy]=useState<MyLeavePolicy|null>(null);
  const [leaveTypeCode,setLeaveTypeCode]=useState('');
  useEffect(()=>{
    if(type!=='LEAVE'||leavePolicy)return;
    let cancelled=false;
    requestApi.getMyLeavePolicy().then(policy=>{if(cancelled)return;setLeavePolicy(policy);setLeaveTypeCode(current=>current||policy.types[0]?.code||'');}).catch(()=>{});
    return()=>{cancelled=true;};
  },[type,leavePolicy]);
  const selectedLeaveType=leavePolicy?.types.find(item=>item.code===leaveTypeCode)??null;
  // Hari kerja Senin–Jumat antara dua tanggal (yyyy-mm-dd), inklusif.
  const leaveWorkingDays=useMemo(()=>{
    if(type!=='LEAVE'||!startAt||!endAt||endAt<startAt)return 0;
    let count=0;const cursor=new Date(`${startAt}T00:00:00Z`);const last=new Date(`${endAt}T00:00:00Z`);
    while(cursor<=last){const d=cursor.getUTCDay();if(d!==0&&d!==6)count+=1;cursor.setUTCDate(cursor.getUTCDate()+1);}
    return count;
  },[type,startAt,endAt]);
  const leaveOverMax=Boolean(selectedLeaveType&&leaveWorkingDays>selectedLeaveType.effective_max_days);
  const leaveOverQuota=Boolean(selectedLeaveType?.deducts_quota&&leavePolicy&&leaveWorkingDays>leavePolicy.balance.remaining);
  async function handleSubmit(event:React.FormEvent){
    event.preventDefault();
    if(!title.trim()){toast.error('Judul request wajib diisi.');return;}
    if(type==='LEAVE'&&leavePolicy&&!leaveTypeCode){toast.error('Pilih jenis cuti/izin.');return;}
    if(type==='LEAVE'&&startAt&&endAt&&endAt>=startAt&&leaveWorkingDays<1){toast.error('Rentang tanggal tidak memuat hari kerja (Senin–Jumat).');return;}
    if(type==='LEAVE'&&leaveOverMax&&selectedLeaveType){toast.error(`Cuti ${selectedLeaveType.name} maksimal ${selectedLeaveType.effective_max_days} hari kerja berturut-turut.`);return;}
    if(type==='LEAVE'&&leaveOverQuota&&leavePolicy){toast.error(`Sisa kuota cuti ${leavePolicy.balance.year} hanya ${Math.max(leavePolicy.balance.remaining,0)} hari.`);return;}
    if(type==='LEAVE'&&(!startAt||!endAt)){toast.error('Tanggal dan jam mulai serta selesai wajib diisi untuk cuti/izin.');return;}
    if(type==='LEAVE'&&startAt&&endAt&&endAt<startAt){toast.error('Tanggal selesai cuti harus sama dengan atau setelah tanggal mulai.');return;}
    if(type==='OTHER'&&startAt&&endAt&&endAt<=startAt){toast.error('Waktu selesai harus setelah waktu mulai.');return;}
    setSubmitting(true);
    try{
      await requestApi.createNonMeetingRequest({
        request_type:type,title:title.trim(),description:description.trim()||undefined,
        start_at:startAt?(type==='LEAVE'?localDateBoundaryIso(startAt):new Date(startAt).toISOString()):undefined,
        end_at:endAt?(type==='LEAVE'?localDateBoundaryIso(endAt,true):new Date(endAt).toISOString()):undefined,
        attachment_url:attachmentUrl||undefined,
        leave_type_code:type==='LEAVE'&&leaveTypeCode?leaveTypeCode:undefined,
        assignee_user_id:type==='OTHER'&&assigneeId?assigneeId:undefined,
      });
      toast.success(type==='LEAVE'?'Request cuti/izin berhasil dibuat.':'Request berhasil dibuat.');
      onSuccess();
    }catch(error){toast.error(getUserFacingApiError(error,'Request belum dapat dikirim. Periksa data wajib, jadwal, dan hak akses, lalu coba lagi.'));}finally{setSubmitting(false);}
  }
  return <ModalBackdrop>
    <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-extrabold text-[#2B7A42]">New Request</h2>
        <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full bg-[#F4F6FB] text-[#64748B] hover:bg-[#E8F5E9]"><X size={18}/></button>
      </div>
      <div className="flex gap-2 rounded-xl bg-[#F4F6FB] p-1">
        {(['LEAVE','OTHER'] as const).map(t=><button key={t} type="button" onClick={()=>{setType(t);setStartAt('');setEndAt('');}} className={`flex-1 rounded-lg py-2.5 text-sm font-bold transition ${type===t?'bg-white text-[#2B7A42] shadow-sm':'text-[#64748B] hover:text-[#2B7A42]'}`}>{t==='LEAVE'?'Cuti / Izin':'Other Request'}</button>)}
      </div>
      {type==='LEAVE'&&leavePolicy&&<div className="space-y-2">
        <label className="block"><span className="mb-1.5 block text-sm font-bold text-[#0876CD]">Jenis Cuti / Izin</span>
          <select value={leaveTypeCode} onChange={event=>setLeaveTypeCode(event.target.value)} className="h-11 w-full rounded-xl border border-[#D7E2EE] bg-white px-3 text-sm" aria-label="Jenis cuti atau izin">
            {leavePolicy.types.map(item=><option key={item.code} value={item.code}>{item.name}{item.deducts_quota?' — memotong kuota':' — tidak memotong kuota'}</option>)}
          </select>
        </label>
        <div className="rounded-xl border border-[#D7E2EE] bg-[#F8FAFC] p-3 text-xs text-[#334155]">
          <div>Kuota cuti {leavePolicy.balance.year}: <b>{leavePolicy.balance.quota}</b> hari · terpakai <b>{leavePolicy.balance.used}</b> · menunggu ACC <b>{leavePolicy.balance.pending}</b> · <span className={leavePolicy.balance.remaining<=0?'font-bold text-red-700':'font-bold text-emerald-700'}>sisa {leavePolicy.balance.remaining} hari</span></div>
          {selectedLeaveType&&<div className="mt-1">Maksimal berturut-turut: <b>{selectedLeaveType.effective_max_days}</b> hari kerja (Senin–Jumat).</div>}
          {startAt&&endAt&&endAt>=startAt&&<div className={`mt-1 font-semibold ${leaveOverMax||leaveOverQuota?'text-red-700':'text-[#163D64]'}`}>Durasi pengajuan: {leaveWorkingDays} hari kerja{leaveOverMax?' — melebihi batas berturut-turut':leaveOverQuota?' — melebihi sisa kuota':selectedLeaveType?.deducts_quota?` — sisa kuota setelah ACC ${leavePolicy.balance.remaining-leaveWorkingDays} hari`:''}</div>}
        </div>
      </div>}
      <Field label="Judul Request" required value={title} onChange={setTitle}/>
      <TextArea label="Deskripsi" rows={4} value={description} onChange={setDescription}/>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={type==='LEAVE'?'Tanggal Mulai Cuti':'Mulai (opsional)'} type={type==='LEAVE'?'date':'datetime-local'} required={type==='LEAVE'} value={startAt} onChange={setStartAt}/>
        <Field label={type==='LEAVE'?'Tanggal Selesai Cuti':'Selesai (opsional)'} type={type==='LEAVE'?'date':'datetime-local'} required={type==='LEAVE'} value={endAt} onChange={setEndAt}/>
      </div>
      {type==='OTHER'&&<div><span className="mb-2 block text-sm font-bold text-[#0876CD]">Assign kepada</span><SearchableSelect value={assigneeId} onChange={setAssigneeId} placeholder="Pilih anggota (opsional)" emptyOptionLabel="Pilih anggota (opsional)" searchPlaceholder="Cari nama atau role anggota..." options={members.map(m=>({value:String(m.id),label:`${m.name} — ${m.role}`,sublabel:m.email}))}/></div>}
      {type==='LEAVE'&&<div><span className="mb-1.5 block text-xs font-bold text-[#0F172A]">Lampiran foto (opsional)</span><label className="inline-flex cursor-pointer items-center rounded-lg border border-[#D7E2EE] bg-white px-3 py-2 text-xs font-semibold text-[#163D64]">{uploadingAttachment?'Mengunggah…':'Pilih foto'}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploadingAttachment||submitting} onChange={async(event)=>{const file=event.target.files?.[0];event.target.value='';if(!file)return;setUploadingAttachment(true);try{setAttachmentUrl(await uploadHrEvidence(file));setAttachmentName(file.name);toast.success('Lampiran foto tersimpan.');}catch(error){toast.error(error instanceof Error?error.message:'Foto gagal diunggah.');}finally{setUploadingAttachment(false);}}}/></label>{attachmentName&&<span className="ml-2 text-[11px] text-emerald-700">{attachmentName}</span>}<p className="mt-1 text-[10px] text-[#64748B]">JPG, PNG, WebP maksimal 4 MB. Disimpan internal.</p></div>}
      <div className="flex gap-3 pt-2">
        <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl border-2 border-[#E2E8F0] font-bold text-[#64748B] hover:bg-[#F4F6FB]">Batal</button>
        <button type="submit" disabled={submitting||busy||uploadingAttachment} className="flex-1 h-11 rounded-xl bg-[#2B7A42] font-bold text-white hover:bg-[#226135] disabled:opacity-50">{uploadingAttachment?'Mengunggah lampiran…':'Buat Request'}</button>
      </div>
    </form>
  </ModalBackdrop>;
}

function EditMeetingModal({detail,busy,onClose,onSaved}:{detail:MeetingDetail;busy:boolean;onClose:()=>void;onSaved:(updated:MeetingDetail)=>void}){
  const toLocalDate = (iso?: string | null) => iso ? new Date(iso).toISOString().slice(0, 10) : "";
  const toLocalTime = (iso?: string | null) => {
    if (!iso) return "09:00";
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const [title, setTitle] = useState(detail.request?.title ?? "");
  const [description, setDescription] = useState(detail.request?.description ?? "");
  const [date, setDate] = useState(toLocalDate(detail.start_at));
  const [recurrenceEndDate, setRecurrenceEndDate] = useState(toLocalDate(detail.recurrence_end_at));
  const [startTime, setStartTime] = useState(toLocalTime(detail.start_at));
  const [endTime, setEndTime] = useState(toLocalTime(detail.end_at));
  const [location, setLocation] = useState(detail.meeting_url || detail.location || "");
  const [agenda, setAgenda] = useState((detail as any).agenda_summary ?? "");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) { toast.error("Judul meeting wajib diisi."); return; }
    setSubmitting(true);
    try {
      const updated = await requestApi.updateMeeting(detail.id, {
        title: title.trim(),
        description: description.trim(),
        start_at: localIso(date, startTime),
        end_at: localIso(date, endTime),
        ...(detail.recurrence_type === "RECURRING" && recurrenceEndDate
          ? { recurrence_end_at: localIso(recurrenceEndDate, endTime) }
          : {}),
        location: location.trim(),
        agenda_summary: agenda.trim(),
      });
      toast.success("Meeting berhasil diperbarui.");
      onSaved(updated);
    } catch (error) {
      toast.error(getUserFacingApiError(error, "Gagal memperbarui meeting."));
    } finally {
      setSubmitting(false);
    }
  }

  return <ModalBackdrop wide>
    <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onClose} className="inline-flex items-center gap-3 text-lg font-extrabold text-[#0876CD]">
          <ArrowLeft size={18}/> Edit Meeting
        </button>
        <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full bg-[#F4F6FB] text-[#64748B] hover:bg-[#E7F2FF]">
          <X size={18}/>
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label={detail.recurrence_type === "RECURRING" ? "Schedule Start" : "Meeting Date"} type="date" required value={date} onChange={setDate} />
        {detail.recurrence_type === "RECURRING" && <Field label="Schedule End" type="date" value={recurrenceEndDate} onChange={setRecurrenceEndDate} />}
        <Field label="Start Time" type="time" required value={startTime} onChange={setStartTime} />
        <Field label="End Time" type="time" required value={endTime} onChange={setEndTime} />
      </div>
      <Field label="Lokasi / tautan meeting (opsional)" value={location} placeholder="Alamat, Google Maps, Meet, Zoom, atau Teams" onChange={setLocation} />
      <Field label="Judul Meeting" required value={title} onChange={setTitle} />
      <TextArea label="Detail / Deskripsi Meeting" rows={4} value={description} onChange={setDescription} />
      <TextArea label="Agenda" rows={3} value={agenda} onChange={setAgenda} />
      <div className="flex gap-3 pt-2">
        <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl border-2 border-[#E2E8F0] font-bold text-[#64748B] hover:bg-[#F4F6FB]">Batal</button>
        <button type="submit" disabled={submitting || busy} className="flex-1 h-11 rounded-xl bg-[#0876CD] font-bold text-white hover:bg-[#163D64] disabled:opacity-50">
          {submitting ? "Menyimpan..." : "Simpan Perubahan"}
        </button>
      </div>
    </form>
  </ModalBackdrop>;
}

function EditLeaveModal({
  request,
  onClose,
  onSuccess,
}: {
  request: NonMeetingRequest;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const cleanTitle = request.title.replace(/^\[[^\]]+\]\s*/, "").trim() || request.title;
  const cleanDesc = (request.description ?? "")
    .replace(/\n*Jenis:\s*[^|\n]+\|\s*\d{4}-\d{2}-\d{2}\s*s\/d\s*\d{4}-\d{2}-\d{2}\s*\|\s*\d+\s*hari kerja\s*\|[^\n]*$/i, "")
    .trim();
  const matchedTypeName = /^\[([^\]]+)\]/.exec(request.title)?.[1]?.trim().toLowerCase() ?? "";

  const [title, setTitle] = useState(cleanTitle);
  const [description, setDescription] = useState(cleanDesc);
  const [startAt, setStartAt] = useState(request.start_at ? String(request.start_at).slice(0, 10) : "");
  const [endAt, setEndAt] = useState(request.end_at ? String(request.end_at).slice(0, 10) : "");
  const [leaveTypeCode, setLeaveTypeCode] = useState("");
  const [leavePolicy, setLeavePolicy] = useState<MyLeavePolicy | null>(null);
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(request.attachment_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    requestApi.getMyLeavePolicy().then((policy) => {
      if (cancelled) return;
      setLeavePolicy(policy);
      const matched = policy.types.find((t) => t.name.toLowerCase() === matchedTypeName);
      setLeaveTypeCode((prev) => prev || matched?.code || policy.types[0]?.code || "");
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [matchedTypeName]);

  const selectedLeaveType = leavePolicy?.types.find((item) => item.code === leaveTypeCode) ?? null;
  const leaveWorkingDays = useMemo(() => {
    if (!startAt || !endAt || endAt < startAt) return 0;
    let count = 0;
    const cursor = new Date(`${startAt}T00:00:00Z`);
    const last = new Date(`${endAt}T00:00:00Z`);
    while (cursor <= last) {
      const dow = cursor.getUTCDay();
      if (dow !== 0 && dow !== 6) count += 1;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count;
  }, [startAt, endAt]);

  const maxAllowedDays = selectedLeaveType?.effective_max_days ?? leavePolicy?.max_consecutive_days ?? null;
  const leaveOverMax = Boolean(maxAllowedDays && leaveWorkingDays > maxAllowedDays);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !startAt || !endAt) {
      toast.error("Judul, tanggal mulai, dan tanggal selesai cuti wajib diisi.");
      return;
    }
    if (endAt < startAt) {
      toast.error("Tanggal selesai harus sama dengan atau setelah tanggal mulai.");
      return;
    }
    if (leaveWorkingDays < 1) {
      toast.error("Rentang tanggal cuti harus memuat minimal 1 hari kerja (Senin–Jumat).");
      return;
    }
    if (leaveOverMax && maxAllowedDays) {
      toast.error(`Pengajuan ${selectedLeaveType?.name ?? "cuti"} maksimal ${maxAllowedDays} hari kerja berturut-turut.`);
      return;
    }
    setSubmitting(true);
    try {
      await requestApi.updateLeaveRequest(request.id, {
        title: title.trim(),
        description: description.trim() || undefined,
        start_at: localDateBoundaryIso(startAt, false),
        end_at: localDateBoundaryIso(endAt, true),
        leave_type_code: leaveTypeCode || undefined,
        attachment_url: attachmentUrl,
      });
      toast.success("Pengajuan cuti berhasil diperbarui.");
      onSuccess();
    } catch (error: unknown) {
      toast.error(getUserFacingApiError(error, "Gagal memperbarui pengajuan cuti."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalBackdrop wide>
      <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-[#163D64]">Edit Pengajuan Cuti #{request.request_number}</h2>
            <p className="text-xs text-slate-500">Hanya dapat diubah selama status masih <strong>Belum Diverifikasi</strong>.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full bg-[#F4F6FB] text-[#64748B] hover:bg-[#E7F2FF]">
            <X size={18} />
          </button>
        </div>

        {leavePolicy && (
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              Jenis Cuti / Izin
              <select
                value={leaveTypeCode}
                onChange={(e) => setLeaveTypeCode(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800"
              >
                {leavePolicy.types.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name} {item.deducts_quota ? "— memotong kuota" : "— tidak memotong kuota"}
                  </option>
                ))}
              </select>
            </label>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
              Kuota {leavePolicy.balance.year}: <b>{leavePolicy.balance.quota}</b> hari · terpakai <b>{leavePolicy.balance.used}</b> · menunggu ACC <b>{leavePolicy.balance.pending}</b> · sisa <b>{leavePolicy.balance.remaining}</b> hari
              {maxAllowedDays && <span className="ml-2">· Maks. berturut-turut: <b>{maxAllowedDays} hari kerja</b></span>}
            </div>
          </div>
        )}

        <Field label="Judul / Keperluan Cuti" required value={title} onChange={setTitle} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tanggal Mulai" type="date" required value={startAt} onChange={setStartAt} />
          <Field label="Tanggal Selesai" type="date" required value={endAt} onChange={setEndAt} />
        </div>
        {startAt && endAt && endAt >= startAt && (
          <div className={`text-xs font-semibold ${leaveOverMax ? "text-red-700" : "text-[#163D64]"}`}>
            Durasi pengajuan: {leaveWorkingDays} hari kerja {leaveOverMax && maxAllowedDays ? `(melebihi batas maksimal ${maxAllowedDays} hari kerja berturut-turut)` : ""}
          </div>
        )}
        <TextArea label="Keterangan / Alasan" rows={3} value={description} onChange={setDescription} />
        <label className="block text-xs font-bold text-slate-700">
          Lampiran Baru (opsional)
          <input
            type="file"
            accept="image/*,.pdf"
            disabled={uploading}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setUploading(true);
              try {
                const uploaded = await uploadHrEvidence(file);
                setAttachmentUrl(uploaded);
                toast.success("Lampiran baru berhasil diunggah.");
              } catch (err: unknown) {
                toast.error(err instanceof Error ? err.message : "Gagal mengunggah lampiran.");
              } finally {
                setUploading(false);
              }
            }}
            className="mt-1 block w-full rounded-xl border border-slate-200 p-2 text-xs font-normal"
          />
        </label>

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl border-2 border-[#E2E8F0] font-bold text-[#64748B] hover:bg-[#F4F6FB]">Batal</button>
          <button type="submit" disabled={submitting || uploading} className="flex-1 h-11 rounded-xl bg-[#0876CD] font-bold text-white hover:bg-[#163D64] disabled:opacity-50">
            {submitting ? "Menyimpan..." : "Simpan Perubahan"}
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
}
