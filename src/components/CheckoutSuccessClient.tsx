"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatBytes } from "@/lib/money";

interface CheckoutStatusResponse {
  status:
    | "paid"
    | "pending"
    | "expired"
    | "failed"
    | "refunded"
    | "disputed"
    | "invalid"
    | "not_found";
  orderNumber?: string;
  productTitle?: string;
  amountFormatted?: string;
  environment?: "test" | "live";
  downloadPageUrl?: string | null;
  downloadsRemaining?: number;
  maxDownloads?: number;
  emailProvider?: string;
  emailStatus?: string;
  supportEmail?: string;
  message?: string;
  fileMetadata?: {
    format: string;
    sizeBytes: number;
    pageCount: number | null;
    isTestEdition: boolean;
  } | null;
}

const MAX_AUTO_POLLS = 6;
const POLL_INTERVAL_MS = 2500;

export function CheckoutSuccessClient({ sessionId }: { sessionId: string }) {
  const [data, setData] = useState<CheckoutStatusResponse | null>(null);
  const [autoPollCount, setAutoPollCount] = useState(0);
  const [checking, setChecking] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!sessionId) {
      setData({
        status: "invalid",
        message:
          "No checkout session ID was provided. If you already completed a purchase, use Recover Download to get a fresh link.",
      });
      return;
    }

    setChecking(true);
    try {
      const res = await fetch(
        `/api/checkout/status?session_id=${encodeURIComponent(sessionId)}`,
        { cache: "no-store" }
      );
      const json = (await res.json()) as CheckoutStatusResponse;
      setData(json);
    } catch {
      setData({
        status: "not_found",
        message:
          "Unable to verify your order right now due to a network issue. Please try checking again.",
      });
    } finally {
      setChecking(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (!data || data.status !== "pending" || autoPollCount >= MAX_AUTO_POLLS) return;
    const timer = setTimeout(() => {
      setAutoPollCount((n) => n + 1);
      void fetchStatus();
    }, POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [data, autoPollCount, fetchStatus]);

  function handleManualRetry() {
    setAutoPollCount(0);
    void fetchStatus();
  }

  if (!data) {
    return (
      <div className="card-surface" style={{ textAlign: "center" }}>
        <span className="section-eyebrow">VERIFYING PAYMENT</span>
        <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)" }}>
          Confirming your order...
        </h1>
        <p style={{ color: "var(--text-muted)", marginTop: "0.75rem" }}>
          We’re checking directly with Stripe before unlocking your download.
        </p>
      </div>
    );
  }

  if (data.status === "paid") {
    const emailNote =
      data.emailProvider === "resend" && data.emailStatus === "accepted"
        ? "We also sent a confirmation email with your backup download link."
        : data.emailStatus === "simulated"
          ? "Local test mode: confirmation email was saved to .local-outbox/ (real email sending is not yet configured)."
          : null;

    return (
      <div className="card-surface">
        {(data.environment === "test" || data.fileMetadata?.isTestEdition) && (
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.9rem" }}>
            {data.environment === "test" && (
              <span className="badge badge-test">
                Test Mode Order — No Real Money Charged
              </span>
            )}
            {data.fileMetadata?.isTestEdition && (
              <span className="badge badge-pending">Test Edition PDF Attached</span>
            )}
          </div>
        )}

        <span className="section-eyebrow eyebrow-left">PAYMENT CONFIRMED</span>
        <h1
          style={{
            fontFamily: "var(--font-display)",
            color: "var(--gold)",
            fontSize: "clamp(1.85rem, 3vw, 2.4rem)",
          }}
        >
          You’re ready to explore!
        </h1>
        <p style={{ color: "var(--text-muted)", marginTop: "0.5rem" }}>
          Your TailorMade Coloring Book PDF for{" "}
          <strong style={{ color: "#fff" }}>{data.productTitle}</strong> is ready to download.
        </p>

        <dl className="specs-strip" style={{ marginTop: "1.25rem" }}>
          <div className="spec-item">
            <dt>Order Reference</dt>
            <dd>{data.orderNumber}</dd>
          </div>
          <div className="spec-item">
            <dt>Amount Paid</dt>
            <dd>{data.amountFormatted}</dd>
          </div>
          <div className="spec-item">
            <dt>Format &amp; Size</dt>
            <dd>
              {data.fileMetadata?.format || "PDF"}
              {data.fileMetadata?.sizeBytes ? ` (${formatBytes(data.fileMetadata.sizeBytes)})` : ""}
              {data.fileMetadata?.pageCount ? ` • ${data.fileMetadata.pageCount} pages` : ""}
            </dd>
          </div>
          <div className="spec-item">
            <dt>Downloads Left</dt>
            <dd>
              {typeof data.downloadsRemaining === "number" && typeof data.maxDownloads === "number"
                ? `${data.downloadsRemaining} of ${data.maxDownloads}`
                : "Available"}
            </dd>
          </div>
        </dl>

        <div style={{ marginTop: "1.5rem", display: "flex", flexWrap: "wrap", gap: "0.85rem" }}>
          {data.downloadPageUrl ? (
            <Link href={data.downloadPageUrl} className="btn-gold btn-lg">
              Download My Coloring Book
            </Link>
          ) : (
            <Link href="/recover" className="btn-gold btn-lg">
              Recover Download
            </Link>
          )}
          <Link href="/support" className="btn-glass">
            Printing &amp; PDF Help
          </Link>
        </div>

        <div
          style={{
            marginTop: "1.5rem",
            paddingTop: "1.1rem",
            borderTop: "1px solid var(--border-subtle)",
            fontSize: "0.86rem",
            color: "var(--text-dim)",
            display: "grid",
            gap: "0.45rem",
          }}
        >
          <p>
            <strong style={{ color: "var(--text-muted)" }}>Digital product only:</strong> No
            physical book will be shipped. Save your PDF to your device and print the pages you
            want at home or through a print service.
          </p>
          {emailNote && <p>{emailNote}</p>}
          <p>
            Need a new link later? Visit{" "}
            <Link href="/recover" style={{ color: "var(--cyan)" }}>
              Recover Download
            </Link>
            , review our{" "}
            <Link href="/refunds" style={{ color: "var(--cyan)" }}>
              Refund Policy
            </Link>
            , or email{" "}
            <a
              href={`mailto:${data.supportEmail || "tailormadecoloringbook@gmail.com"}`}
              style={{ color: "var(--cyan)" }}
            >
              {data.supportEmail || "tailormadecoloringbook@gmail.com"}
            </a>
            .
          </p>
        </div>
      </div>
    );
  }

  if (data.status === "pending") {
    const pollingStopped = autoPollCount >= MAX_AUTO_POLLS;
    return (
      <div className="card-surface" style={{ textAlign: "center" }}>
        <span className="badge badge-pending" style={{ marginBottom: "0.85rem" }}>
          Payment Pending
        </span>
        <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)" }}>
          We’re confirming your payment.
        </h1>
        <p style={{ color: "var(--text-muted)", marginTop: "0.7rem", maxWidth: "560px", marginInline: "auto" }}>
          This usually takes a moment. Please keep this page open
          {data.emailProvider === "resend" ? " or check your confirmation email" : ""}.
          If your payment has already completed and your download hasn’t appeared yet, click{" "}
          <strong>Check Status Again</strong>, use <strong>Recover Download</strong>, or contact
          support.
        </p>
        {data.orderNumber && (
          <p style={{ color: "var(--text-dim)", fontSize: "0.85rem", marginTop: "0.85rem" }}>
            Order reference: <strong style={{ color: "#fff" }}>{data.orderNumber}</strong>
          </p>
        )}
        {pollingStopped && (
          <p style={{ color: "#ffe388", fontSize: "0.84rem", marginTop: "0.6rem" }}>
            Automatic checks paused after {MAX_AUTO_POLLS} attempts. You can check again anytime.
          </p>
        )}
        <div
          style={{
            marginTop: "1.4rem",
            display: "flex",
            justifyContent: "center",
            gap: "0.75rem",
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="btn-gold"
            onClick={handleManualRetry}
            disabled={checking}
          >
            {checking ? "Checking..." : "Check Status Again"}
          </button>
          <Link href="/recover" className="btn-glass">
            Recover Download
          </Link>
          <Link href="/support" className="btn-glass">
            Contact Support
          </Link>
        </div>
      </div>
    );
  }

  const heading =
    data.status === "expired"
      ? "Checkout session expired"
      : data.status === "refunded" || data.status === "disputed"
        ? "Download access unavailable"
        : "Download not unlocked";

  const badgeLabel =
    data.status === "expired"
      ? "Expired"
      : data.status === "refunded"
        ? "Refunded"
        : data.status === "disputed"
          ? "Disputed"
          : "Not Unlocked";

  return (
    <div className="card-surface" style={{ textAlign: "center" }}>
      <span className="badge badge-failed" style={{ marginBottom: "0.85rem" }}>
        {badgeLabel}
      </span>
      <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)" }}>{heading}</h1>
      <p style={{ color: "var(--text-muted)", marginTop: "0.65rem" }}>
        {data.message || "We could not confirm a paid order for this link."}
      </p>
      {data.orderNumber && (
        <p style={{ color: "var(--text-dim)", fontSize: "0.85rem", marginTop: "0.65rem" }}>
          Order reference: {data.orderNumber}
        </p>
      )}
      <div
        style={{
          marginTop: "1.5rem",
          display: "flex",
          justifyContent: "center",
          gap: "0.85rem",
          flexWrap: "wrap",
        }}
      >
        <Link href="/products/space-explorers" className="btn-gold">
          Return to the Book
        </Link>
        <Link href="/recover" className="btn-glass">
          Recover Download
        </Link>
        <Link href="/support" className="btn-glass">
          Contact Support
        </Link>
      </div>
    </div>
  );
}
