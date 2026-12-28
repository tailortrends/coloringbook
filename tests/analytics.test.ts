import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));

import { POST as collectPost } from "@/app/api/analytics/collect/route";
import { GET as adminAnalyticsGet } from "@/app/api/admin/analytics/route";
import {
  classifyTrafficSource,
  DEFAULT_GA_MEASUREMENT_ID,
  getGaMeasurementId,
} from "@/lib/analytics";
import {
  getAdminAnalyticsSnapshot,
  recordStorefrontAnalyticsEvent,
} from "@/lib/analytics-server";
import { closeDbForTests, getDb } from "@/lib/db/schema";
import nextConfig from "../next.config";

const ORIG_ENV = { ...process.env };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-analytics-"));
const dbFile = path.join(tmpRoot, "analytics.sqlite");

beforeEach(() => {
  process.env = { ...ORIG_ENV };
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.DATABASE_URL = "";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.DOWNLOAD_TOKEN_SECRET = "test-download-secret-1234567890";
  process.env.ADMIN_SESSION_SECRET = "test-admin-secret-1234567890";
  delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
  getDb(dbFile);
});

afterEach(() => {
  process.env = { ...ORIG_ENV };
  closeDbForTests();
});

describe("GA4 measurement ID and referral classification", () => {
  it("falls back to the production GA4 measurement ID", () => {
    expect(getGaMeasurementId()).toBe(DEFAULT_GA_MEASUREMENT_ID);
    expect(DEFAULT_GA_MEASUREMENT_ID).toBe("G-16N73S83R9");
  });

  it("classifies social referrers and UTM sources used by the campaign", () => {
    expect(classifyTrafficSource({ referrerHost: "l.facebook.com" })).toBe("Facebook");
    expect(classifyTrafficSource({ referrerHost: "www.tiktok.com" })).toBe("TikTok");
    expect(classifyTrafficSource({ referrerHost: "pinterest.com" })).toBe("Pinterest");
    expect(classifyTrafficSource({ referrerHost: "instagram.com" })).toBe("Instagram");
    expect(classifyTrafficSource({ referrerHost: "t.co" })).toBe("X");
    expect(classifyTrafficSource({})).toBe("Direct");
    expect(classifyTrafficSource({ utmSource: "facebook", referrerHost: "google.com" })).toBe("Facebook");
  });
});

describe("first-party analytics collection", () => {
  it("records anonymous page views and CTA clicks for the admin snapshot", async () => {
    await recordStorefrontAnalyticsEvent({
      eventType: "page_view",
      path: "/?utm_source=tiktok&utm_campaign=spring-launch",
      referrerHost: "www.tiktok.com",
      utmSource: "tiktok",
      utmCampaign: "spring-launch",
      visitorId: "visitor-aaa-111",
      sessionId: "session-aaa-111",
      userAgent: "Mozilla/5.0",
    });
    await recordStorefrontAnalyticsEvent({
      eventType: "digital_checkout_click",
      path: "/",
      visitorId: "visitor-aaa-111",
      sessionId: "session-aaa-111",
      userAgent: "Mozilla/5.0",
    });
    await recordStorefrontAnalyticsEvent({
      eventType: "amazon_paperback_click",
      path: "/",
      visitorId: "visitor-bbb-222",
      sessionId: "session-bbb-222",
      userAgent: "Mozilla/5.0",
    });

    const snapshot = await getAdminAnalyticsSnapshot();
    expect(snapshot.visitsToday).toBe(1);
    expect(snapshot.digitalCheckoutClicksToday).toBe(1);
    expect(snapshot.amazonClicksToday).toBe(1);
    expect(snapshot.topSources[0]?.label).toBe("TikTok");
    expect(snapshot.topCampaigns[0]?.label).toBe("spring-launch");
    expect(snapshot.recentActivity.length).toBe(3);
  });

  it("ignores admin paths and obvious bots", async () => {
    const admin = await recordStorefrontAnalyticsEvent({
      eventType: "page_view",
      path: "/admin",
      visitorId: "visitor-aaa-111",
      sessionId: "session-aaa-111",
      userAgent: "Mozilla/5.0",
    });
    const bot = await recordStorefrontAnalyticsEvent({
      eventType: "page_view",
      path: "/",
      visitorId: "visitor-aaa-111",
      sessionId: "session-aaa-111",
      userAgent: "Googlebot/2.1",
    });
    expect(admin.recorded).toBe(false);
    expect(bot.recorded).toBe(false);
    const snapshot = await getAdminAnalyticsSnapshot();
    expect(snapshot.recentActivity).toHaveLength(0);
  });

  it("accepts collect beacons without interrupting the storefront", async () => {
    const res = await collectPost(
      new Request("http://localhost:3000/api/analytics/collect", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0",
        },
        body: JSON.stringify({
          eventType: "page_view",
          path: "/products/space-explorers",
          visitorId: "visitor-ccc-333",
          sessionId: "session-ccc-333",
          utmSource: "pinterest",
        }),
      })
    );
    expect(res.status).toBe(204);
    const snapshot = await getAdminAnalyticsSnapshot();
    expect(snapshot.visitsToday).toBe(1);
    expect(snapshot.topSources[0]?.label).toBe("Pinterest");
  });

  it("protects admin analytics reads behind authentication", async () => {
    const res = await adminAnalyticsGet(new Request("http://localhost:3000/api/admin/analytics"));
    expect(res.status).toBe(401);
  });
});

describe("GA4 CSP and tag wiring", () => {
  it("allows Google Tag Manager and Analytics origins in CSP", async () => {
    const groups = await nextConfig.headers!();
    const globalGroup = groups.find((g) => g.source === "/(.*)");
    const csp = globalGroup?.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
    expect(csp).toContain("https://www.googletagmanager.com");
    expect(csp).toContain("https://www.google-analytics.com");
    expect(csp).toContain("https://*.google-analytics.com");
    expect(csp).toContain("https://*.analytics.google.com");
  });

  it("loads the GA4 tag from the root layout without the Firebase JS SDK", () => {
    const layout = fs.readFileSync(path.resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    const siteAnalytics = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/SiteAnalytics.tsx"),
      "utf8"
    );
    expect(layout).toContain("SiteAnalytics");
    expect(siteAnalytics).toContain("googletagmanager.com/gtag/js");
    expect(siteAnalytics).toContain("getGaMeasurementId");
    expect(siteAnalytics).not.toContain("firebase/analytics");
    expect(layout).not.toContain("firebase/app");
  });

  it("keeps Netlify secret scanning enabled while omitting non-deployed false-positive paths", () => {
    const toml = fs.readFileSync(path.resolve(process.cwd(), "netlify.toml"), "utf8");
    expect(toml).toContain("SECRETS_SCAN_OMIT_PATHS");
    expect(toml).toContain("apphosting.yaml");
    expect(toml).toContain("docs/**");
    expect(toml).toContain("tests/**");
    expect(toml).not.toContain("SECRETS_SCAN_ENABLED");
  });
});
