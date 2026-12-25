import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Refund Policy",
  description:
    "Digital download refund policy for TailorMade Coloring Book, operated by Tailor Trends LLC.",
};

export default function RefundsPage() {
  return (
    <LegalPageShell title="Refund Policy">
      <p>
        This Refund Policy applies to digital coloring and activity books sold by{" "}
        <strong>TailorMade Coloring Book</strong>, operated by{" "}
        <strong>Tailor Trends LLC</strong>. It is provided as an operational policy
        draft for final owner review and does not constitute formal legal advice.
      </p>

      <h2>Digital Products — No Physical Shipping</h2>
      <p>
        All products sold directly on this website are downloadable digital PDF files.
        No physical book is printed or shipped.
      </p>

      <h2>General Rule: Final Sale After Successful Download</h2>
      <p>
        Because digital files cannot be returned once accessed,{" "}
        <strong>sales are generally final after successful download</strong>. We do not
        offer refunds for change of mind after a file has been successfully downloaded.
        Please review the product description and preview pages before purchasing.
      </p>

      <h2>Exceptions &amp; How We Help</h2>
      <ul>
        <li>
          <strong>Technical access issues:</strong> If you have trouble finding your
          email, opening the PDF, or accessing your download link, contact us and we
          will help restore access.
        </li>
        <li>
          <strong>Defective or incorrect files:</strong> If a file is corrupted,
          incomplete, or does not match the product description, we will review the
          issue and provide a corrected file or appropriate resolution.
        </li>
        <li>
          <strong>Duplicate charges:</strong> If you are accidentally charged more
          than once for the same order, contact us with your order details so we can
          investigate and refund any verified duplicate payment through Stripe.
        </li>
        <li>
          <strong>Mandatory consumer rights:</strong> Nothing in this policy limits
          any consumer rights that cannot be waived under applicable law.
        </li>
      </ul>

      <h2>Personal Use &amp; Revocation</h2>
      <p>
        Purchased PDFs are licensed for personal, non-commercial household use unless
        otherwise stated. When a full refund or chargeback is processed, active
        download links for that order are automatically revoked.
      </p>

      <h2>Contact Support</h2>
      <p>
        Email{" "}
        <a href="mailto:tailormadecoloringbook@gmail.com" style={{ color: "var(--cyan)" }}>
          tailormadecoloringbook@gmail.com
        </a>{" "}
        with your order number (for example, <code>TMCB-YYYYMMDD-XXXXXX</code>) and a
        brief description of the issue.
      </p>
    </LegalPageShell>
  );
}
