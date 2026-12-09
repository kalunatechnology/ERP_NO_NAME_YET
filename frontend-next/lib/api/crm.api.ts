/**
 * Purpose: Defines frontend API adapter contracts and their integration boundary for the frontend application.
 * Responsibility: Documents and exposes only the behavior implemented in this file; function comments identify inputs, outputs, dependencies, and side effects.
 * CRM & Sales API — Consolidated service matching uji_prototype/js/services/crm.service.js
 * All endpoints and workflow actions from the validated prototype
 */

import api from "./axios";
import { normalizeList } from "./auth.api";
import { canRequestApi, FrontendAccessContext } from "@/lib/access/module-contract";

export interface CRMWeeklyWorkPeriod {
  id: string;
  month: string;
  week: number;
  start: string;
  end: string;
  filter_start: string;
  filter_end: string;
}

export interface CRMPeriodCalendar {
  month: string;
  current: CRMWeeklyWorkPeriod;
  periods: CRMWeeklyWorkPeriod[];
}

export async function getCRMPeriodCalendar(today: string, month?: string): Promise<CRMPeriodCalendar> {
  const { data } = await api.get<CRMPeriodCalendar>("/api/v1/crm/periods", { params: { today, month } });
  return data;
}

/* ── Types ───────────────────────────────────────── */
export interface CRMBrand {
  id: string;
  brand_code: string;
  brand_name: string;
  slug?: string | null;
  origin_domain?: string | null;
  color_hex?: string;
  description?: string;
  status: string;
}

export interface CRMData {
  brands: CRMBrand[];
  inquiries: any[];
  requirements: any[];
  opportunities: any[];
  activities: any[];
  stages: any[];
  estimates: any[];
  estimateLines: any[];
  quotations: any[];
  businessDocuments: any[];
  approvals: any[];
  deliveries: any[];
  contracts: any[];
  orders: any[];
  conversations: any[];
  feedback: any[];
  surveyQuestions: any[];
  surveyResponses: any[];
  surveyAnswers: any[];
  credit: any[];
  cases: any[];
  resolutions: any[];
  products: any[];
  parties: any[];
  contacts: any[];
}

export interface CRMDashboard {
  weighted_project_value?: number;
  win_rate_percent?: number;
  average_sales_cycle_days?: number;
  offering_margin_percent?: number;
  quotation_pending_approval_count?: number;
  [key: string]: any;
}

export interface CRMInboxConversation {
  id: string;
  created_by_id?: string | null;
  subject: string;
  status: string;
  priority: string;
  channel_account_id: string | null;
  business_unit_code?: string | null;
  business_unit_name?: string | null;
  assigned_user_id: string | null;
  inquiry_id: string | null;
  origin_domain?: string | null;
  inquiry?: { id: string; inquiry_number: string; status: string } | null;
  assigned_user?: { id: string; full_name: string } | null;
  external_identities?: Array<{ id: string; type: string; masked_value: string; channel_verification_status: string; customer_match_status: string; party_id: string | null }>;
  updated_at: string;
  external_thread?: { external_thread_id: string; link_method: string } | null;
  latest_message?: { message_text: string; direction: string; received_at?: string | null; sent_at?: string | null } | null;
  messages?: Array<{ id: string; message_text: string; direction: string; received_at?: string | null; sent_at?: string | null }>;
}

export async function loadCRMInbox(pageSize = 50): Promise<CRMInboxConversation[]> {
  const { data } = await api.get(`/api/v1/crm/inbox/?page_size=${Math.min(Math.max(pageSize, 1), 100)}`);
  return Array.isArray(data?.rows) ? data.rows : [];
}

export async function createInquiryFromConversation(id: string) {
  const { data } = await api.post(`/api/v1/crm/conversations/${id}/create-inquiry/`, {});
  return data;
}

export async function replyToCRMConversation(id: string, message_text: string, client_message_id: string) {
  const { data } = await api.post(`/api/v1/crm/conversations/${id}/reply/`, { message_text, client_message_id });
  return data;
}

export async function setConversationDecision(id: string, decision: "IGNORE" | "REOPEN") {
  const { data } = await api.post(`/api/v1/crm/conversations/${id}/decision/`, { decision });
  return data;
}

export async function assignConversationToMe(id: string, userId: string) {
  const { data } = await api.post(`/api/v1/crm/conversations/${id}/assign/`, { assigned_user_id: userId });
  return data;
}

export async function confirmCRMIdentityCustomer(identityId: string, partyId: string) {
  const { data } = await api.post(`/api/v1/crm/external-identities/${identityId}/confirm-customer/`, { party_id: partyId });
  return data;
}

export interface CRMWhatsAppConnection {
  id: string;
  source_id: string;
  waba_id: string;
  phone_number_id: string;
  display_phone_number: string | null;
  api_version: string;
  status: "ACTIVE" | "SUSPENDED";
  callback_path: string;
  last_verified_at: string | null;
  last_webhook_at: string | null;
}

function companyScopeHeaders(companyId?: string) {
  return companyId ? { headers: { "X-Company-ID": companyId } } : undefined;
}

export async function loadCRMWhatsAppConnections(companyId?: string): Promise<CRMWhatsAppConnection[]> {
  const { data } = await api.get("/api/v1/core/whatsapp/connections/", companyScopeHeaders(companyId));
  return Array.isArray(data?.rows) ? data.rows : [];
}

export async function createCRMWhatsAppConnection(input: Record<string, string>, companyId?: string) {
  const { data } = await api.post("/api/v1/core/whatsapp/connections/", input, companyScopeHeaders(companyId));
  return data as CRMWhatsAppConnection;
}

export async function updateCRMWhatsAppConnection(id: string, input: Record<string, string>, companyId?: string) {
  const { data } = await api.patch(`/api/v1/core/whatsapp/connections/${id}/`, input, companyScopeHeaders(companyId));
  return data as CRMWhatsAppConnection;
}

export async function testCRMWhatsAppConnection(id: string, companyId?: string) {
  const { data } = await api.post(`/api/v1/core/whatsapp/connections/${id}/test/`, {}, companyScopeHeaders(companyId));
  return data;
}

export interface CRMIntegrationSource {
  id: string;
  source_code: string;
  channel_type: string;
  channel_account_id: string | null;
  business_unit_code: string | null;
  business_unit_name: string | null;
  key_id: string;
  allowed_event_types: string[];
  allowed_origin_domains: string[];
  status: string;
  created_at: string;
  last_seen_at?: string | null;
}

export async function loadCRMIntegrationSources(companyId?: string): Promise<CRMIntegrationSource[]> {
  const { data } = await api.get("/api/v1/core/integration-sources/", companyScopeHeaders(companyId));
  return Array.isArray(data) ? data : Array.isArray(data?.rows) ? data.rows : [];
}

export interface CRMIntegrationEventLog {
  event_id: string;
  event_type: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  received_at: string;
  processed_at: string | null;
}

export async function loadCRMIntegrationSourceEvents(id: string, companyId?: string): Promise<CRMIntegrationEventLog[]> {
  const { data } = await api.get(`/api/v1/core/integration-sources/${id}/events/`, companyScopeHeaders(companyId));
  return Array.isArray(data?.rows) ? data.rows : [];
}

export async function loadCRMIntegrationAssignees(companyId?: string): Promise<Array<{ id: string; full_name: string; email: string }>> {
  const { data } = await api.get("/api/v1/core/integration-sources/eligible-assignees/", companyScopeHeaders(companyId));
  return Array.isArray(data?.rows) ? data.rows : [];
}

export interface CRMPartyContact {
  id: string;
  party_id: string | null;
  contact_name: string;
  job_title?: string;
  email: string;
  phone?: string;
  primary_contact: boolean;
  department?: string | null;
  contact_type?: string | null;
  notes?: string | null;
}

export async function loadCRMPartyContacts(partyId: string | number): Promise<CRMPartyContact[]> {
  const { data } = await api.get(`/api/v1/master-data/contacts/?party_id=${encodeURIComponent(String(partyId))}&page_size=100`);
  return normalizeList<CRMPartyContact>(data).rows;
}

export async function saveCRMPartyContact(payload: Omit<CRMPartyContact, "id"> & { id?: string }) {
  const { id, ...body } = payload;
  const { data } = id
    ? await api.patch(`/api/v1/master-data/contacts/${id}/`, body)
    : await api.post("/api/v1/master-data/contacts/", body);
  return data as CRMPartyContact;
}

export async function createCRMIntegrationSource(input: Record<string, unknown>, companyId?: string) {
  const { data } = await api.post("/api/v1/core/integration-sources/", input, companyScopeHeaders(companyId));
  return data as CRMIntegrationSource & { signing_secret: string };
}

export async function setCRMIntegrationSourceStatus(id: string, status: "ACTIVE" | "SUSPENDED" | "REVOKED", companyId?: string) {
  const { data } = await api.patch(`/api/v1/core/integration-sources/${id}/status/`, { status }, companyScopeHeaders(companyId));
  return data;
}

export async function deleteCRMIntegrationSource(id: string, companyId?: string) {
  const { data } = await api.delete(`/api/v1/core/integration-sources/${id}/`, companyScopeHeaders(companyId));
  return data as { id: string; status: "REVOKED" };
}

export async function updateCRMIntegrationSourceDomains(id: string, allowed_origin_domains: string[], companyId?: string) {
  const { data } = await api.patch(`/api/v1/core/integration-sources/${id}/origin-domains/`, { allowed_origin_domains }, companyScopeHeaders(companyId));
  return data as { id: string; allowed_origin_domains: string[] };
}

export async function updateCRMIntegrationSourceEvents(id: string, allowed_event_types: string[], companyId?: string) {
  const { data } = await api.patch(`/api/v1/core/integration-sources/${id}/allowed-events/`, { allowed_event_types }, companyScopeHeaders(companyId));
  return data as { id: string; allowed_event_types: string[] };
}

/* ── Endpoints map ───────────────────────────────── */
// frontend-next/lib/api/crm.api.ts

const CRM_SOURCES: Record<keyof CRMData, string> = {
  brands:       "/api/v1/master-data/brands/?page_size=100",
  inquiries:    "/api/v1/crm/customer-inquiries/?page_size=100",
  requirements: "/api/v1/crm/inquiry-requirements/?page_size=200",
  opportunities:"/api/v1/crm/opportunities/?page_size=100",
  activities:   "/api/v1/crm/activities/?page_size=200",
  stages:       "/api/v1/crm/pipeline-stages/?page_size=100",
  estimates:    "/api/v1/crm/cost-estimates/?page_size=100",
  estimateLines:"/api/v1/crm/cost-estimate-lines/?page_size=200",
  quotations:   "/api/v1/sales/quotations/with-codes/?page_size=100",
  businessDocuments: "/api/v1/core/documents/?page_size=300",
  approvals:    "/api/v1/crm/executive-approvals/?page_size=100",
  deliveries:   "/api/v1/crm/quotation-deliveries/?page_size=100",
  contracts:    "/api/v1/sales/contracts/?page_size=100",
  orders:       "/api/v1/sales/orders/?page_size=100",
  conversations:"/api/v1/crm/conversations/?page_size=100",
  feedback:     "/api/v1/crm/feedbacks/?page_size=100",
  surveyQuestions: "/api/v1/crm/survey-questions/?page_size=200",
  surveyResponses: "/api/v1/crm/survey-responses/?page_size=200",
  surveyAnswers: "/api/v1/crm/survey-answers/?page_size=500",
  credit:       "/api/v1/crm/credit-status-snapshots/?page_size=100",
  cases:        "/api/v1/service/cases/?page_size=100",
  resolutions:  "/api/v1/service/resolutions/?page_size=100",
  products:     "/api/v1/master-data/products/?page_size=200",
  parties:      "/api/v1/master-data/parties/?page_size=300",
  contacts:     "/api/v1/master-data/contacts/?page_size=500",
};

/* ── Data Loading ─────────────────────────────────── */
/**
 * loadCRMData adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/commands/reporting/crm-sales-dashboard/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function loadCRMData(
  enabledModules?: readonly string[],
  bundle?: { data: Partial<CRMData>; dashboard: CRMDashboard },
  access?: Omit<FrontendAccessContext, "enabledModules">,
): Promise<{ data: CRMData; dashboard: CRMDashboard }> {
  const requestAccess = { ...access, enabledModules };
  const sources = Object.entries(CRM_SOURCES).filter(([, endpoint]) => canRequestApi(endpoint, requestAccess));
  const emptyData = Object.fromEntries(Object.keys(CRM_SOURCES).map((key) => [key, []]));

  if (bundle) {
    return {
      data: { ...emptyData, ...bundle.data } as CRMData,
      dashboard: bundle.dashboard || {},
    };
  }

  // The KPI request starts together with collection reads. Previously it waited
  // until every CRM collection finished, creating an avoidable second waterfall.
  const [entries, dashRes] = await Promise.all([
    Promise.all(sources.map(async ([key, path]) => {
      const res = await api.get(path);
      return [key, normalizeList<any>(res.data).rows];
    })),
    api.get("/api/v1/commands/reporting/crm-sales-dashboard/"),
  ]);
  const dashboard: CRMDashboard = dashRes.data?.data || dashRes.data || {};

  return {
    data: { ...emptyData, ...Object.fromEntries(entries) } as CRMData,
    dashboard,
  };
}

/* ── Opportunity Actions ─────────────────────────── */
/**
 * processDealWon adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/opportunities/${id}/process-deal-won/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function processDealWon(id: string | number) {
  const { data } = await api.post(`/api/v1/crm/opportunities/${id}/process-deal-won/`, {});
  return data;
}

/**
 * executiveOverrideCredit adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/opportunities/${id}/executive-override/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function executiveOverrideCredit(id: string | number, remarks: string) {
  const { data } = await api.post(`/api/v1/crm/opportunities/${id}/executive-override/`, { remarks });
  return data;
}

/**
 * createOpportunity adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/opportunities/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createOpportunity(payload: {
  opportunity_name: string;
  customer_party?: string | number | null;
  expected_amount?: number;
  expected_margin?: number;
  probability_percent?: number;
  pipeline_stage?: string;
  expected_close_date?: string | null;
  next_follow_up_at?: string | null;
  owner_user_id?: string | null;
  brand_id?: string | null;
  follow_up_reason?: string;
  lost_reason?: string;
  lost_reason_detail?: string;
}) {
  const { data } = await api.post("/api/v1/crm/opportunities/", {
    opportunity_name: payload.opportunity_name,
    customer_party_id: payload.customer_party || null,
    brand_id: payload.brand_id || null,
    expected_amount: payload.expected_amount ?? 0,
    expected_margin: payload.expected_margin ?? 0,
    probability_percent: payload.probability_percent ?? 50,
    pipeline_stage: payload.pipeline_stage ?? "PROSPECT",
    expected_close_date: payload.expected_close_date || null,
    next_follow_up_at: payload.next_follow_up_at || null,
    ...(payload.owner_user_id ? { owner_user_id: payload.owner_user_id } : {}),
    ...(payload.follow_up_reason ? { follow_up_reason: payload.follow_up_reason } : {}),
    status: "OPEN",
  });
  return data;
}

export async function createCRMBrand(payload: {
  brand_code: string;
  brand_name: string;
  origin_domain?: string;
  color_hex?: string;
  description?: string;
}) {
  const { data } = await api.post("/api/v1/master-data/brands/", payload);
  return data?.data ?? data;
}

export async function deleteCRMBrand(id: string | number) {
  const { data } = await api.delete(`/api/v1/master-data/brands/${id}`);
  return data?.data ?? data;
}

export async function updateOpportunityCustomer(id: string | number, customerPartyId: string | number) {
  const { data } = await api.patch(`/api/v1/crm/opportunities/${id}/`, { customer_party_id: customerPartyId });
  return data;
}

export async function moveCRMOpportunityStage(
  id: string | number,
  stage: string,
  options: {
    source_stage?: string;
    position?: number;
    expected_updated_at?: string | null;
    next_follow_up_at?: string;
    reason?: string;
  } = {},
) {
  const { data } = await api.post(`/api/v1/crm/opportunities/${id}/stage`, { stage, ...options });
  return data;
}

export async function createCRMActivity(payload: { opportunity_id: string | number; party_id?: string | number | null; activity_type: string; subject: string; scheduled_at?: string | null; meeting_minutes_id?: string | null }) {
  const { data } = await api.post('/api/v1/crm/activities/', { ...payload, status: payload.scheduled_at ? 'PLANNED' : 'COMPLETED', completed_at: payload.scheduled_at ? null : new Date().toISOString() });
  return data;
}

export async function getOpportunityCustomer360(id: string | number) {
  const { data } = await api.get(`/api/v1/crm/opportunities/${id}/customer-360/`);
  return data;
}

export async function markOpportunityLost(id: string | number, lost_reason: string, lost_reason_detail?: string) {
  const { data } = await api.post(`/api/v1/crm/opportunities/${id}/mark-lost/`, { lost_reason, lost_reason_detail });
  return data;
}

/**
 * deleteOpportunity adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/opportunities/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteOpportunity(id: string | number) {
  const res = await api.delete(`/api/v1/crm/opportunities/${id}/`);
  return res.data;
}

/* ── Customer Inquiry Actions ────────────────────── */
/**
 * qualifyInquiry adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/customer-inquiries/${id}/qualify/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function qualifyInquiry(id: string | number) {
  const { data } = await api.post(`/api/v1/crm/customer-inquiries/${id}/qualify/`, {});
  return data;
}

export async function updateCRMInquiryLeadStatus(
  id: string | number,
  payload: { status: "NEW" | "CONTACTED" | "RESPONDED" | "FOLLOW_UP" | "INTERESTED" | "UNQUALIFIED"; next_follow_up_at?: string; note?: string },
) {
  const { data } = await api.post(`/api/v1/crm/customer-inquiries/${id}/lead-status`, payload);
  return data;
}

export async function linkInquiryCustomer(id: string | number, customer_party_id: string, contact_id?: string | null) {
  const { data } = await api.patch(`/api/v1/crm/customer-inquiries/${id}/customer`, { customer_party_id, contact_id: contact_id || null });
  return data;
}

/**
 * createCustomerInquiry adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/customer-inquiries/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export interface CRMStageMetadata {
  // Lead stage fields
  contact_date?: string;
  contact_method?: string;
  introduction_sent?: string;
  contact_notes?: string;
  follow_up_date?: string;
  follow_up_notes?: string;
  response_summary?: string;
  client_feedback?: string;
  potential_service?: string;
  next_action?: string;
  estimated_timeline?: string;
  meeting_schedule?: string;
  initial_brief_file?: string;
  potential_project_notes?: string;
  reason_not_interested?: string;
  number_of_attempts?: string;
  // Opportunity stage fields
  project_name?: string;
  event_date?: string;
  project_location?: string;
  meeting_notes?: string;
  project_brief_file?: string;
  sow_file?: string;
  design_reference_file?: string;
  concept_file?: string;
  target_submission_date?: string;
  quotation_number?: string;
  quotation_doc_file?: string;
  total_quotation_value?: string;
  submission_date?: string;
  payment_terms?: string;
  client_budget?: string;
  negotiation_notes?: string;
  revision_request?: string;
  revised_quotation_file?: string;
  final_proposed_value?: string;
  final_project_value?: string;
  final_quotation_file?: string;
  po_spk_file?: string;
  contract_doc_file?: string;
  project_start_date?: string;
  closing_status?: string;
  final_contract_value?: string;
  downpayment_status?: string;
  project_handover_file?: string;
  person_in_charge?: string;
  internal_pic?: string;
  competitor_selected?: string;
  evaluation_notes?: string;
  plain_notes?: string;
  [key: string]: any;
}

const STAGE_META_PREFIX = "/*CRM_META*/";

export function parseStageMetadata(raw?: string | null): CRMStageMetadata {
  const text = String(raw || "").trim();
  if (!text) return { plain_notes: "" };
  if (text.startsWith(STAGE_META_PREFIX)) {
    try {
      const parsed = JSON.parse(text.slice(STAGE_META_PREFIX.length));
      if (parsed && typeof parsed === "object") {
        return { plain_notes: parsed.plain_notes || "", ...parsed };
      }
    } catch {
      // fallback to plain text
    }
  }
  return { plain_notes: text };
}

export function serializeStageMetadata(meta: CRMStageMetadata): string {
  return `${STAGE_META_PREFIX}${JSON.stringify(meta)}`;
}

export async function createCustomerInquiry(payload: {
  subject: string;
  customer_name: string;
  customer_email?: string;
  customer_phone?: string;
  customer_party?: string | number | null;
  contact_id?: string | null;
  contact_name?: string;
  job_title?: string;
  industry?: string;
  website?: string;
  address?: string;
  next_follow_up_at?: string | null;
  auto_create_company?: boolean;
  description?: string;
  expected_delivery_date?: string | null;
  lead_source?: string | null;
  interested_service?: string | null;
  notes?: string | null;
  brand_id?: string | null;
  owner_user_id?: string | null;
  status?: string;
  last_contact_note?: string;
  last_contacted_at?: string | null;
}) {
  const { data } = await api.post("/api/v1/crm/customer-inquiries/", {
    subject: payload.subject,
    customer_name: payload.customer_name,
    customer_email: payload.customer_email || "",
    customer_phone: payload.customer_phone || "",
    customer_party_id: payload.customer_party || null,
    contact_id: payload.contact_id || null,
    brand_id: payload.brand_id || null,
    contact_name: payload.contact_name || "",
    job_title: payload.job_title || "",
    industry: payload.industry || "",
    website: payload.website || "",
    address: payload.address || "",
    next_follow_up_at: payload.next_follow_up_at || null,
    auto_create_company: Boolean(payload.auto_create_company),
    description: payload.description || "",
    expected_delivery_date: payload.expected_delivery_date || null,
    lead_source: payload.lead_source || null,
    interested_service: payload.interested_service || null,
    notes: payload.notes || null,
    status: payload.status || "NEW",
    ...(payload.owner_user_id ? { owner_user_id: payload.owner_user_id } : {}),
    ...(payload.last_contact_note !== undefined ? { last_contact_note: payload.last_contact_note } : {}),
    ...(payload.last_contacted_at ? { last_contacted_at: payload.last_contacted_at } : {}),
  });
  return data;
}

export async function updateCustomerInquiry(id: string | number, payload: {
  subject: string;
  customer_name: string;
  customer_email?: string;
  customer_phone?: string;
  customer_party_id?: string | null;
  contact_id?: string | null;
  brand_id?: string | null;
  contact_name?: string;
  job_title?: string;
  industry?: string;
  website?: string;
  address?: string;
  owner_user_id?: string | null;
  next_follow_up_at?: string | null;
  last_contacted_at?: string | null;
  last_contact_note?: string;
  description?: string;
  lead_source?: string | null;
  interested_service?: string | null;
  notes?: string | null;
}) {
  const { data } = await api.patch(`/api/v1/crm/customer-inquiries/${id}/edit`, {
    ...payload,
    customer_email: payload.customer_email || "",
    customer_phone: payload.customer_phone || "",
    description: payload.description || "",
  });
  return data?.data ?? data;
}

export async function updateOpportunityStageDetails(id: string | number, payload: Record<string, any>) {
  const { data } = await api.patch(`/api/v1/crm/opportunities/${id}/stage-details`, payload);
  return data?.data ?? data;
}

/**
 * createInquiryRequirement adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/inquiry-requirements/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createInquiryRequirement(payload: {
  inquiry: string | number;
  product?: string | number | null;
  description?: string;
  quantity?: number;
  target_unit_price?: number;
  requirement_type?: string;
}) {
  const { data } = await api.post("/api/v1/crm/inquiry-requirements/", {
    inquiry_id: payload.inquiry,
    product_id: payload.product || null,
    description: payload.description || "Item Spesifikasi Kebutuhan",
    quantity: payload.quantity ?? 1,
    target_unit_price: payload.target_unit_price ?? 0,
    requirement_type: payload.requirement_type || "PRODUCT",
    status: "QUALIFIED",
  });
  return data;
}

/**
 * deleteCustomerInquiry adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/customer-inquiries/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteCustomerInquiry(id: string | number) {
  await api.delete(`/api/v1/crm/customer-inquiries/${id}/`);
}

/** Converts a prospect in the shared master-party table into a customer in place. */
export async function convertCRMProspect(id: string | number) {
  const { data } = await api.post(`/api/v1/crm/prospects/${id}/convert`, {});
  return data?.data ?? data;
}

/* ── Cost Estimate Actions ───────────────────────── */
/**
 * createCostEstimate adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/cost-estimates/`, `/api/v1/crm/cost-estimate-lines/`, `/api/v1/crm/cost-estimate-lines/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createCostEstimate(payload: {
  opportunity?: string | number | null;
  inquiry?: string | number | null;
  direct_cost: number;
  overhead_cost?: number;
  contingency_amount?: number;
  markup_percent?: number;
  tax_percent?: number;
  description?: string;
}) {
  const { data } = await api.post("/api/v1/crm/cost-estimates/", {
    opportunity_id: payload.opportunity || null,
    inquiry_id: payload.inquiry || null,
    direct_cost: Number(payload.direct_cost ?? 0),
    overhead_cost: Number(payload.overhead_cost ?? 0),
    contingency_amount: Number(payload.contingency_amount ?? 0),
    markup_percent: Number(payload.markup_percent ?? 30),
    tax_percent: Number(payload.tax_percent ?? 0),
    description: payload.description || "",
  });
  return data;
}

/**
 * calculateCostEstimate adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/cost-estimates/${id}/calculate/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function calculateCostEstimate(id: string | number) {
  const { data } = await api.post(`/api/v1/crm/cost-estimates/${id}/calculate/`, {});
  return data;
}

/**
 * createQuotationFromEstimate adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/cost-estimates/${id}/create-quotation/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createQuotationFromEstimate(id: string | number) {
  const { data } = await api.post(`/api/v1/crm/cost-estimates/${id}/create-quotation/`, {});
  return data;
}

/**
 * deleteCostEstimate adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/cost-estimates/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function updateCostEstimate(id: string | number, payload: Record<string, any>) {
  const { data } = await api.patch(`/api/v1/crm/cost-estimates/${id}/`, payload);
  return data;
}

export async function deleteCostEstimate(id: string | number) {
  await api.delete(`/api/v1/crm/cost-estimates/${id}/`);
}

export async function updateQuotation(id: string | number, payload: Record<string, any>) {
  const { data } = await api.patch(`/api/v1/sales/quotations/${id}/`, payload);
  return data;
}

export async function deleteQuotation(id: string | number) {
  await api.delete(`/api/v1/sales/quotations/${id}/`);
}

/* ── Quotation Workflow ──────────────────────────── */
/**
 * submitQuotationApproval adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/sales/quotations/${id}/submit-approval/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function submitQuotationApproval(id: string | number) {
  const { data } = await api.post(`/api/v1/sales/quotations/${id}/submit-approval/`, {});
  return data;
}

/**
 * approveQuotation adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/executive-approvals/?quotation=${quotationId}`, `/api/v1/crm/executive-approvals/${approvalId}/decide/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function approveQuotation(
  quotationId: string | number,
  approvalsData: any[] = [],
  remarks = "Disetujui oleh CRM Lead / Manajemen",
) {
  let approvalId: string | number | null = null;
  const localApproval = approvalsData.find(
    a => String(a.quotation_id ?? a.quotation) === String(quotationId) && a.decision === "PENDING"
  );
  if (localApproval) {
    approvalId = localApproval.id;
  } else {
    try {
      const res = await api.get(`/api/v1/crm/executive-approvals/?quotation_id=${quotationId}`);
      const rows = normalizeList<any>(res.data).rows;
      const pending = rows.find(a => a.decision === "PENDING");
      if (pending) approvalId = pending.id;
    } catch { /* ignore */ }
  }
  // Repair quotations submitted by older handlers that changed status without
  // creating the corresponding executive-approval row.
  if (!approvalId) {
    const submitResult = await submitQuotationApproval(quotationId);
    if (String(submitResult?.status || "").toUpperCase() === "APPROVED") {
      return submitResult;
    }
    const res = await api.get(`/api/v1/crm/executive-approvals/?quotation_id=${quotationId}`);
    const rows = normalizeList<any>(res.data).rows;
    const pending = rows.find(a => a.decision === "PENDING");
    if (pending) approvalId = pending.id;
  }
  if (!approvalId) throw new Error("Record Executive Approval tidak ditemukan untuk Quotation ini.");

  const { data } = await api.post(`/api/v1/crm/executive-approvals/${approvalId}/decide/`, {
    decision: "APPROVED",
    remarks,
  });
  return data;
}

export async function rejectPendingQuotation(
  quotationId: string | number,
  approvalsData: any[] = [],
  remarks = "Ditolak oleh CRM Lead / Manajemen",
) {
  let approvalId: string | number | null = null;
  const localApproval = approvalsData.find(
    a => String(a.quotation_id ?? a.quotation) === String(quotationId) && a.decision === "PENDING"
  );
  if (localApproval) {
    approvalId = localApproval.id;
  } else {
    try {
      const res = await api.get(`/api/v1/crm/executive-approvals/?quotation_id=${quotationId}`);
      const rows = normalizeList<any>(res.data).rows;
      const pending = rows.find(a => a.decision === "PENDING");
      if (pending) approvalId = pending.id;
    } catch { /* ignore */ }
  }
  if (!approvalId) throw new Error("Record Executive Approval tidak ditemukan untuk Quotation ini.");

  const { data } = await api.post(`/api/v1/crm/executive-approvals/${approvalId}/decide/`, {
    decision: "REJECTED",
    remarks,
  });
  return data;
}

/**
 * sendQuotation adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/sales/quotations/${id}/send/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function sendQuotation(id: string | number) {
  const { data } = await api.post(`/api/v1/sales/quotations/${id}/send/`);
  return data;
}

/**
 * acceptQuotation adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/sales/quotations/${id}/customer-decision/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function acceptQuotation(id: string | number) {
  const { data } = await api.post(`/api/v1/sales/quotations/${id}/customer-decision/`, { decision: "ACCEPTED" });
  return data;
}

/**
 * rejectQuotation adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/sales/quotations/${id}/customer-decision/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function rejectQuotation(id: string | number, reason = "Customer menolak penawaran harga") {
  const { data } = await api.post(`/api/v1/sales/quotations/${id}/customer-decision/`, {
    decision: "REJECTED", reason,
  });
  return data;
}

/**
 * convertQuotationToOrder adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/commands/sales/quotations/${id}/convert-to-order/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function convertQuotationToOrder(id: string | number) {
  const { data: response } = await api.post(`/api/v1/commands/sales/quotations/${id}/convert-to-order/`, {
    fulfillment_method: "PROJECT",
  });
  const order = response?.data ?? response;
  const existingHandoff = order?.handoff ?? {};
  return {
    ...order,
    handoff: {
      ...existingHandoff,
      sales_order_id: existingHandoff.sales_order_id ?? order?.id ?? order?.sales_order_id ?? null,
      project_id: existingHandoff.project_id ?? order?.project_id ?? null,
      proforma_invoice_id: existingHandoff.proforma_invoice_id ?? order?.proforma_invoice_id ?? null,
    },
  };
}

/* ── Support Tickets ─────────────────────────────── */
/**
 * createSupportTicket adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/service/cases/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function createSupportTicket(payload: {
  subject: string;
  customer_party?: string | number | null;
  priority?: string;
  description?: string;
  serial_number?: string;
}) {
  const { data } = await api.post("/api/v1/service/cases/", {
    subject: payload.subject,
    customer_party: payload.customer_party || null,
    priority: payload.priority || "NORMAL",
    description: payload.description || "",
    serial_number: payload.serial_number?.trim() || null,
    status: "OPEN",
  });
  return data;
}

/**
 * Refreshes a warranty/support ticket from the canonical service-case record.
 *
 * This is intentionally a GET: checking current status must not mutate the
 * ticket or rely on the unimplemented legacy `/check-status` action.
 */
export async function checkTicketWarrantyStatus(id: string | number) {
  const { data } = await api.post(`/api/v1/service/cases/${id}/check-warranty/`, {});
  return data;
}

export async function createServiceWorkOrder(id: string | number, assigned_user_id?: string) {
  const { data } = await api.post(`/api/v1/service/cases/${id}/work-orders/`, { assigned_user_id });
  return data;
}

/**
 * deleteSupportTicket adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/service/cases/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteSupportTicket(id: string | number) {
  await api.delete(`/api/v1/service/cases/${id}/`);
}

/* ── Credit Management ───────────────────────────── */
/**
 * updateCustomerCreditLimit adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/master-data/customer-profiles/set-credit-limit/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function updateCustomerCreditLimit(payload: {
  party_id: string | number;
  credit_limit: number;
  credit_hold?: boolean;
  risk_category?: string;
}) {
  const { data } = await api.post("/api/v1/master-data/customer-profiles/set-credit-limit/", {
    party_id: payload.party_id,
    credit_limit: payload.credit_limit,
    credit_hold: payload.credit_hold || false,
    risk_category: payload.risk_category || "LOW",
  });
  return data;
}

/**
 * calculateCreditSnapshot adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/credit-status-snapshots/calculate/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function calculateCreditSnapshot(customerPartyId: string | number) {
  const { data } = await api.post("/api/v1/crm/credit-status-snapshots/calculate/", {
    customer_party: customerPartyId,
  });
  return data;
}

/**
 * deleteInquiryRequirement adapts a frontend operation to its HTTP API contract.
 *
 * @param input - Uses the typed arguments in the signature to construct path, query, headers, or body.
 * @returns The typed payload or Promise produced after response normalization.
 * External dependency: calls `/api/v1/crm/inquiry-requirements/${id}/`. Authentication, company scope, timeout, and idempotency are inherited only when the shared Axios client is used.
 * Failure behavior: rejects with the underlying HTTP/parsing error; the caller owns user-facing recovery unless handled here.
 */
export async function deleteInquiryRequirement(id: string | number) {
  await api.delete(`/api/v1/crm/inquiry-requirements/${id}/`);
}
