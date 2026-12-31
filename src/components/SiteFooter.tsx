import Link from "next/link";
import { BRAND_NAME, LEGAL_ENTITY, SUPPORT_EMAIL } from "@/lib/edition-specs";

interface SiteFooterProps {
  supportEmail?: string;
}

export function SiteFooter({
  supportEmail = SUPPORT_EMAIL,
}: SiteFooterProps) {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <span className="brand">
              <span className="brand-mark" aria-hidden="true">✦</span>
              <span className="brand-title">{BRAND_NAME}</span>
            </span>
            <p className="footer-tagline">Little explorers. Big adventures.</p>
            <p>
              Imaginative coloring and activity books for curious young explorers.
              Independent books published by {LEGAL_ENTITY}.
            </p>
          </div>

          <div className="footer-columns">
            <nav className="footer-col" aria-label="Explore">
              <h2>Explore</h2>
              <Link href="/products/space-explorers">Space Explorers</Link>
              <Link href="/#free-sample">Free Sample Pages</Link>
              <Link href="/#look-inside">Look Inside</Link>
              <Link href="/#meet-crew">Meet the Crew</Link>
              <a href="https://www.amazon.com/dp/B0HWPW788N" target="_blank" rel="noopener noreferrer">
                Buy Paperback on Amazon ↗
              </a>
            </nav>
            <nav className="footer-col" aria-label="Customer Support">
              <h2>Customer Support</h2>
              <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
              <Link href="/recover">Recover a Download</Link>
              <Link href="/support">Support</Link>
              <Link href="/#faq">FAQ</Link>
            </nav>
            <nav className="footer-col" aria-label="Information">
              <h2>Information</h2>
              <Link href="/privacy">Privacy Policy</Link>
              <Link href="/terms">Terms of Sale</Link>
              <Link href="/license">Download License</Link>
              <Link href="/refunds">Refund Policy</Link>
            </nav>
          </div>
        </div>

        <div className="footer-bottom">
          <span>© 2026 {LEGAL_ENTITY}. All rights reserved.</span>
        </div>
      </div>
    </footer>
  );
}
