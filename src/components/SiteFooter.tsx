import Link from "next/link";

interface SiteFooterProps {
  supportEmail?: string;
}

export function SiteFooter({
  supportEmail = "tailormadecoloringbook@gmail.com",
}: SiteFooterProps) {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <span className="brand">
              <span className="brand-mark" aria-hidden="true">✦</span>
              <span className="brand-title">Tailormade Coloring Book</span>
            </span>
            <p>
              Independent digital coloring and activity books published by Tailor Trends LLC.
              All sales are digital PDF downloads—no physical books are shipped.
            </p>
          </div>

          <nav className="footer-links" aria-label="Footer navigation">
            <Link href="/products/space-explorers">Space Explorers</Link>
            <Link href="/recover">Recover Download</Link>
            <Link href="/support">Support</Link>
            <Link href="/#faq">FAQ</Link>
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/terms">Terms of Sale</Link>
            <Link href="/license">Download License</Link>
            <Link href="/refunds">Refund Policy</Link>
          </nav>
        </div>

        <div className="footer-bottom">
          <span>© {year} Tailor Trends LLC • TailorMade Coloring Book</span>
          <span>
            Support: <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
          </span>
        </div>
      </div>
    </footer>
  );
}
