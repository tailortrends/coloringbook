import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";
import { AMAZON_PAPERBACK_URL } from "@/lib/amazon";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Digital Download Refund & Returns Policy",
  description:
    "Digital download refund and returns policy for TailorMade Coloring Book, operated by Tailor Trends LLC.",
};

export default function RefundsPage() {
  return (
    <LegalPageShell title="Digital Download Refund & Returns Policy">
      <p>
        <strong>TailorMade Coloring Book</strong> — Operated by{" "}
        <strong>Tailor Trends LLC</strong>
      </p>

      <h2>Digital products</h2>
      <p>
        Digital products sold through this TailorMade Coloring Book storefront are instant PDF downloads
        with 40+ printable pages (44 pages total) unless expressly stated otherwise. No physical product will be shipped for digital
        purchases. The Amazon paperback is a separate 84-page print edition.
      </p>

      <h2>Refunds and returns</h2>
      <p>
        Because digital products cannot be physically returned, all sales are generally
        considered final once the purchased file has been successfully downloaded.
      </p>
      <p>
        We do not offer refunds or exchanges for change of mind, accidental purchases, or
        dissatisfaction after successful download.
      </p>

      <h2>Download and technical issues</h2>
      <p>
        If you experience difficulty accessing or downloading your purchased product,
        please contact us before requesting a refund. We will make reasonable efforts to
        help you access your purchased files.
      </p>

      <h2>Defective or incorrect products</h2>
      <p>
        If you receive a corrupted, defective, or incorrect file, please contact us with
        your order information. We will review the issue and may provide a corrected file,
        replacement, or refund where appropriate.
      </p>

      <h2>Duplicate purchases</h2>
      <p>
        If you believe you have accidentally been charged more than once for the same
        order, please contact us so we can investigate.
      </p>

      <h2>Paperback purchases</h2>
      <p>
        Paperback orders placed on Amazon are not processed by this storefront. Paperback refunds and
        returns follow Amazon’s policies. The Amazon listing is{" "}
        <a href={AMAZON_PAPERBACK_URL} target="_blank" rel="noopener noreferrer" style={{ color: "var(--cyan)" }}>
          {AMAZON_PAPERBACK_URL}
        </a>
        .
      </p>

      <h2>Personal-use license</h2>
      <p>
        Unless otherwise stated, purchased coloring books are licensed for personal,
        non-commercial use only. Redistribution, resale, unauthorized sharing, or
        commercial reproduction is prohibited.
      </p>

      <h2>Contact</h2>
      <p>
        For order assistance, technical support, or refund inquiries, contact:{" "}
        <a href="mailto:tailormadecoloringbook@gmail.com" style={{ color: "var(--cyan)" }}>
          tailormadecoloringbook@gmail.com
        </a>
      </p>
      <p>
        This policy does not limit any consumer rights that cannot lawfully be excluded.
      </p>
    </LegalPageShell>
  );
}
