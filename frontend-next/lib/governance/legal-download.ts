export interface PrintableLegalSection {
  title: string;
  body: string;
}

export interface ElectronicDocumentDownloadInput {
  filename: string;
  title: string;
  badge: string;
  version: string;
  effectiveDate?: string | null;
  entityName: string;
  entityAddress?: string;
  contactEmail: string;
  tdpseNumber: string;
  downloadedAtLabel: string;
  intro?: string;
  sections: PrintableLegalSection[];
  locale: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Generates a self-contained HTML copy of an electronic contract or legal notice
 * with version and download timestamp metadata (PP No. 80/2019 Article 56).
 */
export function downloadElectronicDocumentCopy(input: ElectronicDocumentDownloadInput): void {
  const downloadedAt = new Date().toLocaleString(input.locale === "en" ? "en-US" : "id-ID", {
    dateStyle: "long",
    timeStyle: "medium",
  });

  const sectionsHtml = input.sections
    .map(
      (section) => `
      <section style="margin-top:18px;">
        <h2 style="font-size:15px;color:#163D64;margin:0 0 6px 0;">${escapeHtml(section.title)}</h2>
        <p style="font-size:13px;line-height:1.65;color:#334155;margin:0;">${escapeHtml(section.body)}</p>
      </section>`,
    )
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="${input.locale === "en" ? "en" : "id"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.title)} — v${escapeHtml(input.version)}</title>
</head>
<body style="font-family:Arial,Helvetica,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px 16px;">
  <main style="max-width:820px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;">
    <div style="border-bottom:1px solid #e2e8f0;padding-bottom:16px;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#163D64;">
        ${escapeHtml(input.badge)} &bull; v${escapeHtml(input.version)}${input.effectiveDate ? ` &bull; ${escapeHtml(input.effectiveDate)}` : ""}
      </div>
      <h1 style="font-size:22px;margin:6px 0 0 0;color:#0f172a;">${escapeHtml(input.title)}</h1>
      <div style="font-size:11px;color:#64748b;margin-top:8px;">
        ${escapeHtml(input.downloadedAtLabel)}: <strong>${escapeHtml(downloadedAt)}</strong>
      </div>
    </div>
    ${input.intro ? `<p style="font-size:13px;line-height:1.65;color:#334155;margin-top:16px;">${escapeHtml(input.intro)}</p>` : ""}
    ${sectionsHtml}
    <footer style="margin-top:28px;border-top:1px solid #e2e8f0;padding-top:14px;font-size:11px;color:#475569;line-height:1.6;">
      <div><strong>${escapeHtml(input.entityName)}</strong>${input.entityAddress ? ` (${escapeHtml(input.entityAddress)})` : ""}</div>
      <div>Email: ${escapeHtml(input.contactEmail)} &bull; TDPSE: ${escapeHtml(input.tdpseNumber)}</div>
    </footer>
  </main>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = input.filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
