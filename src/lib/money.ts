const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif",
  "clp",
  "djf",
  "gnf",
  "jpy",
  "kmf",
  "krw",
  "mga",
  "pyg",
  "rwf",
  "vnd",
  "vuv",
  "xaf",
  "xof",
  "xpf",
]);

export function isZeroDecimalCurrency(currency: string): boolean {
  const code = currency.toLowerCase();
  // Stripe treats UGX as zero-decimal in practice but still expects a two-decimal
  // API amount divisible by 100. Keep UGX out of this set so formatting stays honest.
  return ZERO_DECIMAL_CURRENCIES.has(code);
}

export function minorToMajor(amountMinor: number, currency: string): number {
  const safe = Number.isFinite(amountMinor) ? Math.trunc(amountMinor) : 0;
  return isZeroDecimalCurrency(currency) ? safe : safe / 100;
}

export function formatMoney(amountMinor: number, currency: string, locale = "en-US"): string {
  const code = (currency || "usd").toUpperCase();
  const digits = isZeroDecimalCurrency(code) ? 0 : 2;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(minorToMajor(amountMinor, code));
  } catch {
    return `${minorToMajor(amountMinor, code).toFixed(digits)} ${code}`;
  }
}

export function formatUsd(cents: number): string {
  return formatMoney(cents, "usd", "en-US");
}

export function validatePriceCents(cents: number): number {
  if (!Number.isInteger(cents)) {
    throw new Error("Price must be an integer number of cents.");
  }
  if (cents < 50 || cents > 100_000) {
    throw new Error("Price must be between 50 cents ($0.50) and 100,000 cents ($1,000.00).");
  }
  return cents;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

export function formatDimensionsInches(
  widthPt: number | null,
  heightPt: number | null
): string | null {
  if (!widthPt || !heightPt) return null;
  const wIn = (widthPt / 72).toFixed(2).replace(/\.00$/, "");
  const hIn = (heightPt / 72).toFixed(2).replace(/\.00$/, "");
  return `${wIn}" × ${hIn}"`;
}
