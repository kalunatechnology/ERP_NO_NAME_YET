"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import api from "@/lib/api/axios";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";

interface ActiveLegalDoc {
  doc_type: string;
  version: string;
  title?: string;
  effective_at?: string;
}

interface PublicGovernanceStatus {
  legal_entity_name?: string;
  legal_entity_address?: string;
  contact_email?: string;
  pic_name?: string;
  tdpse_number?: string;
  active_documents?: ActiveLegalDoc[];
}

export default function CookiePolicyPage() {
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
          pic_name: res.data?.pic_name,
          tdpse_number: res.data?.tdpse_number,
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
  const picName = statusData.pic_name?.trim() || dict.legalLinks.dpoLabel;
  const tdpseNumber = statusData.tdpse_number?.trim() || dict.common.pendingRegistration;
  const activeDoc = statusData.active_documents?.find(
    (doc) => String(doc.doc_type || "").toUpperCase() === "COOKIE_POLICY",
  );
  const docVersion = activeDoc?.version || "1.0";
  const effectiveDate = activeDoc?.effective_at
    ? new Date(activeDoc.effective_at).toLocaleDateString(locale === "en" ? "en-US" : "id-ID", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  const c = dict.cookiePolicy;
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
            <h1 className="mt-1 text-2xl font-black text-[#0F172A]">{c.title}</h1>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <LanguageSwitcher />
            <Link href="/login" className="text-xs font-semibold text-[#0876CD] hover:underline">
              {dict.common.backToLogin}
            </Link>
          </div>
        </div>

        <p className="mt-4 text-xs leading-6 text-slate-600">
          {c.introBeforeEntity} <strong>{entityName}</strong>
          {entityAddress ? ` (${entityAddress})` : ""} {c.introAfterEntity}
        </p>

        <section className="mt-6 space-y-4 text-xs leading-6 text-slate-600">
          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{c.s1Title}</h2>
            <p>{c.s1Body}</p>
            <div className="mt-2.5 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 font-bold">{c.tableName}</th>
                    <th className="px-3 py-2 font-bold">{c.tablePurpose}</th>
                    <th className="px-3 py-2 font-bold">{c.tableSecurity}</th>
                    <th className="px-3 py-2 font-bold">{c.tableDuration}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-800">access_token</td>
                    <td className="px-3 py-2">{c.accessTokenPurpose}</td>
                    <td className="px-3 py-2">HttpOnly, Secure (HTTPS), SameSite=Lax</td>
                    <td className="px-3 py-2">{c.accessTokenDuration}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-800">refresh_token</td>
                    <td className="px-3 py-2">{c.refreshTokenPurpose}</td>
                    <td className="px-3 py-2">HttpOnly, Secure (HTTPS), SameSite=Lax</td>
                    <td className="px-3 py-2">{c.refreshTokenDuration}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-800">erp_session</td>
                    <td className="px-3 py-2">{c.erpSessionPurpose}</td>
                    <td className="px-3 py-2">SameSite=Lax, Secure (HTTPS)</td>
                    <td className="px-3 py-2">{c.erpSessionDuration}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-800">NEXT_LOCALE</td>
                    <td className="px-3 py-2">{c.localeCookiePurpose}</td>
                    <td className="px-3 py-2">SameSite=Lax, Secure (HTTPS)</td>
                    <td className="px-3 py-2">{c.localeCookieDuration}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{c.s2Title}</h2>
            <p>{c.s2Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{c.s3Title}</h2>
            <p>{c.s3Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{c.s4Title}</h2>
            <p>{c.s4Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{c.s5Title}</h2>
            <p>
              {c.s5BodyPrefix} <strong>{picName}</strong> {c.s5BodyMiddle}{" "}
              <span className="font-semibold">{contactEmail}</span> {c.s5BodySuffix}{" "}
              <Link href="/dsr" className="font-semibold text-[#0876CD] hover:underline">
                {l.dsrForm}
              </Link>
              .
            </p>
          </div>
        </section>

        <div className="mt-8 border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              {l.operatorLabel}: <strong className="text-slate-800">{entityName}</strong> &bull; {l.dpoLabel}:{" "}
              <strong>{contactEmail}</strong>
            </span>
            <span>
              {l.tdpseLabel}: <strong className="font-mono text-slate-800">{tdpseNumber}</strong>
            </span>
          </div>
          <div className="flex flex-wrap gap-4 pt-1">
            <Link href="/privacy-policy" className="text-[#0876CD] hover:underline">{l.privacyPolicy}</Link>
            <Link href="/terms" className="text-[#0876CD] hover:underline">{l.terms}</Link>
            <Link href="/retention-policy" className="text-[#0876CD] hover:underline">{l.retentionPolicy}</Link>
            <Link href="/dsr" className="text-[#0876CD] hover:underline">{l.dsrForm}</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
