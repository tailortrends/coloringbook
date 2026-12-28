import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));
import {
  ConfigValidationError,
  LiveStripeGuardError,
  getBuildSafePublicAppUrl,
  getEnv,
  isCustomerFacingProduction,
  isNextBuildPhase,
  isTestEditionBlockedForCustomers,
} from "@/lib/env";
import { AMAZON_PAPERBACK_URL } from "@/lib/amazon";
import nextConfig from "../next.config";
import {
  DIGITAL_CTA_LABEL,
  DIGITAL_PDF_PAGE_COUNT_LABEL,
  PAPERBACK_CTA_LABEL,
  PAPERBACK_PAGE_COUNT_LABEL,
  RECOMMENDED_AGE_RANGE,
} from "@/lib/edition-specs";
import { getPrivateStorage, S3PrivateStorage } from "@/lib/storage/private-storage";
import { closeDbForTests, getDb, INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import {
  activateDigitalAsset,
  createDigitalAsset,
  createPendingOrder,
  getEntitlementByRawToken,
  getProductById,
  getStoreSettings,
  issueEntitlementForOrder,
  recordDownloadEvent,
  updateOrderStatus,
} from "@/lib/db/repository";
import { POST as recoverPost } from "@/app/api/download/recover/route";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { validateDownloadToken } from "@/lib/download/service";
import { GET as downloadGet } from "@/app/api/download/[token]/route";
import { POST as uploadUrlPost } from "@/app/api/admin/products/[id]/assets/upload-url/route";
import { POST as checkoutPost } from "@/app/api/checkout/session/route";

const ORIG_ENV = { ...process.env };
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-launch-hardening-"));
const dbFile = path.join(tmpRoot, "hardening.sqlite");

function restoreEnv() {
  process.env = { ...ORIG_ENV };
}

function setProdRuntimeBase(overrides: Record<string, string> = {}) {
  process.env.APP_ENV = "production";
  process.env.PUBLIC_APP_URL = "https://www.tailormadecoloringbook.com";
  process.env.DATABASE_URL = "postgresql://user:pass@ep-example.us-east-1.aws.neon.tech/prod";
  process.env.DOWNLOAD_TOKEN_SECRET = "d".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "a".repeat(40);
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.STRIPE_SECRET_KEY = "";
  process.env.STRIPE_PUBLISHABLE_KEY = "";
  delete process.env.NEXT_PHASE;
  Object.assign(process.env, overrides);
}

beforeEach(() => {
  restoreEnv();
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.DATABASE_URL = "";
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PRIVATE_STORAGE_DIR = path.join(tmpRoot, "private-storage");
  process.env.DOWNLOAD_TOKEN_SECRET = "test-download-secret-1234567890";
  process.env.ADMIN_SESSION_SECRET = "test-admin-secret-1234567890";
  process.env.STRIPE_SECRET_KEY = "sk_test_dummy_for_unit_tests";
  getDb(dbFile);
});

afterEach(() => {
  restoreEnv();
});

describe("Firebase build/runtime secret separation", () => {
  it("allows next build with APP_ENV=production without runtime-only secrets", () => {
    process.env.APP_ENV = "production";
    process.env.NEXT_PHASE = "phase-production-build";
    process.env.PUBLIC_APP_URL = "https://www.tailormadecoloringbook.com";
    process.env.DATABASE_URL = "";
    process.env.PRIVATE_STORAGE_PROVIDER = "s3";
    process.env.S3_BUCKET = "";
    process.env.S3_ENDPOINT = "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com";
    process.env.S3_ACCESS_KEY_ID = "";
    process.env.S3_SECRET_ACCESS_KEY = "";
    process.env.DOWNLOAD_TOKEN_SECRET = "dev-only-download-secret-change-in-production";
    process.env.ADMIN_SESSION_SECRET = "dev-only-admin-session-secret-change-in-production";
    process.env.ALLOW_LIVE_STRIPE = "false";

    expect(isNextBuildPhase()).toBe(true);
    expect(getEnv().APP_ENV).toBe("production");
    expect(getBuildSafePublicAppUrl()).toBe("https://www.tailormadecoloringbook.com");
  });

  it("still fail-closes at production runtime when secrets, database, or storage are missing", () => {
    setProdRuntimeBase({
      PRIVATE_STORAGE_PROVIDER: "s3",
      S3_BUCKET: "tmcb-digital-store-production",
      S3_ENDPOINT: "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com",
    });
    expect(() => getEnv()).toThrow(ConfigValidationError);

    setProdRuntimeBase({
      DATABASE_URL: "",
      PRIVATE_STORAGE_PROVIDER: "s3",
      S3_BUCKET: "tmcb-digital-store-production",
      S3_ENDPOINT: "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com",
      S3_ACCESS_KEY_ID: "real_looking_access_key",
      S3_SECRET_ACCESS_KEY: "real_looking_secret_key",
    });
    expect(() => getEnv()).toThrow(/DATABASE_URL/);
  });

  it("does not call getEnv during root layout module evaluation", () => {
    const layout = fs.readFileSync(path.resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(layout).toContain("getBuildSafePublicAppUrl");
    expect(layout).not.toContain("getPublicAppUrl");
    expect(layout).not.toContain("getEnv(");

    for (const route of ["privacy", "terms", "license", "refunds"]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), `src/app/${route}/page.tsx`), "utf8");
      expect(src).toContain('export const dynamic = "force-dynamic"');
    }
  });
});

describe("Production R2/S3 fail-closed behavior", () => {
  it("throws when PRIVATE_STORAGE_PROVIDER=s3 and credentials are missing", () => {
    setProdRuntimeBase({
      PRIVATE_STORAGE_PROVIDER: "s3",
      S3_BUCKET: "tmcb-digital-store-production",
      S3_ENDPOINT: "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com",
      S3_ACCESS_KEY_ID: "",
      S3_SECRET_ACCESS_KEY: "",
    });
    expect(() => getEnv()).toThrow(/R2\/S3|credentials|local disk/i);
    expect(() => getPrivateStorage()).toThrow(ConfigValidationError);
  });

  it("never silently falls back to local storage when s3 is selected", () => {
    process.env.APP_ENV = "test";
    process.env.PRIVATE_STORAGE_PROVIDER = "s3";
    process.env.S3_BUCKET = "tmcb-digital-store-production";
    process.env.S3_ENDPOINT = "";
    process.env.S3_ACCESS_KEY_ID = "";
    process.env.S3_SECRET_ACCESS_KEY = "";
    expect(() => getPrivateStorage()).toThrow(/s3|R2|credentials|endpoint/i);
  });

  it("rejects public r2.dev endpoints and placeholder credentials", () => {
    expect(
      () =>
        new S3PrivateStorage({
          bucket: "tmcb-digital-store-production",
          region: "auto",
          endpoint: "https://pub-example.r2.dev",
          accessKeyId: "real_looking_access_key",
          secretAccessKey: "real_looking_secret_key",
        })
    ).toThrow(/r2\.dev/);

    expect(
      () =>
        new S3PrivateStorage({
          bucket: "tmcb-digital-store-production",
          region: "auto",
          endpoint: "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com",
          accessKeyId: "replace_me",
          secretAccessKey: "replace_me",
        })
    ).toThrow(/placeholder/i);
  });
});

describe("Private upload/download authorization and entitlement checks", () => {
  it("rejects unauthenticated admin upload-url requests", async () => {
    const res = await uploadUrlPost(
      new Request("http://localhost:3000/api/admin/products/space-explorers-digital/assets/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({
          filename: "book.pdf",
          contentType: "application/pdf",
          sizeBytes: 1234,
        }),
      }),
      { params: Promise.resolve({ id: INITIAL_PRODUCT_ID }) }
    );
    expect(res.status).toBe(401);
  });

  it("denies download when the token is missing, unpaid, or unknown", async () => {
    const missing = await downloadGet(new Request("http://localhost:3000/api/download/short"), {
      params: Promise.resolve({ token: "short" }),
    });
    expect(missing.status).toBe(404);

    const unknown = await downloadGet(
      new Request("http://localhost:3000/api/download/abcdefghijklmnopqrstuvwxyz123456"),
      { params: Promise.resolve({ token: "abcdefghijklmnopqrstuvwxyz123456" }) }
    );
    expect(unknown.status).toBe(404);

    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "book.pdf",
      storageProvider: "local",
      privateStorageKey: "space-explorers/unpaid-test.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1234,
      checksum: "a".repeat(64),
      pageCount: 2,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: true,
    });
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_unpaid_download",
      environment: "test",
    });
    const issued = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
    });
    const unpaid = await validateDownloadToken(issued.rawToken);
    expect(unpaid.ok).toBe(false);
    if (!unpaid.ok) expect(unpaid.reason).toBe("unpaid");
  });
});

describe("Legal pages, Amazon paperback placement, and checkout separation", () => {
  it("publishes complete legal pages without draft placeholders", () => {
    for (const route of ["privacy", "terms", "license", "refunds"]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), `src/app/${route}/page.tsx`), "utf8");
      expect(src).toContain("Tailor Trends LLC");
      expect(src).toContain("TailorMade Coloring Book");
      expect(src).toContain("tailormadecoloringbook@gmail.com");
      expect(src).not.toContain("Draft — Pending");
      expect(src).not.toMatch(/pending owner/i);
    }

    const shell = fs.readFileSync(path.resolve(process.cwd(), "src/components/LegalPageShell.tsx"), "utf8");
    expect(shell).not.toContain("Draft — Pending Owner");

    const footer = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteFooter.tsx"), "utf8");
    expect(footer).toContain("/privacy");
    expect(footer).toContain("/terms");
    expect(footer).toContain("/license");
    expect(footer).toContain("/refunds");
  });

  it("places the Amazon paperback URL in purchase surfaces and keeps Stripe checkout separate", () => {
    expect(AMAZON_PAPERBACK_URL).toBe("https://www.amazon.com/dp/B0HWPW788N");

    const files = [
      "src/components/AmazonPaperbackLink.tsx",
      "src/components/StorefrontView.tsx",
      "src/components/SiteHeader.tsx",
      "src/components/SiteFooter.tsx",
      "src/components/PreviewGallery.tsx",
    ];
    for (const file of files) {
      const src = fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
      expect(src.includes("AmazonPaperbackLink") || src.includes(AMAZON_PAPERBACK_URL)).toBe(true);
    }

    const amazon = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AmazonPaperbackLink.tsx"),
      "utf8"
    );
    expect(amazon).toContain("PAPERBACK_CTA_LABEL");
    const paperbackCta = fs.readFileSync(path.resolve(process.cwd(), "src/lib/edition-specs.ts"), "utf8");
    expect(paperbackCta).toContain("Buy Paperback on Amazon ↗");
    expect(amazon).toContain('target="_blank"');
    expect(amazon).toContain('rel="noopener noreferrer"');
    expect(amazon).not.toContain("/api/checkout/session");

    const purchase = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/PurchaseButton.tsx"),
      "utf8"
    );
    expect(purchase).toContain("/api/checkout/session");
    expect(purchase).not.toContain("amazon.com");

    const checkout = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/checkout/session/route.ts"),
      "utf8"
    );
    expect(checkout).not.toContain("amazon.com");
    expect(checkout).not.toContain("B0HWPW788N");
  });

  it("syncs PreviewGallery purchase gating with storefront availability", () => {
    const gallery = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/PreviewGallery.tsx"),
      "utf8"
    );
    const storefront = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/StorefrontView.tsx"),
      "utf8"
    );
    expect(gallery).toContain("purchaseDisabled");
    expect(gallery).toContain("disabled={purchaseDisabled}");
    expect(gallery).toContain("createPortal");
    expect(storefront).toContain("purchaseDisabled={!canPurchase}");
  });
});

describe("Stripe live/test credential isolation", () => {
  it("keeps ALLOW_LIVE_STRIPE=false from accepting live keys and leaves live catalog IDs out of apphosting.yaml", () => {
    setProdRuntimeBase({
      PRIVATE_STORAGE_PROVIDER: "vercel_blob",
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_mock_token_123456",
      ALLOW_LIVE_STRIPE: "false",
      STRIPE_SECRET_KEY: "sk_live_should_be_blocked",
    });
    expect(() => getEnv()).toThrow(LiveStripeGuardError);

    const yaml = fs.readFileSync(path.resolve(process.cwd(), "apphosting.yaml"), "utf8");
    const active = yaml
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(active).toContain('value: "false"');
    expect(active).not.toContain("sk_live_");
    expect(active).not.toContain("prod_Vry5Mtvh3e3w4O");
    expect(active).not.toContain("prod_VrzBbDP0FbPnOR");
  });

  it("keeps digital PDF page counts distinct from the Amazon paperback page count", () => {
    expect(DIGITAL_PDF_PAGE_COUNT_LABEL).toBe("40+ printable pages (44 pages total)");
    expect(PAPERBACK_PAGE_COUNT_LABEL).toBe("84 pages total");

    const customerFiles = [
      "src/components/StorefrontView.tsx",
      "src/components/SiteFooter.tsx",
      "src/app/layout.tsx",
      "src/app/terms/page.tsx",
      "src/app/refunds/page.tsx",
      "src/lib/email/mailer.ts",
      "src/lib/edition-specs.ts",
    ];
    for (const file of customerFiles) {
      const src = fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
      expect(src).not.toMatch(/80\+/);
      expect(src).not.toMatch(/digital.{0,40}84 pages/i);
    }

    const storefront = fs.readFileSync(path.resolve(process.cwd(), "src/components/StorefrontView.tsx"), "utf8");
    expect(storefront).toContain("DIGITAL_PDF_PAGE_COUNT_LABEL");
    expect(storefront).toContain("PAPERBACK_PAGE_COUNT_LABEL");
    expect(storefront).not.toContain("80+");

    const footer = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteFooter.tsx"), "utf8");
    expect(footer).toContain("Imaginative coloring and activity books for curious young explorers");
    expect(footer).toContain("LEGAL_ENTITY");
    const specs = fs.readFileSync(path.resolve(process.cwd(), "src/lib/edition-specs.ts"), "utf8");
    expect(specs).toContain("Tailor Trends LLC");
    expect(footer).not.toContain("40+ printable");
    expect(footer).not.toContain("84-page");

    const layout = fs.readFileSync(path.resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(layout).toContain("40+ printable pages (44 pages total)");
    expect(layout).toContain("84-page paperback");

    const email = fs.readFileSync(path.resolve(process.cwd(), "src/lib/email/mailer.ts"), "utf8");
    expect(email).toContain("40+ printable pages (44 pages total)");
    expect(email).not.toContain("80+");
    expect(email).not.toContain("84 pages");
  });

  it("allows Vercel Blob and R2/S3 upload origins in CSP connect-src without a broad https wildcard", async () => {
    const groups = await nextConfig.headers!();
    const globalGroup = groups.find((g) => g.source === "/(.*)");
    const csp = globalGroup?.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
    const connectSrc = csp.split(";").map((part) => part.trim()).find((part) => part.startsWith("connect-src ")) || "";

    expect(connectSrc).toContain("https://vercel.com");
    expect(connectSrc).toContain("https://blob.vercel-storage.com");
    expect(connectSrc).toContain("https://*.blob.vercel-storage.com");
    expect(connectSrc).toContain("https://*.r2.cloudflarestorage.com");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com");
    expect(csp).toContain("https://www.google-analytics.com");
    expect(csp).toContain("https://*.google-analytics.com");
    expect(csp).toContain("https://*.analytics.google.com");
    expect(connectSrc).not.toMatch(/(^|\s)https:(\s|$)/);
    expect(connectSrc).not.toContain("r2.dev");
  });

  it("does not start Stripe checkout for paperback Amazon purchases", async () => {
    const res = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: "amazon-paperback" }),
      })
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    const body = (await res.json()) as { checkoutUrl?: string };
    expect(body.checkoutUrl).toBeUndefined();
  });

  it("keeps Storefront V2 brand, age range, CTAs, and centralized test notices consistent", () => {
    expect(RECOMMENDED_AGE_RANGE).toBe("Ages 4–6");
    expect(DIGITAL_CTA_LABEL).toBe("Get the Digital Edition");
    expect(PAPERBACK_CTA_LABEL).toBe("Buy Paperback on Amazon ↗");

    const customerFiles = [
      "src/components/StorefrontView.tsx",
      "src/components/SiteHeader.tsx",
      "src/components/SiteFooter.tsx",
      "src/components/AmazonPaperbackLink.tsx",
      "src/app/layout.tsx",
      "src/app/recover/page.tsx",
      "src/lib/edition-specs.ts",
    ];
    for (const file of customerFiles) {
      const src = fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
      expect(src).not.toContain("Tailormade");
      expect(src).not.toMatch(/4–8|4-8|6–12|6-12/);
      expect(src).not.toContain("(test PDF attached)");
      expect(src).not.toContain("restore access anytime");
    }

    const storefront = fs.readFileSync(path.resolve(process.cwd(), "src/components/StorefrontView.tsx"), "utf8");
    expect(storefront).toContain("AN ADVENTURE BEYOND THE STARS");
    expect(storefront).toContain("Big imagination starts in outer space.");
    expect(storefront).toContain("Printable Digital PDF");
    expect(storefront).toContain("RECOMMENDED_AGE_RANGE");
    expect(storefront).toContain("DIGITAL_CTA_LABEL");
    expect(storefront).toContain("Everything you need for your cosmic adventure");
    expect(storefront).toContain("Printable PDF for");
    expect(storefront).toContain("Paperback sold separately on Amazon.");
    expect(storefront).not.toContain("Pending verification");
    expect(storefront).not.toContain("Available once the PDF is attached");
    expect(storefront).not.toContain("Private Access");
    expect(storefront).not.toContain("benefits-grid-2x2");
    expect(storefront).toContain("A Universe Waiting for Color");
    expect(storefront).toContain("More than a coloring book. It&apos;s a little universe to explore.");
    expect(storefront).toContain("About the book");
    expect(storefront).toContain("Downloading & printing");
    expect(storefront).toContain("Licensing & support");
    expect(storefront).toContain("DIGITAL_PDF_PAGE_COUNT_LABEL");
    expect(storefront).toContain("PAPERBACK_PAGE_COUNT_LABEL");
    expect(storefront).not.toContain("Verified Digital Edition");
    expect(storefront).not.toContain("Get the Digital Coloring Book");

    const specs = fs.readFileSync(path.resolve(process.cwd(), "src/lib/edition-specs.ts"), "utf8");
    expect(specs).toContain("Blast Off! — Space Missions");
    expect(specs).toContain("Find Your Way — Spaceship Maze");
    expect(specs).toContain("Beyond the Stars — Alien Worlds");
    expect(specs).toContain("The Fearless Explorer");
    expect(specs).toContain("Discovering new worlds.");
    expect(specs).toContain("The Brilliant Little Robot");
    expect(specs).toContain("Solving cosmic mazes.");
    expect(specs).toContain("Finding the fun in everything.");

    const header = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteHeader.tsx"), "utf8");
    expect(header).toContain("Digital Edition —");
    expect(header).toContain("Get PDF");
    expect(header).toContain("Get PDF — Digital Edition —");
    expect(header).toContain("BRAND_NAME");
    expect(header).toContain("testPdfAttached");
    expect(header).toContain("compactOnMobile");
    expect(header.match(/<AmazonPaperbackLink/g)?.length).toBe(1);
    expect(header.match(/className="btn-gold btn-sm"/g)?.length).toBe(1);

    const amazon = fs.readFileSync(path.resolve(process.cwd(), "src/components/AmazonPaperbackLink.tsx"), "utf8");
    expect(amazon).toContain('aria-label="Buy Paperback on Amazon"');
    expect(amazon).toContain("compactOnMobile");

    expect(storefront).toContain("Digital PDF delivered after payment. Paperback sold separately on Amazon.");
    expect(storefront).toContain("Paperback purchases are handled by Amazon.");
    expect(storefront).toContain("showRefundNote={false}");
    expect(storefront).not.toContain("The paperback is sold separately on Amazon.");
    expect(storefront).not.toContain("currently attached PDF measures");
    expect(storefront).toContain("The Digital Edition is formatted for US Letter paper (8.5 × 11 inches).");
    expect(storefront).toContain("starts a new ${settings.downloadExpiryDays}-day window");
    expect(storefront).toContain("Downloads already used on the order still count toward");

    const footer = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteFooter.tsx"), "utf8");
    expect(footer).toContain("Little explorers. Big adventures.");
    expect(footer).toContain("Imaginative coloring and activity books for curious young explorers");
    expect(footer).toContain("Recover a Download");
    expect(footer).toContain("© 2026");
    expect(footer).toContain("All rights reserved.");

    const recover = fs.readFileSync(path.resolve(process.cwd(), "src/app/recover/page.tsx"), "utf8");
    expect(recover).toContain("Eligible completed purchases receive a fresh secure access link");
    expect(recover).toContain("starts a new {settings.downloadExpiryDays}-day window");
    expect(recover).toContain("Downloads already used on the order still count toward");
    expect(recover).toContain("settings.maxDownloads");

    const recoverRoute = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/download/recover/route.ts"), "utf8");
    expect(recoverRoute).toContain("revokeExisting: true");
    expect(recoverRoute).toContain("issueEntitlementForOrder");

    const entitlementIssuer = fs.readFileSync(path.resolve(process.cwd(), "src/lib/db/repository.ts"), "utf8");
    expect(entitlementIssuer).toContain("settings.downloadExpiryDays * 24 * 60 * 60 * 1000");
    expect(entitlementIssuer).toContain("download_count, created_at, revoked_at, last_downloaded_at");
    expect(entitlementIssuer).toContain("orderAllowed >= entitlement.maximumDownloads");

    const activate = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/admin/assets/[id]/activate/route.ts"), "utf8");
    expect(activate).toContain("isTestEditionBlockedForCustomers");
    const checkout = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/checkout/session/route.ts"), "utf8");
    expect(checkout).toContain("isTestEditionBlockedForCustomers");
    const download = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/download/[token]/route.ts"), "utf8");
    expect(download).toContain("isTestEditionBlockedForCustomers");

    const css = fs.readFileSync(path.resolve(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toContain(".nav-cta-group .amazon-label-full");
    expect(css).toContain(".nav-inner .brand-title");
    expect(css).not.toMatch(/^\s*\.amazon-label-full \{ display: none; \}/m);
    expect(css).not.toMatch(/^\s*\.brand-title \{ display: none; \}/m);
  });

  it("issues a new recovery window while keeping the order download cap", async () => {
    const settings = await getStoreSettings();
    const storageDir = process.env.PRIVATE_STORAGE_DIR || path.join(tmpRoot, "private-storage");
    fs.mkdirSync(path.join(storageDir, "space-explorers"), { recursive: true });
    fs.writeFileSync(path.join(storageDir, "space-explorers/recovery-test.pdf"), "%PDF-1.4 recovery-test");
    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "book.pdf",
      storageProvider: "local",
      privateStorageKey: "space-explorers/recovery-test.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1234,
      checksum: "b".repeat(64),
      pageCount: 44,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: false,
    });
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_recovery_window",
      environment: "test",
    });
    await updateOrderStatus(order.id, {
      paymentStatus: "paid",
      fulfillmentStatus: "fulfilled",
      customerEmail: "buyer@example.com",
      paidAt: new Date().toISOString(),
    });

    const original = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
    });
    const originalExpiry = new Date(original.entitlement.expiresAt).getTime();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const recovered = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
      revokeExisting: true,
    });
    expect(recovered.entitlement.downloadCount).toBe(0);
    expect(recovered.entitlement.maximumDownloads).toBe(settings.maxDownloads);
    expect(new Date(recovered.entitlement.expiresAt).getTime()).toBeGreaterThan(originalExpiry);
    expect((await validateDownloadToken(original.rawToken)).ok).toBe(false);
    expect((await validateDownloadToken(recovered.rawToken)).ok).toBe(true);

    getDb().prepare("UPDATE download_entitlements SET expires_at = ? WHERE id = ?").run(
      new Date(Date.now() - 60_000).toISOString(),
      recovered.entitlement.id
    );
    const expired = await validateDownloadToken(recovered.rawToken);
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.reason).toBe("expired");

    for (let i = 0; i < settings.maxDownloads; i += 1) {
      await recordDownloadEvent({
        entitlementId: recovered.entitlement.id,
        orderId: order.id,
        outcome: "allowed",
      });
    }
    const afterCap = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
      revokeExisting: true,
    });
    const blocked = await validateDownloadToken(afterCap.rawToken);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("limit_reached");
  });

  it("blocks TEST EDITION customer fulfillment in production and live checkout", () => {
    process.env.APP_ENV = "test";
    delete process.env.VERCEL_ENV;
    expect(isCustomerFacingProduction()).toBe(false);
    expect(isTestEditionBlockedForCustomers(true)).toBe(false);

    setProdRuntimeBase({
      PRIVATE_STORAGE_PROVIDER: "vercel_blob",
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_mock_token_123456",
      ALLOW_LIVE_STRIPE: "false",
    });
    expect(isCustomerFacingProduction()).toBe(true);
    expect(isTestEditionBlockedForCustomers(true)).toBe(true);
    expect(isTestEditionBlockedForCustomers(false)).toBe(false);

    process.env.VERCEL_ENV = "preview";
    expect(isCustomerFacingProduction()).toBe(false);
    expect(isTestEditionBlockedForCustomers(true)).toBe(false);
  });

  it("keeps the prior active PDF when activation fails and preserves paid entitlements after replacement", async () => {
    const storageDir = process.env.PRIVATE_STORAGE_DIR || path.join(tmpRoot, "private-storage");
    fs.mkdirSync(path.join(storageDir, "space-explorers"), { recursive: true });
    fs.writeFileSync(path.join(storageDir, "space-explorers/v1.pdf"), "%PDF-1.4 v1");
    fs.writeFileSync(path.join(storageDir, "space-explorers/v2.pdf"), "%PDF-1.4 v2");

    const v1 = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "v1.pdf",
      storageProvider: "local",
      privateStorageKey: "space-explorers/v1.pdf",
      mimeType: "application/pdf",
      sizeBytes: 12,
      checksum: "c".repeat(64),
      pageCount: 44,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: false,
      setActive: true,
    });
    const v2 = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "v2.pdf",
      storageProvider: "local",
      privateStorageKey: "space-explorers/v2.pdf",
      mimeType: "application/pdf",
      sizeBytes: 12,
      checksum: "d".repeat(64),
      pageCount: 44,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: false,
      setActive: false,
    });

    expect(await activateDigitalAsset(INITIAL_PRODUCT_ID, "missing-asset")).toBeNull();
    expect((await getProductById(INITIAL_PRODUCT_ID))?.digitalAssetId).toBe(v1.id);

    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_replace_pdf",
      environment: "test",
    });
    await updateOrderStatus(order.id, {
      paymentStatus: "paid",
      fulfillmentStatus: "fulfilled",
      customerEmail: "paid@example.com",
      paidAt: new Date().toISOString(),
    });
    const issued = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: v1.id,
    });

    await activateDigitalAsset(INITIAL_PRODUCT_ID, v2.id);
    expect((await getProductById(INITIAL_PRODUCT_ID))?.digitalAssetId).toBe(v2.id);
    const entitlement = await getEntitlementByRawToken(issued.rawToken);
    expect(entitlement?.digitalAssetId).toBe(v1.id);
    const download = await validateDownloadToken(issued.rawToken);
    expect(download.ok).toBe(true);
    if (download.ok) expect(download.asset.id).toBe(v1.id);
  });

  it("returns the same recovery response whether or not the email matches a paid order", async () => {
    resetRateLimitsForTests();
    const unknown = await recoverPost(
      new Request("http://localhost:3000/api/download/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com" }),
      })
    );
    const unknownBody = (await unknown.json()) as { ok?: boolean; message?: string };
    expect(unknown.status).toBe(200);
    expect(unknownBody.ok).toBe(true);

    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_recover_enum",
      environment: "test",
    });
    await updateOrderStatus(order.id, {
      paymentStatus: "paid",
      fulfillmentStatus: "fulfilled",
      customerEmail: "buyer@example.com",
      paidAt: new Date().toISOString(),
    });

    const known = await recoverPost(
      new Request("http://localhost:3000/api/download/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "buyer@example.com" }),
      })
    );
    const knownBody = (await known.json()) as { ok?: boolean; message?: string };
    expect(known.status).toBe(200);
    expect(knownBody).toEqual(unknownBody);
  });
});
