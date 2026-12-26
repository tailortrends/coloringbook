import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { getStoreSettings } from "@/lib/db/repository";

export const metadata: Metadata = {
  title: "Support & Troubleshooting",
  description: "Help with downloading, opening, and printing your TailorMade Coloring Book PDF.",
};

export const dynamic = "force-dynamic";

export default async function SupportPage() {
  const settings = await getStoreSettings();
  return (
    <>
      <SiteHeader announcement={settings.announcementBanner} />
      <main id="main-content" className="page-shell">
        <div className="container narrow">
          <article className="card-surface legal-prose">
            <h1>Customer Support</h1>
            <p>
              Need help accessing or printing your digital coloring book? Email us at{" "}
              <a href={`mailto:${settings.supportEmail}`} style={{ color: "var(--cyan)" }}>
                {settings.supportEmail}
              </a>{" "}
              and include your order number (for example, <code>TMCB-YYYYMMDD-XXXXXX</code>) if you have it.
            </p>

            <h2>Quick Help</h2>
            <ul>
              <li>
                <strong>Email not received:</strong> Check your spam/promotions folder, or request a
                fresh link on our{" "}
                <Link href="/recover" style={{ color: "var(--cyan)" }}>Download Recovery page</Link>.
              </li>
              <li>
                <strong>Link expired:</strong> Request a new link via Download Recovery. Eligible
                completed purchases receive a fresh secure access link that starts a new download window.
              </li>
              <li>
                <strong>Download limit reached:</strong> Recovery issues a new link, but downloads already
                used on the order still count toward the download limit. Email support with your order
                number if you need help.
              </li>
              <li>
                <strong>Downloaded file won’t open:</strong> Make sure the file finished downloading
                completely and open it with Adobe Acrobat Reader, Apple Preview, Chrome, or Edge.
              </li>
              <li>
                <strong>Can’t find the downloaded file on mobile or desktop:</strong> Check your
                browser’s Downloads menu or your device’s Files / Downloads folder.
              </li>
              <li>
                <strong>Printing size looks wrong:</strong> In your print dialog, switch between{" "}
                <em>Actual Size</em> and <em>Fit to Page</em> and inspect the preview before printing.
              </li>
              <li>
                <strong>Pages look blank:</strong> Update your PDF viewer or try opening the PDF in a
                desktop browser before printing.
              </li>
            </ul>
          </article>
        </div>
      </main>
      <SiteFooter supportEmail={settings.supportEmail} />
    </>
  );
}
