import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Refund Policy (Draft)",
};

export default function RefundsPage() {
  return (
    <LegalPageShell title="Refund Policy">
      <p>
        This draft Refund Policy is pending owner and legal review. Consumer rights for digital downloads vary by jurisdiction, so final wording must be approved before live launch.
      </p>
      <h2>Proposed Approach</h2>
      <ul>
        <li>If you experience a technical issue downloading or opening the file, contact support at tailormadecoloringbook@gmail.com so we can help resolve it promptly.</li>
        <li>If a duplicate charge occurs or a verified defect cannot be resolved, a refund may be issued via Stripe.</li>
        <li>Under our default configurable policy, refunded orders automatically revoke active download links.</li>
      </ul>
    </LegalPageShell>
  );
}
