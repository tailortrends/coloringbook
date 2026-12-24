import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { CheckoutSuccessClient } from "@/components/CheckoutSuccessClient";
import { getStoreSettings } from "@/lib/db/repository";

export const metadata: Metadata = {
  title: "Order Status",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function CheckoutSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  const params = await searchParams;
  const settings = await getStoreSettings();
  return (
    <>
      <SiteHeader announcement={settings.announcementBanner} />
      <main id="main-content" className="page-shell">
        <div className="container narrow">
          <CheckoutSuccessClient sessionId={params.session_id || ""} />
        </div>
      </main>
      <SiteFooter supportEmail={settings.supportEmail} />
    </>
  );
}
