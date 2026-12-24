import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Privacy Policy (Draft)",
};

export default function PrivacyPage() {
  return (
    <LegalPageShell title="Privacy Policy">
      <p>
        This draft policy describes the data processed by TailorMade Coloring Book (operated by Tailor Trends LLC)
        and must be reviewed and approved by the business owner before public launch.
      </p>
      <h2>Information We Collect</h2>
      <ul>
        <li>Email address provided during Stripe Checkout or download recovery requests.</li>
        <li>Order records, order numbers, purchase amounts, and Stripe payment reference identifiers.</li>
        <li>Download activity events (timestamp, outcome, truncated IP hash, browser user agent) to protect paid files and troubleshoot support requests.</li>
        <li>Email delivery status logs (queued, accepted, simulated, or failed).</li>
      </ul>
      <h2>Payment Security</h2>
      <p>
        Payments are processed by Stripe. TailorMade Coloring Book does not collect, process, or store raw credit card numbers.
      </p>
      <h2>Contact</h2>
      <p>Privacy questions may be directed to tailormadecoloringbook@gmail.com.</p>
    </LegalPageShell>
  );
}
