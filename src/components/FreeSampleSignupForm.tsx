"use client";

import Link from "next/link";
import { useState } from "react";
import {
  FREE_SAMPLE_DOWNLOAD_LABEL,
  FREE_SAMPLE_PAGE_COUNT,
  FREE_SAMPLE_PDF_FILENAME,
  FREE_SAMPLE_SUBMIT_LABEL,
} from "@/lib/edition-specs";
import { trackGaEvent } from "@/lib/analytics-client";

function currentAttribution() {
  if (typeof window === "undefined") {
    return { utmSource: "", utmMedium: "", utmCampaign: "", referrerHost: "" };
  }
  const params = new URLSearchParams(window.location.search);
  let referrerHost = "";
  try {
    referrerHost = document.referrer ? new URL(document.referrer).hostname : "";
  } catch {
    referrerHost = "";
  }
  return {
    utmSource: params.get("utm_source") || "",
    utmMedium: params.get("utm_medium") || "",
    utmCampaign: params.get("utm_campaign") || "",
    referrerHost,
  };
}

export function FreeSampleSignupForm() {
  const [email, setEmail] = useState("");
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/sample/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          marketingOptIn,
          companyWebsite,
          ...currentAttribution(),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        downloadUrl?: string;
        message?: string;
        error?: string;
      };
      if (!response.ok || !data.downloadUrl) {
        setError(data.error || "Unable to send the free sample right now. Please try again shortly.");
        return;
      }
      trackGaEvent("free_sample_signup", {
        event_category: "storefront_cta",
        marketing_opt_in: marketingOptIn ? 1 : 0,
      });
      setDownloadUrl(data.downloadUrl);
      setMessage(data.message || "Your free sample is ready.");
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  if (downloadUrl) {
    return (
      <div className="sample-success">
        <p className="sample-success-message" role="status">
          {message}
        </p>
        <a
          href={downloadUrl}
          download={FREE_SAMPLE_PDF_FILENAME}
          className="btn-gold btn-lg"
          onClick={() => {
            trackGaEvent("free_sample_download", {
              event_category: "storefront_cta",
              file_name: FREE_SAMPLE_PDF_FILENAME,
              pages: FREE_SAMPLE_PAGE_COUNT,
            });
          }}
        >
          {FREE_SAMPLE_DOWNLOAD_LABEL}
        </a>
      </div>
    );
  }

  return (
    <form className="sample-form form-stack" onSubmit={handleSubmit} noValidate>
      <div className="field">
        <label htmlFor="free-sample-email">Email address</label>
        <input
          id="free-sample-email"
          type="email"
          name="email"
          required
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
        />
      </div>

      <div className="sample-honeypot" aria-hidden="true">
        <label htmlFor="free-sample-company">Company website</label>
        <input
          id="free-sample-company"
          type="text"
          name="companyWebsite"
          tabIndex={-1}
          autoComplete="off"
          value={companyWebsite}
          onChange={(e) => setCompanyWebsite(e.target.value)}
        />
      </div>

      <label className="sample-opt-in">
        <input
          type="checkbox"
          checked={marketingOptIn}
          onChange={(e) => setMarketingOptIn(e.target.checked)}
        />
        <span>Email me new coloring pages and offers from TailorMade Coloring Book.</span>
      </label>

      <button type="submit" className="btn-gold btn-lg" disabled={loading}>
        {loading ? "Sending your free pages..." : FREE_SAMPLE_SUBMIT_LABEL}
      </button>

      <p className="sample-privacy-note">
        We use your email to send the free sample. See our{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </p>

      {error ? (
        <p className="checkout-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
