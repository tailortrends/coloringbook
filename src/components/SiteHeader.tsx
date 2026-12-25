import Link from "next/link";
import { AmazonPaperbackLink } from "@/components/AmazonPaperbackLink";
import { formatUsd } from "@/lib/money";

interface SiteHeaderProps {
  priceCents?: number;
  announcement?: string;
  showTestBanner?: boolean;
  ctaHref?: string;
}

export function SiteHeader({
  priceCents = 699,
  announcement = "",
  showTestBanner = false,
  ctaHref = "/products/space-explorers",
}: SiteHeaderProps) {
  return (
    <>
      {showTestBanner && (
        <div className="top-banner top-banner-test" role="status">
          TEST STOREFRONT MODE — No real payments are charged. Configure verified live credentials only when ready to launch.
        </div>
      )}
      {announcement && (
        <div className="top-banner" role="status">
          {announcement}
        </div>
      )}
      <header className="site-nav" id="top">
        <div className="nav-inner">
          <Link href="/" className="brand" aria-label="Tailormade Coloring Book — home">
            <span className="brand-mark" aria-hidden="true">✦</span>
            <span className="brand-title">Tailormade Coloring Book</span>
          </Link>

          <nav className="nav-links" aria-label="Primary navigation">
            <Link href="/#look-inside">Look Inside</Link>
            <Link href="/#meet-crew">Meet the Crew</Link>
            <Link href="/#how-it-works">How It Works</Link>
            <Link href="/#faq">FAQ</Link>
          </nav>

          <div className="nav-cta-group">
            <AmazonPaperbackLink size="sm" />
            <Link href={ctaHref} className="btn-gold btn-sm">
              Get PDF · {formatUsd(priceCents)}
            </Link>
          </div>
        </div>
      </header>
    </>
  );
}
