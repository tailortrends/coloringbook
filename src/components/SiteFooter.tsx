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
              Independent coloring and activity books published by Tailor Trends LLC.
              This storefront sells instant $6.99 printable PDF downloads with 40+ printable
              pages (44 pages total). The Amazon paperback is a separate 84-page single-sided
              print edition and is not shipped by this website.
            </p>
          </div>

          <nav className="footer-links" aria-label="Footer navigation">
            <Link href="/products/space-explorers">Space Explorers PDF</Link>
            <a href="https://www.amazon.com/dp/B0HWPW788N" target="_blank" rel="noopener noreferrer">
              Buy Paperback on Amazon
            </a>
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
