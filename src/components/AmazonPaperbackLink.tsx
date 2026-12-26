import { AMAZON_PAPERBACK_URL } from "@/lib/amazon";
import { PAPERBACK_CTA_LABEL } from "@/lib/edition-specs";

interface AmazonPaperbackLinkProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function AmazonPaperbackLink({ size = "lg", className = "" }: AmazonPaperbackLinkProps) {
  const sizeClass = size === "lg" ? "btn-lg" : size === "sm" ? "btn-sm" : "";
  return (
    <a
      href={AMAZON_PAPERBACK_URL}
      className={`btn-glass ${sizeClass} ${className}`.trim()}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className="amazon-label-full">{PAPERBACK_CTA_LABEL}</span>
      <span className="amazon-label-short">Paperback ↗</span>
    </a>
  );
}
