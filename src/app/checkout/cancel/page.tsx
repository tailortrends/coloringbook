import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { getStoreSettings } from "@/lib/db/repository";

export const metadata: Metadata = {
  title: "Checkout Canceled",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function CheckoutCancelPage() {
  const settings = await getStoreSettings();
  return (
    <>
      <SiteHeader announcement={settings.announcementBanner} />
      <main id="main-content" className="page-shell">
        <div className="container narrow">
          <div className="card-surface" style={{ textAlign: "center" }}>
            <span className="section-eyebrow">CHECKOUT CANCELED</span>
            <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)", fontSize: "clamp(1.85rem, 3vw, 2.4rem)" }}>
              Your adventure is still waiting.
            </h1>
            <p style={{ color: "var(--text-muted)", marginTop: "0.75rem" }}>
              No completed purchase was confirmed. You can return to the coloring book whenever you’re ready.
            </p>
            <div style={{ marginTop: "1.6rem", display: "flex", justifyContent: "center", flexWrap: "wrap", gap: "0.85rem" }}>
              <Link href="/products/space-explorers" className="btn-gold">
                Return to the Book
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
