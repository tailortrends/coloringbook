"use client";

import type { AnalyticsEventType } from "@/lib/analytics";
import { isIgnoredAnalyticsPath } from "@/lib/analytics";

const VISITOR_KEY = "tmcb_vid";
const SESSION_KEY = "tmcb_sid";

function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function readOrCreateId(storage: Storage, key: string): string {
  try {
    const existing = storage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const created = randomId();
    storage.setItem(key, created);
    return created;
  } catch {
    return randomId();
  }
}

function currentUtm() {
  const params = new URLSearchParams(window.location.search);
  return {
    utmSource: params.get("utm_source") || "",
    utmMedium: params.get("utm_medium") || "",
    utmCampaign: params.get("utm_campaign") || "",
  };
}

function referrerHost(): string {
  try {
    if (!document.referrer) return "";
    return new URL(document.referrer).hostname;
  } catch {
    return "";
  }
}

export function sendFirstPartyEvent(eventType: AnalyticsEventType, pathOverride?: string): void {
  if (typeof window === "undefined") return;

  const path = pathOverride || `${window.location.pathname}${window.location.search}`;
  if (isIgnoredAnalyticsPath(path)) return;

  const payload = JSON.stringify({
    eventType,
    path,
    referrerHost: referrerHost(),
    ...currentUtm(),
    visitorId: readOrCreateId(window.localStorage, VISITOR_KEY),
    sessionId: readOrCreateId(window.sessionStorage, SESSION_KEY),
  });

  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      if (navigator.sendBeacon("/api/analytics/collect", blob)) return;
    }
  } catch {
    // Fall through to fetch
  }

  void fetch("/api/analytics/collect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
    cache: "no-store",
  }).catch(() => {
    // Tracking must never interrupt browsing or checkout.
  });
}

export function trackGaEvent(eventName: string, params?: Record<string, string | number>): void {
  if (typeof window === "undefined") return;
  try {
    window.dataLayer = window.dataLayer || [];
    if (typeof window.gtag === "function") {
      window.gtag("event", eventName, params || {});
      return;
    }
    window.dataLayer.push(["event", eventName, params || {}]);
  } catch {
    // Ignore analytics failures
  }
}

export function trackStorefrontCta(
  eventType: Extract<AnalyticsEventType, "digital_checkout_click" | "amazon_paperback_click">,
  extra?: { currency?: string; country?: string; value?: number }
): void {
  sendFirstPartyEvent(eventType);
  const params: Record<string, string | number> = {
    event_category: "storefront_cta",
  };
  if (eventType === "digital_checkout_click") {
    if (extra?.currency) params.currency = extra.currency.toUpperCase();
    if (extra?.country) params.country = extra.country.toUpperCase();
    if (typeof extra?.value === "number") params.value = extra.value;
  }
  trackGaEvent(eventType === "digital_checkout_click" ? "begin_checkout" : "amazon_paperback_click", params);
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}
