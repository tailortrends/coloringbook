import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Terms of Sale (Draft)",
};

export default function TermsPage() {
  return (
    <LegalPageShell title="Terms of Sale">
      <p>
        This draft Terms of Sale page requires owner and legal review before live sales are enabled.
      </p>
      <h2>Digital Products Only</h2>
      <p>
        All items sold on this storefront are downloadable digital PDF files. No physical book or printed item will be shipped.
      </p>
      <h2>Pricing &amp; Taxes</h2>
      <p>
        Prices are displayed in USD. Applicable taxes, if enabled in the future after owner tax review, will be displayed at checkout prior to payment confirmation.
      </p>
      <h2>Technical Requirements</h2>
      <p>
        Customers need an internet connection, a compatible PDF viewer, and access to a printer if printing pages at home. Screen and print colors may vary.
      </p>
    </LegalPageShell>
  );
}
