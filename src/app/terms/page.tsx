import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";
import { AMAZON_PAPERBACK_URL } from "@/lib/amazon";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Terms of Sale",
  description:
    "Terms of Sale for TailorMade Coloring Book digital PDF downloads, operated by Tailor Trends LLC.",
};

export default function TermsPage() {
  return (
    <LegalPageShell title="Terms of Sale">
      <p>
        These Terms of Sale apply to digital products sold by <strong>TailorMade Coloring Book</strong>,
        operated by <strong>Tailor Trends LLC</strong>.
      </p>

      <h2>Digital products</h2>
      <p>
        Checkout on this website sells downloadable digital PDF files with 40+ printable pages
        (44 pages total). Instant digital delivery begins after Stripe confirms payment. No physical
        book is printed or shipped for a digital purchase.
      </p>

      <h2>Paperback edition</h2>
      <p>
        A paperback edition (84 pages total, single-sided print edition) is sold separately on Amazon at{" "}
        <a href={AMAZON_PAPERBACK_URL} target="_blank" rel="noopener noreferrer" style={{ color: "var(--cyan)" }}>
          {AMAZON_PAPERBACK_URL}
        </a>
        . Paperback orders, shipping, returns, and Amazon account issues are handled by Amazon, not by
        this storefront’s Stripe checkout.
      </p>

      <h2>Pricing and taxes</h2>
      <p>
        Digital PDF prices are shown in the visitor’s local currency when an approved country price
        applies, and otherwise in USD. The current flagship digital edition is $6.99 USD unless a
        different local price is shown on the product page. Applicable taxes, if enabled later after
        owner tax review, will be displayed at checkout before payment confirmation.
      </p>

      <h2>License</h2>
      <p>
        Digital files are licensed for personal, non-commercial use. Redistribution, resale, unauthorized
        sharing, and commercial reproduction are prohibited. See the{" "}
        <Link href="/license" style={{ color: "var(--cyan)" }}>
          Digital Download License
        </Link>
        .
      </p>

      <h2>Refunds</h2>
      <p>
        Digital download refund terms are described in the{" "}
        <Link href="/refunds" style={{ color: "var(--cyan)" }}>
          Refund Policy
        </Link>
        . Those terms do not limit consumer rights that cannot lawfully be excluded.
      </p>

      <h2>Technical requirements</h2>
      <p>
        You need an internet connection, a compatible PDF viewer, and a printer if you want to print pages
        at home. Screen and print colors may vary.
      </p>

      <h2>Acceptable use</h2>
      <p>
        You may not attempt to bypass download limits, share paid download links publicly, interfere with
        the storefront, or use the digital files except as allowed by the license.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms or a digital order may be sent to{" "}
        <a href="mailto:tailormadecoloringbook@gmail.com" style={{ color: "var(--cyan)" }}>
          tailormadecoloringbook@gmail.com
        </a>
        .
      </p>
    </LegalPageShell>
  );
}
