/**
 * Public storefront image URLs.
 *
 * Product records keep stable local paths such as
 * `/images/space-explorers/02_cover_upgraded.jpg`. At render time those
 * paths can be rewritten to a public CDN/R2 origin.
 *
 * NEXT_PUBLIC_IMAGE_BASE_URL examples:
 *   https://images.tailormadecoloringbook.com
 *   https://pub-xxxxxxxx.r2.dev
 *
 * Resolved layout:
 *   `${NEXT_PUBLIC_IMAGE_BASE_URL}/space-explorers/<file>`
 *
 * When the env var is unset, images stay on `/images/space-explorers/<file>`.
 *
 * Bump PRODUCT_IMAGE_CACHE_VERSION whenever a file is replaced in place so
 * long-lived immutable caches fetch the new bytes.
 */

export const PRODUCT_IMAGE_FOLDER = "space-explorers";
export const LOCAL_PRODUCT_IMAGE_PREFIX = `/images/${PRODUCT_IMAGE_FOLDER}/`;
export const PRODUCT_IMAGE_CACHE_VERSION = "20261228";

export function getPublicImageBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || "").trim().replace(/\/+$/, "");
}

function appendCacheVersion(url: string): string {
  if (/[?&]v=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${PRODUCT_IMAGE_CACHE_VERSION}`;
}

export function resolveProductImageUrl(src: string | null | undefined): string {
  const trimmed = (src || "").trim();
  if (!trimmed) return "";

  const queryIndex = trimmed.indexOf("?");
  const pathOnly = queryIndex >= 0 ? trimmed.slice(0, queryIndex) : trimmed;

  if (!pathOnly.startsWith(LOCAL_PRODUCT_IMAGE_PREFIX)) {
    return trimmed;
  }

  const file = pathOnly.slice(LOCAL_PRODUCT_IMAGE_PREFIX.length);
  if (!file || file.includes("..")) {
    return trimmed;
  }

  const base = getPublicImageBaseUrl();
  const resolved = base
    ? `${base}/${PRODUCT_IMAGE_FOLDER}/${file}`
    : `${LOCAL_PRODUCT_IMAGE_PREFIX}${file}`;
  return appendCacheVersion(resolved);
}
