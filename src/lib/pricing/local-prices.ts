import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import { formatMoney, isZeroDecimalCurrency, minorToMajor } from "@/lib/money";
import { DEFAULT_PRICING_COUNTRY } from "@/lib/pricing/country";
import type { ProductRecord } from "@/lib/types";

export { DEFAULT_PRICING_COUNTRY };
export const FLAGSHIP_USD_UNIT_AMOUNT = 699;

export interface LocalPrice {
  country: string;
  currency: string;
  unitAmount: number;
  locale: string;
  formatted: string;
  fallbackToUsd: boolean;
  fallbackReason: string | null;
}

interface CountryPriceDefinition {
  currency: string;
  unitAmount: number;
  locale: string;
}

/**
 * Stripe presentment currencies a US account can charge for card payments.
 * Source: https://docs.stripe.com/currencies (US presentment list).
 */
export const US_STRIPE_PRESENTMENT_CURRENCIES = new Set([
  "usd",
  "gbp",
  "eur",
  "jpy",
  "krw",
  "mxn",
  "cny",
  "brl",
  "ars",
  "try",
  "zar",
  "cop",
  "rub",
  "php",
  "thb",
  "idr",
  "vnd",
  "bdt",
  "pkr",
  "inr",
  "ngn",
  "egp",
]);

/**
 * Documented Stripe minima in minor units. Currencies omitted here still have
 * to convert to at least 0.50 USD for a US settlement account.
 */
const STRIPE_MINIMUM_MINOR_UNITS: Record<string, number> = {
  usd: 50,
  gbp: 30,
  eur: 50,
  jpy: 50,
  krw: 50,
  mxn: 1000,
  brl: 50,
  ars: 50,
  zar: 50,
  cop: 50,
  rub: 50,
  php: 50,
  thb: 1000,
  idr: 50,
  inr: 50,
};

const USD_DEFAULT: CountryPriceDefinition = {
  currency: "usd",
  unitAmount: FLAGSHIP_USD_UNIT_AMOUNT,
  locale: "en-US",
};

/**
 * Owner-approved Space Explorers digital PDF prices.
 * Amounts are Stripe minor units: two-decimal currencies are multiplied by 100;
 * JPY, KRW, and VND are zero-decimal and stored as the major-unit integer.
 * IDR and COP stay two-decimal on Stripe, so 59,000 IDR is 5,900,000 and
 * 14,900 COP is 1,490,000.
 */
export const COUNTRY_PRICE_TABLE: Record<string, CountryPriceDefinition> = {
  US: USD_DEFAULT,
  GB: { currency: "gbp", unitAmount: 549, locale: "en-GB" },
  FR: { currency: "eur", unitAmount: 649, locale: "fr-FR" },
  DE: { currency: "eur", unitAmount: 649, locale: "de-DE" },
  IT: { currency: "eur", unitAmount: 599, locale: "it-IT" },
  ES: { currency: "eur", unitAmount: 599, locale: "es-ES" },
  JP: { currency: "jpy", unitAmount: 980, locale: "ja-JP" },
  KR: { currency: "krw", unitAmount: 8900, locale: "ko-KR" },
  MX: { currency: "mxn", unitAmount: 11900, locale: "es-MX" },
  CN: { currency: "cny", unitAmount: 2990, locale: "zh-CN" },
  BR: { currency: "brl", unitAmount: 2490, locale: "pt-BR" },
  AR: { currency: "ars", unitAmount: 699000, locale: "es-AR" },
  TR: { currency: "try", unitAmount: 19900, locale: "tr-TR" },
  ZA: { currency: "zar", unitAmount: 7900, locale: "en-ZA" },
  CO: { currency: "cop", unitAmount: 1_490_000, locale: "es-CO" },
  RU: { currency: "rub", unitAmount: 29900, locale: "ru-RU" },
  PH: { currency: "php", unitAmount: 24900, locale: "en-PH" },
  TH: { currency: "thb", unitAmount: 12900, locale: "th-TH" },
  ID: { currency: "idr", unitAmount: 5_900_000, locale: "id-ID" },
  VN: { currency: "vnd", unitAmount: 79000, locale: "vi-VN" },
  BD: { currency: "bdt", unitAmount: 39900, locale: "bn-BD" },
  PK: { currency: "pkr", unitAmount: 69900, locale: "en-PK" },
  IN: { currency: "inr", unitAmount: 24900, locale: "en-IN" },
  NG: { currency: "ngn", unitAmount: 350000, locale: "en-NG" },
  EG: { currency: "egp", unitAmount: 14900, locale: "ar-EG" },
};

function toLocalPrice(
  country: string,
  definition: CountryPriceDefinition,
  fallbackToUsd: boolean,
  fallbackReason: string | null
): LocalPrice {
  return {
    country,
    currency: definition.currency,
    unitAmount: definition.unitAmount,
    locale: definition.locale,
    formatted: formatMoney(definition.unitAmount, definition.currency, definition.locale),
    fallbackToUsd,
    fallbackReason,
  };
}

export function usdDefaultPrice(country = DEFAULT_PRICING_COUNTRY, reason: string | null = null): LocalPrice {
  return toLocalPrice(country, USD_DEFAULT, Boolean(reason), reason);
}

export function isChargeableOnUsStripeAccount(currency: string, unitAmount: number): {
  ok: boolean;
  reason: string | null;
} {
  const code = currency.toLowerCase();
  if (!US_STRIPE_PRESENTMENT_CURRENCIES.has(code)) {
    return { ok: false, reason: `${code.toUpperCase()} is not a supported presentment currency for a US Stripe account.` };
  }
  if (!Number.isInteger(unitAmount) || unitAmount <= 0) {
    return { ok: false, reason: "Charge amount must be a positive integer in Stripe minor units." };
  }
  if (isZeroDecimalCurrency(code) && !Number.isInteger(minorToMajor(unitAmount, code))) {
    return { ok: false, reason: `${code.toUpperCase()} is zero-decimal and cannot include fractional units.` };
  }
  const minimum = STRIPE_MINIMUM_MINOR_UNITS[code];
  if (typeof minimum === "number" && unitAmount < minimum) {
    return {
      ok: false,
      reason: `${code.toUpperCase()} amount ${unitAmount} is below Stripe's minimum of ${minimum} minor units.`,
    };
  }
  return { ok: true, reason: null };
}

export function resolveCountryPrice(countryCode: string | null | undefined): LocalPrice {
  const country = (countryCode || DEFAULT_PRICING_COUNTRY).toUpperCase();
  const definition = COUNTRY_PRICE_TABLE[country];
  if (!definition) {
    return usdDefaultPrice(country);
  }

  const chargeable = isChargeableOnUsStripeAccount(definition.currency, definition.unitAmount);
  if (!chargeable.ok) {
    return usdDefaultPrice(country, chargeable.reason);
  }

  return toLocalPrice(country, definition, false, null);
}

export function productUsesLocalizedPricing(product: Pick<ProductRecord, "id" | "priceCents" | "currency">): boolean {
  return (
    product.id === INITIAL_PRODUCT_ID &&
    product.priceCents === FLAGSHIP_USD_UNIT_AMOUNT &&
    product.currency.toLowerCase() === "usd"
  );
}

export function resolveProductPrice(
  product: Pick<ProductRecord, "id" | "priceCents" | "currency">,
  countryCode: string | null | undefined
): LocalPrice {
  if (!productUsesLocalizedPricing(product)) {
    const currency = product.currency.toLowerCase() || "usd";
    const locale = "en-US";
    return {
      country: (countryCode || DEFAULT_PRICING_COUNTRY).toUpperCase(),
      currency,
      unitAmount: product.priceCents,
      locale,
      formatted: formatMoney(product.priceCents, currency, locale),
      fallbackToUsd: false,
      fallbackReason: null,
    };
  }
  return resolveCountryPrice(countryCode);
}

export function listConfiguredLocalPrices(): LocalPrice[] {
  return Object.keys(COUNTRY_PRICE_TABLE)
    .sort()
    .map((country) => resolveCountryPrice(country));
}
