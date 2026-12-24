export function formatUsd(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe / 100);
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
