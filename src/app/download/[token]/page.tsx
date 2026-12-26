import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { validateDownloadToken } from "@/lib/download/service";
import { getStoreSettings } from "@/lib/db/repository";
import { formatBytes, formatDimensionsInches } from "@/lib/money";
import { DIGITAL_PDF_PAGE_COUNT_LABEL } from "@/lib/edition-specs";

export const metadata: Metadata = {
  title: "Download Your Coloring Book",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function DownloadPage(context: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await context.params;
  const settings = await getStoreSettings();
  const validation = await validateDownloadToken(token);

  if (!validation.ok) {
    return (
      <>
        <SiteHeader announcement={settings.announcementBanner} />
        <main id="main-content" className="page-shell">
          <div className="container narrow">
            <div className="card-surface" style={{ textAlign: "center" }}>
              <span className="badge badge-failed" style={{ marginBottom: "0.85rem" }}>
                Access Unavailable
              </span>
              <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)" }}>
                Download link unavailable
              </h1>
              <p style={{ color: "var(--text-muted)", marginTop: "0.75rem" }}>
                {validation.message}
              </p>
              <div style={{ marginTop: "1.5rem", display: "flex", justifyContent: "center", gap: "0.85rem", flexWrap: "wrap" }}>
                <Link href="/recover" className="btn-gold">
                  Request a New Link
                </Link>
                <Link href="/support" className="btn-glass">
                  Contact Support
                </Link>
              </div>
            </div>
          </div>
        </main>
        <SiteFooter supportEmail={settings.supportEmail} />
      </>
    );
  }

  const { order, product, asset, entitlement } = validation;
  const dimensions = formatDimensionsInches(asset.pageWidthPt, asset.pageHeightPt);
  const remaining = Math.max(0, entitlement.maximumDownloads - entitlement.downloadCount);

  return (
    <>
      <SiteHeader announcement={settings.announcementBanner} />
      <main id="main-content" className="page-shell">
        <div className="container narrow">
          <div className="card-surface">
            {(order.environment === "test" || asset.isTestEdition) && (
              <span className="badge badge-test" style={{ marginBottom: "0.85rem" }}>
                {asset.isTestEdition ? "Test Edition PDF — Placeholder Asset" : "Test Mode Order"}
              </span>
            )}
            <span className="section-eyebrow eyebrow-left">SECURE DIGITAL DOWNLOAD</span>
            <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)", fontSize: "clamp(1.85rem, 3vw, 2.35rem)" }}>
              Your cosmic adventure is ready.
            </h1>
            <p style={{ color: "var(--text-muted)", marginTop: "0.45rem" }}>
              <strong style={{ color: "#fff" }}>{product.title}</strong>
            </p>

            <dl className="specs-strip" style={{ marginTop: "1.25rem" }}>
              <div className="spec-item">
                <dt>Order Number</dt>
                <dd>{order.orderNumber}</dd>
              </div>
              <div className="spec-item">
                <dt>File Format</dt>
                <dd>PDF ({formatBytes(asset.sizeBytes)})</dd>
              </div>
              <div className="spec-item">
                <dt>Pages &amp; Size</dt>
                <dd>
                  {DIGITAL_PDF_PAGE_COUNT_LABEL}
                  {dimensions ? ` • ${dimensions}` : ""}
                </dd>
              </div>
              <div className="spec-item">
                <dt>Downloads Remaining</dt>
                <dd>
                  {remaining} of {entitlement.maximumDownloads}
                </dd>
              </div>
            </dl>

            <div style={{ marginTop: "1.6rem", display: "flex", flexWrap: "wrap", gap: "0.85rem", alignItems: "center" }}>
              <a
                href={`/api/download/${encodeURIComponent(token)}`}
                className="btn-gold btn-lg"
                download
              >
                Download Your Coloring Book (PDF)
              </a>
              <Link href="/support" className="btn-glass">
                Printing &amp; PDF Help
              </Link>
            </div>

            <div style={{ marginTop: "1.75rem", paddingTop: "1.25rem", borderTop: "1px solid var(--border-subtle)" }}>
              <h2 style={{ fontFamily: "var(--font-display)", color: "var(--cyan)", fontSize: "1.15rem", marginBottom: "0.6rem" }}>
                Quick printing instructions
              </h2>
              <ul style={{ paddingLeft: "1.25rem", color: "var(--text-muted)", fontSize: "0.9rem", display: "grid", gap: "0.4rem" }}>
                <li>Open the downloaded PDF in Adobe Acrobat, Apple Preview, or your browser’s built-in PDF viewer.</li>
                <li>Select the specific page numbers you want to print (or print the full file).</li>
                <li>Choose <strong>Actual Size</strong> or <strong>Fit to Page</strong> in your print dialog based on your paper size (US Letter or A4).</li>
                <li>For personal and household use only. Do not share or resell the PDF.</li>
              </ul>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter supportEmail={settings.supportEmail} />
    </>
  );
}
