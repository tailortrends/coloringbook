import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  PRICING_COUNTRY_COOKIE,
  PRICING_COUNTRY_QUERY,
  TRUSTED_COUNTRY_HEADER,
  allowPricingCountryOverride,
  decodeNetlifyGeoHeader,
  normalizeCountryCode,
} from "@/lib/pricing/country";
import { DEFAULT_PRICING_COUNTRY } from "@/lib/pricing/country";

function readNetlifyContextCountry(): string | null {
  try {
    const netlify = (globalThis as { Netlify?: { context?: { geo?: { country?: { code?: string } } } } }).Netlify;
    return normalizeCountryCode(netlify?.context?.geo?.country?.code);
  } catch {
    return null;
  }
}

function detectMiddlewareCountry(request: NextRequest): string {
  if (allowPricingCountryOverride()) {
    const queryCountry = normalizeCountryCode(request.nextUrl.searchParams.get(PRICING_COUNTRY_QUERY));
    if (queryCountry) return queryCountry;
    const cookieCountry = normalizeCountryCode(request.cookies.get(PRICING_COUNTRY_COOKIE)?.value);
    if (cookieCountry) return cookieCountry;
  }

  return (
    readNetlifyContextCountry() ||
    decodeNetlifyGeoHeader(request.headers.get("x-nf-geo")) ||
    normalizeCountryCode(request.headers.get("x-nf-country")) ||
    DEFAULT_PRICING_COUNTRY
  );
}

export function middleware(request: NextRequest) {
  const country = detectMiddlewareCountry(request);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(TRUSTED_COUNTRY_HEADER);
  requestHeaders.set(TRUSTED_COUNTRY_HEADER, country);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");

  if (allowPricingCountryOverride()) {
    const queryCountry = normalizeCountryCode(request.nextUrl.searchParams.get(PRICING_COUNTRY_QUERY));
    if (queryCountry) {
      response.cookies.set(PRICING_COUNTRY_COOKIE, queryCountry, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: request.nextUrl.protocol === "https:",
      });
    }
  }

  return response;
}

export const config = {
  matcher: ["/", "/products/:path*", "/api/checkout/:path*", "/api/products/:path*"],
};
