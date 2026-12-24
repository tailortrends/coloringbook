import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { getStoreSettings } from "@/lib/db/repository";

export async function LegalPageShell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const settings = await getStoreSettings();
  return (
    <>
      <SiteHeader announcement={settings.announcementBanner} />
      <main id="main-content" className="page-shell">
        <div className="container narrow">
          <article className="card-surface legal-prose">
            <span className="draft-pill">Draft — Pending Owner &amp; Legal Review</span>
            <h1>{title}</h1>
            {children}
          </article>
        </div>
      </main>
      <SiteFooter supportEmail={settings.supportEmail} />
    </>
  );
}
