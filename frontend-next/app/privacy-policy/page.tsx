"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Printer } from "lucide-react";
import api from "@/lib/api/axios";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";
import { downloadElectronicDocumentCopy } from "@/lib/governance/legal-download";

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
  canonical_domain?: string;
  server_region?: string;
  website_status?: string;
  active_documents?: ActiveLegalDoc[];
}

export default function PrivacyPolicyPage() {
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
          canonical_domain: res.data?.canonical_domain,
          server_region: res.data?.server_region,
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
  const picName = statusData.pic_name?.trim() || dict.legalLinks.dpoLabel;
  const tdpseNumber = statusData.tdpse_number?.trim() || dict.common.pendingRegistration;
  const serverRegion = statusData.server_region?.trim() || "Indonesia / Asia-Pacific";
  const activeDoc = statusData.active_documents?.find(
    (doc) => String(doc.doc_type || "").toUpperCase() === "PRIVACY_POLICY",
  );
  const docVersion = activeDoc?.version || "1.0";
  const effectiveDate = activeDoc?.effective_at
    ? new Date(activeDoc.effective_at).toLocaleDateString(locale === "en" ? "en-US" : "id-ID", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  const p = dict.privacyPolicy;
  const l = dict.legalLinks;

  const handleDownloadCopy = () => {
    downloadElectronicDocumentCopy({
      filename: `MarkaSuite-Privacy-Policy-v${docVersion}-${locale}.html`,
      title: p.title,
      badge: l.documentBadgePrefix,
      version: docVersion,
      effectiveDate: effectiveDate ? `${l.effectiveSinceLabel} ${effectiveDate}` : null,
      entityName,
      entityAddress,
      contactEmail,
      tdpseNumber,
      downloadedAtLabel: l.downloadedAtLabel,
      locale,
      intro: `${p.introBeforeEntity} ${entityName}${entityAddress ? ` (${entityAddress})` : ""} ${p.introDpoPrefix} ${picName} (${contactEmail}).`,
      sections: [
        { title: p.s1Title, body: p.s1Body },
        { title: p.s2Title, body: `${p.s2BodyPrefix} ${entityName} ${p.s2BodyMiddle} ${entityName} ${p.s2BodySuffix}` },
        { title: p.s3Title, body: p.s3Body },
        { title: p.s4Title, body: p.s4Body },
        { title: p.s5Title, body: `${p.s5BodyPrefix} ${l.retentionPolicy}.` },
        { title: p.s6Title, body: `${p.s6BodyPrefix} ${serverRegion}. ${p.s6BodyMiddle} ${p.s6BodyProtection}` },
        { title: p.s7Title, body: `${p.s7BodyPrefix} ${entityName} ${p.s7BodySuffix}` },
        { title: p.s8Title, body: `${p.s8BodyPrefix} ${l.dsrForm} ${p.s8BodyMiddle} ${contactEmail}. ${p.s8BodySuffix}` },
        { title: p.s9Title, body: `${p.s9BodyPrefix} ${entityName} ${p.s9BodySuffix}` },
      ],
    });
  };

  return (
    <main className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 print:bg-white print:py-0">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-10 shadow-xs text-slate-800 print:border-none print:shadow-none print:p-0">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#163D64]">
              {l.documentBadgePrefix} &bull; {l.versionLabel} {docVersion}
              {effectiveDate ? ` • ${l.effectiveSinceLabel} ${effectiveDate}` : ""}
            </span>
            <h1 className="mt-1 text-2xl font-black text-[#0F172A]">{p.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0 print:hidden">
            <button
              type="button"
              onClick={handleDownloadCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-[#163D64] hover:bg-slate-100 cursor-pointer"
            >
              <Download size={13} />
              {l.downloadCopy}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-[#163D64] hover:bg-slate-100 cursor-pointer"
            >
              <Printer size={13} />
              {l.printSavePdf}
            </button>
            <LanguageSwitcher />
            <Link href="/login" className="text-xs font-semibold text-[#0876CD] hover:underline">
              {dict.common.backToLogin}
            </Link>
          </div>
        </div>

        <p className="mt-4 text-xs leading-6 text-slate-600">
          {p.introBeforeEntity} <strong>{entityName}</strong>
          {entityAddress ? ` (${entityAddress})` : ""} {p.introDpoPrefix} <strong>{picName}</strong> (
          <span className="font-semibold">{contactEmail}</span>).
        </p>

        <section className="mt-6 space-y-4 text-xs leading-6">
          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s1Title}</h2>
            <p className="text-slate-600">{p.s1Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s2Title}</h2>
            <p className="text-slate-600">
              {p.s2BodyPrefix} <strong>{entityName}</strong> {p.s2BodyMiddle} <strong>{entityName}</strong>{" "}
              {p.s2BodySuffix}
            </p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s3Title}</h2>
            <p className="text-slate-600">{p.s3Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s4Title}</h2>
            <p className="text-slate-600">{p.s4Body}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s5Title}</h2>
            <p className="text-slate-600">
              {p.s5BodyPrefix}{" "}
              <Link href="/retention-policy" className="font-semibold text-[#0876CD] hover:underline">
                {l.retentionPolicy}
              </Link>
              .
            </p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s6Title}</h2>
            <p className="text-slate-600">
              {p.s6BodyPrefix} <strong>{serverRegion}</strong>. {p.s6BodyMiddle}
            </p>
            <p className="mt-1.5 text-slate-600">{p.s6BodyProtection}</p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s7Title}</h2>
            <p className="text-slate-600">
              {p.s7BodyPrefix} <strong>{entityName}</strong> {p.s7BodySuffix}
            </p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s8Title}</h2>
            <p className="text-slate-600">
              {p.s8BodyPrefix}{" "}
              <Link href="/dsr" className="font-semibold text-[#0876CD] hover:underline">
                {l.dsrForm}
              </Link>{" "}
              {p.s8BodyMiddle} <span className="font-semibold">{contactEmail}</span>. {p.s8BodySuffix}
            </p>
          </div>

          <div>
            <h2 className="text-sm font-bold text-[#163D64]">{p.s9Title}</h2>
            <p className="text-slate-600">
              {p.s9BodyPrefix} <strong>{entityName}</strong> {p.s9BodySuffix}
            </p>
          </div>
        </section>

        <div className="mt-8 border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              {l.controllerLabel}: <strong className="text-slate-800">{entityName}</strong> &bull; {l.dpoLabel}:{" "}
              <strong>{picName}</strong> ({contactEmail})
            </span>
            <span>
              {l.tdpseLabel}: <strong className="font-mono text-slate-800">{tdpseNumber}</strong>
            </span>
          </div>
          {entityAddress && (
            <div className="text-[11px] text-slate-500">
              {l.legalAddressLabel}: {entityAddress}
            </div>
          )}
          <div className="flex flex-wrap gap-4 pt-1">
            <Link href="/terms" className="text-[#0876CD] hover:underline">{l.terms}</Link>
            <Link href="/cookie-policy" className="text-[#0876CD] hover:underline">{l.cookiePolicy}</Link>
            <Link href="/retention-policy" className="text-[#0876CD] hover:underline">{l.retentionPolicy}</Link>
            <Link href="/dsr" className="text-[#0876CD] hover:underline">{l.dsrForm}</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
