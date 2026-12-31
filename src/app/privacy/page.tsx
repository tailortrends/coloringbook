import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Privacy Policy for TailorMade Coloring Book, operated by Tailor Trends LLC.",
};

export default function PrivacyPage() {
  return (
    <LegalPageShell title="Privacy Policy">
      <p>
        This Privacy Policy describes how <strong>TailorMade Coloring Book</strong>, operated by{" "}
        <strong>Tailor Trends LLC</strong>, handles information when you visit this website or buy a
        digital coloring book PDF.
      </p>

      <h2>Who we are</h2>
      <p>
        TailorMade Coloring Book is the product and business name used by Tailor Trends LLC for this
        storefront. Privacy questions may be sent to{" "}
        <a href="mailto:tailormadecoloringbook@gmail.com" style={{ color: "var(--cyan)" }}>
          tailormadecoloringbook@gmail.com
        </a>
        .
      </p>

      <h2>Information we collect</h2>
      <ul>
        <li>Email address provided during Stripe Checkout, a download-recovery request, or a free sample request.</li>
        <li>
          Optional marketing preference if you check the free-sample offer checkbox. The checkbox is
          unchecked by default.
        </li>
        <li>Order records, order numbers, purchase amounts, currency, and Stripe payment reference identifiers.</li>
        <li>
          Download activity needed to protect paid files and troubleshoot support requests, including
          timestamp, outcome, a truncated IP hash, and browser user agent.
        </li>
        <li>Transactional email delivery status, such as queued, accepted, simulated, or failed.</li>
        <li>
          Admin authentication data for the store operator, including a signed HttpOnly session cookie.
          Customer accounts are not required.
        </li>
        <li>
          Anonymous storefront analytics, including page path, referring site host, campaign UTM
          parameters, and hashed visitor/session identifiers. These records do not include names,
          email addresses, or raw IP addresses.
        </li>
      </ul>

      <h2>How we use information</h2>
      <ul>
        <li>To process digital PDF purchases and deliver download access.</li>
        <li>To send purchase confirmations, download-recovery messages, free sample download links, and owner order notifications.</li>
        <li>To send new coloring pages and offers only if you opted in.</li>
        <li>To prevent abuse of download links and investigate support requests.</li>
        <li>To operate, secure, and troubleshoot the storefront.</li>
        <li>To measure storefront traffic, campaign referrals, and primary purchase-button clicks.</li>
      </ul>

      <h2>Service providers</h2>
      <p>We use the following services to operate the store:</p>
      <ul>
        <li>
          <strong>Stripe</strong> processes payments. TailorMade Coloring Book does not collect, process,
          or store raw credit card numbers.
        </li>
        <li>
          <strong>Resend</strong> sends transactional email when live email delivery is enabled.
        </li>
        <li>
          <strong>Cloudflare R2</strong> stores private digital PDF files. Customer downloads use
          short-lived signed links rather than public file URLs.
        </li>
        <li>
          <strong>PostgreSQL / Neon</strong> stores order, entitlement, and operational records.
        </li>
        <li>
          <strong>Netlify</strong> hosts this Next.js storefront.
        </li>
        <li>
          <strong>Google Analytics 4</strong> measures aggregate traffic, referral sources, and
          storefront interactions for measurement ID <code>G-V8TF7F33F4</code>.
        </li>
      </ul>

      <h2>Paperback purchases on Amazon</h2>
      <p>
        Paperback copies are sold separately on Amazon. If you follow a Buy Paperback on Amazon link,
        Amazon’s own privacy policy applies to that purchase. This storefront does not process paperback
        payments.
      </p>

      <h2>Cookies</h2>
      <p>
        The public storefront does not require a customer login cookie. The admin area uses a signed
        session cookie. Stripe Checkout may set cookies on Stripe’s hosted payment pages under Stripe’s
        policies. Google Analytics may set analytics cookies to distinguish visits. The storefront also
        stores anonymous visitor and session identifiers in the browser so campaign visits can be counted
        without collecting names or email addresses.
      </p>

      <h2>Retention</h2>
      <p>
        Order, entitlement, download, and email-delivery records are kept as needed to fulfill purchases,
        provide support, prevent abuse, and meet legal or accounting obligations. Download links expire
        according to the store settings shown on the product page and in your confirmation email.
      </p>

      <h2>Your choices</h2>
      <p>
        You may contact us to ask about the personal information associated with your order email,
        including access or deletion requests, subject to records we must keep for completed transactions,
        fraud prevention, or legal obligations.
      </p>

      <h2>Children</h2>
      <p>
        This storefront sells digital coloring books intended for use by families. Purchases should be
        completed by an adult. We do not knowingly collect personal information directly from children.
      </p>

      <h2>Contact</h2>
      <p>
        Privacy questions may be directed to{" "}
        <a href="mailto:tailormadecoloringbook@gmail.com" style={{ color: "var(--cyan)" }}>
          tailormadecoloringbook@gmail.com
        </a>
        .
      </p>
    </LegalPageShell>
  );
}
