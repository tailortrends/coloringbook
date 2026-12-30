"use client";

import Link from "next/link";
import { useState } from "react";
import { trackStorefrontCta } from "@/lib/analytics-client";
import { minorToMajor } from "@/lib/money";

interface PurchaseButtonProps {
  productId: string;
  label: string;
  priceFormatted: string;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  showRefundNote?: boolean;
  exactLabel?: string;
  currency?: string;
  country?: string;
  unitAmount?: number;
}

export function PurchaseButton({
  productId,
  label,
  priceFormatted,
  size = "lg",
  disabled = false,
  showRefundNote = true,
  exactLabel,
  currency,
  country,
  unitAmount,
}: PurchaseButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCheckout() {
    trackStorefrontCta("digital_checkout_click", {
      currency: currency || "usd",
      country: country || "US",
      value:
        typeof unitAmount === "number"
          ? minorToMajor(unitAmount, currency || "usd")
          : undefined,
    });
    setError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        checkoutUrl?: string;
        error?: string;
      };

      if (!response.ok || !data.checkoutUrl) {
        setError(
          data.error || "Unable to start secure checkout right now. Please try again shortly."
        );
        setLoading(false);
        return;
      }

      window.location.href = data.checkoutUrl;
    } catch {
      setError("Network error while starting checkout. Please check your connection and try again.");
      setLoading(false);
    }
  }

  const sizeClass = size === "lg" ? "btn-lg" : size === "sm" ? "btn-sm" : "";

  return (
    <div>
      <button
        type="button"
        className={`btn-gold ${sizeClass}`.trim()}
        onClick={handleCheckout}
        disabled={loading || disabled}
        aria-busy={loading}
      >
        {loading ? "Redirecting to Secure Checkout..." : exactLabel || `${label} — ${priceFormatted}`}
      </button>
      {showRefundNote && (
        <p
          style={{
            marginTop: "0.45rem",
            fontSize: "0.78rem",
            color: "var(--text-dim)",
            lineHeight: 1.4,
          }}
        >
          Downloads are generally non-refundable after successful download (
          <Link href="/refunds" style={{ color: "var(--cyan)", textDecoration: "underline" }}>
            Refund Policy
          </Link>
          ).
        </p>
      )}
      {error && (
        <p className="checkout-error" role="alert" aria-live="assertive">
          {error}
        </p>
      )}
    </div>
  );
}
