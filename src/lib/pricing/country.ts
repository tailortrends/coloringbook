export const DEFAULT_PRICING_COUNTRY = "US";
export const TRUSTED_COUNTRY_HEADER = "x-tmcb-geo-country";
export const PRICING_COUNTRY_QUERY = "pricing_country";
export const PRICING_COUNTRY_COOKIE = "tmcb_pricing_country";

const UNKNOWN_COUNTRY_CODES = new Set(["XX", "T1", "A1", "A2", "O1"]);

export function normalizeCountryCode(value: string | null | undefined): string | null {
  const code = (value || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  if (UNKNOWN_COUNTRY_CODES.has(code)) return null;
  return code;
}

export function decodeNetlifyGeoHeader(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const json =
      typeof atob === "function"
        ? atob(normalized)
        : Buffer.from(normalized, "base64").toString("utf8");
    const parsed = JSON.parse(json) as { country?: { code?: string } | string };
    if (typeof parsed.country === "string") {
      return normalizeCountryCode(parsed.country);
    }
    return normalizeCountryCode(parsed.country?.code);
  } catch {
    return null;
  }
}

export function readCookieValue(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return rest.join("=");
      }
    }
  }
  return null;
}

/**
 * Country overrides are for local, test, and Netlify preview deploys only.
 * Production customer traffic never trusts query strings, cookies, or bodies.
 */
export function allowPricingCountryOverride(
  env: Record<string, string | undefined> = process.env
): boolean {
  const netlifyContext = (env.CONTEXT || env.NETLIFY_CONTEXT || "").trim().toLowerCase();
  if (netlifyContext === "production") return false;
  if (netlifyContext === "deploy-preview" || netlifyContext === "branch-deploy" || netlifyContext === "dev") {
    return true;
  }
  const appEnv = (env.APP_ENV || "").trim().toLowerCase();
  return appEnv !== "production";
}

export function detectCountryFromTrustedSources(input: {
  headers: Headers;
  searchParams?: URLSearchParams | Record<string, string | string[] | undefined> | null;
  allowOverride?: boolean;
}): string {
  const allowOverride = input.allowOverride ?? allowPricingCountryOverride();

  if (allowOverride) {
    const queryCountry = readSearchParam(input.searchParams, PRICING_COUNTRY_QUERY);
    const cookieCountry = readCookieValue(input.headers.get("cookie"), PRICING_COUNTRY_COOKIE);
    const override = normalizeCountryCode(queryCountry) || normalizeCountryCode(cookieCountry);
    if (override) return override;
  }

  const fromNfGeo = decodeNetlifyGeoHeader(input.headers.get("x-nf-geo"));
  if (fromNfGeo) return fromNfGeo;

  const fromNfCountry = normalizeCountryCode(input.headers.get("x-nf-country"));
  if (fromNfCountry) return fromNfCountry;

  // Middleware stamps this from Netlify geo after stripping any client value.
  const fromTrustedStamp = normalizeCountryCode(input.headers.get(TRUSTED_COUNTRY_HEADER));
  if (fromTrustedStamp) return fromTrustedStamp;

  return DEFAULT_PRICING_COUNTRY;
}

function readSearchParam(
  searchParams: URLSearchParams | Record<string, string | string[] | undefined> | null | undefined,
  key: string
): string | null {
  if (!searchParams) return null;
  if (searchParams instanceof URLSearchParams) {
    return searchParams.get(key);
  }
  const value = searchParams[key];
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export async function detectVisitorCountry(options?: {
  searchParams?: Record<string, string | string[] | undefined> | null;
}): Promise<string> {
  const { headers } = await import("next/headers");
  return detectCountryFromTrustedSources({
    headers: await headers(),
    searchParams: options?.searchParams ?? null,
  });
}
