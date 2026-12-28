export const DEFAULT_GA_MEASUREMENT_ID = "G-V8TF7F33F4";

export const ANALYTICS_EVENT_TYPES = [
  "page_view",
  "digital_checkout_click",
  "amazon_paperback_click",
] as const;

export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[number];

export const GA_ADMIN_URL =
  "https://analytics.google.com/analytics/web/#/a421955168p571650621/reports/intelligenthome";

const SOCIAL_HOST_MAP: Array<{ label: string; hosts: string[] }> = [
  { label: "Facebook", hosts: ["facebook.com", "fb.com", "fb.me", "l.facebook.com", "lm.facebook.com", "m.facebook.com"] },
  { label: "Instagram", hosts: ["instagram.com", "l.instagram.com"] },
  { label: "TikTok", hosts: ["tiktok.com", "vm.tiktok.com", "vt.tiktok.com"] },
  { label: "Pinterest", hosts: ["pinterest.com", "pin.it"] },
  { label: "X", hosts: ["x.com", "twitter.com", "t.co", "mobile.twitter.com"] },
];

export function getGaMeasurementId(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || "").trim();
  return fromEnv || DEFAULT_GA_MEASUREMENT_ID;
}

export function isAnalyticsEventType(value: string): value is AnalyticsEventType {
  return (ANALYTICS_EVENT_TYPES as readonly string[]).includes(value);
}

export function normalizeHost(value: string | null | undefined): string {
  const raw = (value || "").trim().toLowerCase();
  if (!raw) return "";
  try {
    const withProtocol = raw.includes("://") ? raw : `https://${raw}`;
    return new URL(withProtocol).hostname.replace(/^www\./, "");
  } catch {
    return raw.replace(/^www\./, "").split("/")[0] || "";
  }
}

function hostMatches(host: string, candidate: string): boolean {
  return host === candidate || host.endsWith(`.${candidate}`);
}

export function classifyTrafficSource(input: {
  utmSource?: string | null;
  referrerHost?: string | null;
}): string {
  const utm = (input.utmSource || "").trim();
  if (utm) {
    const lowered = utm.toLowerCase();
    if (lowered.includes("facebook") || lowered === "fb" || lowered === "meta") return "Facebook";
    if (lowered.includes("instagram") || lowered === "ig") return "Instagram";
    if (lowered.includes("tiktok")) return "TikTok";
    if (lowered.includes("pinterest")) return "Pinterest";
    if (lowered === "x" || lowered.includes("twitter")) return "X";
    return utm;
  }

  const host = normalizeHost(input.referrerHost);
  if (!host) return "Direct";

  for (const social of SOCIAL_HOST_MAP) {
    if (social.hosts.some((candidate) => hostMatches(host, candidate))) {
      return social.label;
    }
  }

  return host;
}

export function isIgnoredAnalyticsPath(path: string): boolean {
  const normalized = path.split("?")[0] || "/";
  return (
    normalized === "/admin" ||
    normalized.startsWith("/admin/") ||
    normalized.startsWith("/api/") ||
    normalized.startsWith("/_next/")
  );
}

export function isLikelyBot(userAgent: string | null | undefined): boolean {
  const ua = (userAgent || "").toLowerCase();
  if (!ua) return false;
  return /bot|crawler|spider|crawling|preview|slurp|facebookexternalhit|pingdom|lighthouse|headlesschrome|phantomjs|wget|curl|python-requests|scrapy/.test(
    ua
  );
}

export function sanitizeAnalyticsPath(path: string): string {
  const trimmed = (path || "/").trim() || "/";
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withSlash.slice(0, 300);
}

export function sanitizeAnalyticsToken(value: string | null | undefined, max = 80): string {
  return (value || "").trim().slice(0, max);
}
