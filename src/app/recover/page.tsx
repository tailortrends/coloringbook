import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { RecoverForm } from "@/components/RecoverForm";
import { getStoreSettings } from "@/lib/db/repository";

export const metadata: Metadata = {
  title: "Recover Your Download",
  description: "Request a fresh secure download link for your TailorMade Coloring Book purchase.",
};

export const dynamic = "force-dynamic";

export default async function RecoverPage() {
  const settings = await getStoreSettings();
  return (
    <>
      <SiteHeader announcement={settings.announcementBanner} />
      <main id="main-content" className="page-shell">
        <div className="container narrow">
          <div className="card-surface">
            <span className="section-eyebrow eyebrow-left">DOWNLOAD RECOVERY</span>
            <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)", marginBottom: "0.5rem" }}>
              Lost your download link?
            </h1>
            <p style={{ color: "var(--text-muted)", marginBottom: "1.4rem" }}>
              If a download link expires or an email is lost, enter the email address you used at
              checkout. Eligible completed purchases receive a fresh secure access link. Recovery
              replaces the previous link and starts a new {settings.downloadExpiryDays}-day window.
              Downloads already used on the order still count toward the {settings.maxDownloads}-download
              limit. For your privacy, we always display a generic confirmation message whether or not
              an order matches.
            </p>
            <RecoverForm />
          </div>
        </div>
      </main>
      <SiteFooter supportEmail={settings.supportEmail} />
    </>
  );
}
