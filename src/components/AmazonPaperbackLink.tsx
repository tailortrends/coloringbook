"use client";

import { AMAZON_PAPERBACK_URL } from "@/lib/amazon";
import { PAPERBACK_CTA_LABEL } from "@/lib/edition-specs";
import { trackStorefrontCta } from "@/lib/analytics-client";

interface AmazonPaperbackLinkProps {
  size?: "sm" | "md" | "lg";
  className?: string;
  compactOnMobile?: boolean;
}

export function AmazonPaperbackLink({
  size = "lg",
  className = "",
  compactOnMobile = false,
}: AmazonPaperbackLinkProps) {
  const sizeClass = size === "lg" ? "btn-lg" : size === "sm" ? "btn-sm" : "";
  return (
    <a
      href={AMAZON_PAPERBACK_URL}
      className={`btn-glass ${sizeClass} ${className}`.trim()}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Buy Paperback on Amazon"
      onClick={() => trackStorefrontCta("amazon_paperback_click")}
    >
      {compactOnMobile ? (
        <>
          <span className="amazon-label-full" aria-hidden="true">{PAPERBACK_CTA_LABEL}</span>
          <span className="amazon-label-short" aria-hidden="true">Paperback ↗</span>
        </>
      ) : (
        <span>{PAPERBACK_CTA_LABEL}</span>
      )}
    </a>
  );
}
