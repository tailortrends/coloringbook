import Link from "next/link";
import { AmazonPaperbackLink } from "@/components/AmazonPaperbackLink";
import { BRAND_NAME } from "@/lib/edition-specs";
import { formatUsd } from "@/lib/money";

interface SiteHeaderProps {
  priceCents?: number;
  priceFormatted?: string;
  announcement?: string;
  showTestBanner?: boolean;
  testPdfAttached?: boolean;
  ctaHref?: string;
}

export function SiteHeader({
  priceCents = 699,
  priceFormatted,
  announcement = "",
  showTestBanner = false,
  testPdfAttached = false,
  ctaHref = "/products/space-explorers",
}: SiteHeaderProps) {
  const displayPrice = priceFormatted || formatUsd(priceCents);
  return (
    <>
      {(showTestBanner || testPdfAttached) && (
        <div className="top-banner top-banner-test" role="status">
          {showTestBanner
            ? "TEST STOREFRONT MODE — No real payments are charged. Configure verified live credentials only when ready to launch."
            : "STAGING NOTICE — A test PDF is currently attached for review."}
          {showTestBanner && testPdfAttached ? " A test PDF is currently attached for staging review." : ""}
        </div>
      )}
      {announcement && (
        <div className="top-banner" role="status">
          {announcement}
        </div>
      )}
      <header className="site-nav" id="top">
        <div className="nav-inner">
          <Link href="/" className="brand" aria-label={`${BRAND_NAME} — home`}>
            <span className="brand-mark" aria-hidden="true">✦</span>
            <span className="brand-title">{BRAND_NAME}</span>
          </Link>

          <nav className="nav-links" aria-label="Primary navigation">
            <Link href="/#free-sample">Free Sample</Link>
            <Link href="/#look-inside">Look Inside</Link>
            <Link href="/#meet-crew">Meet the Crew</Link>
            <Link href="/#how-it-works">How It Works</Link>
            <Link href="/#faq">FAQ</Link>
          </nav>

          <div className="nav-cta-group">
            <Link href="/#free-sample" className="btn-glass btn-sm header-sample-link">
              Free sample
            </Link>
            <AmazonPaperbackLink size="sm" compactOnMobile />
            <Link
              href={ctaHref}
              className="btn-gold btn-sm"
              aria-label={`Get PDF — Digital Edition — ${displayPrice}`}
            >
              <span className="header-cta-desktop" aria-hidden="true">Digital Edition — {displayPrice}</span>
              <span className="header-cta-mobile" aria-hidden="true">Get PDF</span>
            </Link>
          </div>
        </div>
      </header>
    </>
  );
}
