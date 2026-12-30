import { describe, expect, it } from "vitest";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import { formatMoney } from "@/lib/money";
import {
  allowPricingCountryOverride,
  decodeNetlifyGeoHeader,
  detectCountryFromTrustedSources,
  TRUSTED_COUNTRY_HEADER,
} from "@/lib/pricing/country";
import {
  COUNTRY_PRICE_TABLE,
  isChargeableOnUsStripeAccount,
  resolveCountryPrice,
  resolveProductPrice,
} from "@/lib/pricing/local-prices";

function nfGeo(country: string): string {
  return Buffer.from(JSON.stringify({ country: { code: country, name: country } }), "utf8").toString(
    "base64"
  );
}

describe("Approved local price table", () => {
  it("keeps USD 6.99 as the default and prices EUR by country", () => {
    expect(resolveCountryPrice("US").unitAmount).toBe(699);
    expect(resolveCountryPrice("US").currency).toBe("usd");
    expect(resolveCountryPrice("FR")).toMatchObject({ currency: "eur", unitAmount: 649 });
    expect(resolveCountryPrice("DE")).toMatchObject({ currency: "eur", unitAmount: 649 });
    expect(resolveCountryPrice("IT")).toMatchObject({ currency: "eur", unitAmount: 599 });
    expect(resolveCountryPrice("ES")).toMatchObject({ currency: "eur", unitAmount: 599 });
    expect(resolveCountryPrice("GB")).toMatchObject({ currency: "gbp", unitAmount: 549 });
  });

  it("stores zero-decimal currencies in Stripe major units", () => {
    expect(resolveCountryPrice("JP")).toMatchObject({ currency: "jpy", unitAmount: 980 });
    expect(resolveCountryPrice("KR")).toMatchObject({ currency: "krw", unitAmount: 8900 });
    expect(resolveCountryPrice("VN")).toMatchObject({ currency: "vnd", unitAmount: 79000 });
    expect(formatMoney(980, "jpy", "ja-JP")).toMatch(/980/);
  });

  it("converts two-decimal local amounts, including IDR and COP, into minor units", () => {
    expect(COUNTRY_PRICE_TABLE.MX.unitAmount).toBe(11900);
    expect(COUNTRY_PRICE_TABLE.ID.unitAmount).toBe(5_900_000);
    expect(COUNTRY_PRICE_TABLE.CO.unitAmount).toBe(1_490_000);
    expect(COUNTRY_PRICE_TABLE.IN.unitAmount).toBe(24900);
  });

  it("falls back to USD for unlisted countries, including Iran", () => {
    expect(resolveCountryPrice("CA")).toMatchObject({ currency: "usd", unitAmount: 699 });
    expect(resolveCountryPrice("IR")).toMatchObject({ currency: "usd", unitAmount: 699 });
    expect(resolveCountryPrice(null)).toMatchObject({ currency: "usd", unitAmount: 699, country: "US" });
  });

  it("treats every approved local currency as chargeable on a US Stripe account", () => {
    for (const [country, definition] of Object.entries(COUNTRY_PRICE_TABLE)) {
      const result = isChargeableOnUsStripeAccount(definition.currency, definition.unitAmount);
      expect(result.ok, `${country} ${definition.currency}: ${result.reason}`).toBe(true);
      expect(resolveCountryPrice(country).fallbackToUsd).toBe(false);
    }
  });

  it("does not apply the flagship local table after the catalog USD price changes", () => {
    const localized = resolveProductPrice(
      { id: INITIAL_PRODUCT_ID, priceCents: 699, currency: "usd" },
      "JP"
    );
    expect(localized.currency).toBe("jpy");

    const repriced = resolveProductPrice(
      { id: INITIAL_PRODUCT_ID, priceCents: 799, currency: "usd" },
      "JP"
    );
    expect(repriced).toMatchObject({ currency: "usd", unitAmount: 799 });
  });
});

describe("Country detection fallback", () => {
  it("defaults to US when Netlify geo is missing or invalid", () => {
    const headers = new Headers();
    expect(detectCountryFromTrustedSources({ headers, allowOverride: false })).toBe("US");

    headers.set("x-nf-geo", "not-valid-base64");
    expect(detectCountryFromTrustedSources({ headers, allowOverride: false })).toBe("US");
  });

  it("reads the country from the Netlify x-nf-geo header and ignores spoofable x-country", () => {
    const headers = new Headers({
      "x-nf-geo": nfGeo("JP"),
      "x-country": "US",
    });
    expect(decodeNetlifyGeoHeader(headers.get("x-nf-geo"))).toBe("JP");
    expect(detectCountryFromTrustedSources({ headers, allowOverride: false })).toBe("JP");
  });

  it("uses the middleware-stamped country only after Netlify geo headers", () => {
    const headers = new Headers({
      [TRUSTED_COUNTRY_HEADER]: "GB",
    });
    expect(detectCountryFromTrustedSources({ headers, allowOverride: false })).toBe("GB");
  });

  it("ignores pricing_country overrides in production", () => {
    const headers = new Headers({ "x-nf-geo": nfGeo("US") });
    expect(
      detectCountryFromTrustedSources({
        headers,
        searchParams: { pricing_country: "JP" },
        allowOverride: false,
      })
    ).toBe("US");
  });

  it("allows a non-production pricing_country override", () => {
    const headers = new Headers({ "x-nf-geo": nfGeo("US") });
    expect(
      detectCountryFromTrustedSources({
        headers,
        searchParams: { pricing_country: "FR" },
        allowOverride: true,
      })
    ).toBe("FR");
  });

  it("never treats a production Netlify context as override-capable", () => {
    expect(allowPricingCountryOverride({ CONTEXT: "production", APP_ENV: "production" })).toBe(false);
    expect(allowPricingCountryOverride({ CONTEXT: "deploy-preview", APP_ENV: "production" })).toBe(true);
    expect(allowPricingCountryOverride({ APP_ENV: "test" })).toBe(true);
  });
});
