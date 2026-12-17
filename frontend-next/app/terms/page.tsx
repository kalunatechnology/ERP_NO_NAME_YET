"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import api from "@/lib/api/axios";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";

interface ActiveLegalDoc {
  doc_type: string;
  version: string;
  effective_at?: string;
}

interface PublicGovernanceStatus {
  legal_entity_name?: string;
  legal_entity_address?: string;
  contact_email?: string;
  tdpse_number?: string;
  website_status?: string;
  active_documents?: ActiveLegalDoc[];
}

export default function TermsPage() {
  const { locale, dict } = useLanguage();
  const [statusData, setStatusData] = useState<PublicGovernanceStatus>({});

  useEffect(() => {
    let active = true;
    api
      .get("/api/v1/governance/public/status")
      .then((res) => {
        if (!active) return;
        setStatusData({
          legal_entity_name: res.data?.legal_entity_name,
          legal_entity_address: res.data?.legal_entity_address,
          contact_email: res.data?.contact_email,
          tdpse_number: res.data?.tdpse_number,
          website_status: res.data?.website_status,
          active_documents: Array.isArray(res.data?.active_documents) ? res.data.active_documents : [],
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const entityName = statusData.legal_entity_name || "PT Arsalynk Teknologi Indonesia";
  const entityAddress = statusData.legal_entity_address?.trim();
  const contactEmail = statusData.contact_email || "privacy@arsalynk.com";
  const tdpseNumber = statusData.tdpse_number?.trim() || dict.common.pendingRegistration;
  const activeDoc = statusData.active_documents?.find(
    (doc) => String(doc.doc_type || "").toUpperCase() === "TERMS",
  );
  const docVersion = activeDoc?.version || "1.0";
  const effectiveDate = activeDoc?.effective_at
    ? new Date(activeDoc.effective_at).toLocaleDateString(locale === "en" ? "en-US" : "id-ID", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  const tm = dict.terms;
  const l = dict.legalLinks;

  return (
    <main className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-10 shadow-xs text-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#163D64]">
              {l.documentBadgePrefix} &bull; {l.versionLabel} {docVersion}
              {effectiveDate ? ` • ${l.effectiveSinceLabel} ${effectiveDate}` : ""}
            </span>
            <h1 className="mt-1 text-2xl font-black text-[#0F172A]">{tm.title}</h1>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <LanguageSwitcher />
            <Link href="/login" className="text-xs font-semibold text-[#0876CD] hover:underline">
              {dict.common.backToLogin}
            </Link>
          </div>
        </div>

        <section className="mt-6 space-y-4 text-xs leading-6 text-slate-600">
          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{tm.s1Title}</h2>
            <p>
              {tm.s1BodyPrefix} <strong>{entityName}</strong>
              {entityAddress ? ` (${entityAddress})` : ""} {tm.s1BodySuffix}
            </p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{tm.s2Title}</h2>
            <p>{tm.s2Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{tm.s3Title}</h2>
            <p>{tm.s3Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{tm.s4Title}</h2>
            <p>{tm.s4Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{tm.s5Title}</h2>
            <p>
              {tm.s5BodyPrefix} <span className="font-semibold">{contactEmail}</span>.
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {l.tdpseLabel}: <span className="font-semibold text-slate-700">{tdpseNumber}</span>
            </p>
          </div>
        </section>

        <div className="mt-8 flex flex-wrap gap-4 border-t border-slate-200 pt-4 text-xs text-slate-500">
          <Link href="/privacy-policy" className="text-[#0876CD] hover:underline">{l.privacyPolicy}</Link>
          <Link href="/cookie-policy" className="text-[#0876CD] hover:underline">{l.cookiePolicy}</Link>
          <Link href="/retention-policy" className="text-[#0876CD] hover:underline">{l.retentionPolicy}</Link>
          <Link href="/dsr" className="text-[#0876CD] hover:underline">{l.dsrForm}</Link>
        </div>
      </div>
    </main>
  );
}
