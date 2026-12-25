import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigValidationError, LiveStripeGuardError, getEnv } from "@/lib/env";
import { renderPurchaseEmail } from "@/lib/email/mailer";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

const ORIG_ENV = { ...process.env };

function setBaseProdEnv(overrides: Record<string, string>) {
  process.env.APP_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.PUBLIC_APP_URL = "https://www.tailormadecoloringbook.com";
  process.env.DATABASE_URL = "postgresql://user:pass@ep-example.us-east-1.aws.neon.tech/prod";
  process.env.PRIVATE_STORAGE_PROVIDER = "vercel_blob";
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_mock_token_123456";
  process.env.DOWNLOAD_TOKEN_SECRET = "d".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "a".repeat(40);
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.STRIPE_SECRET_KEY = "";
  process.env.STRIPE_PUBLISHABLE_KEY = "";
  delete process.env.EMAIL_FROM;
  delete process.env.SUPPORT_EMAIL;
  Object.assign(process.env, overrides);
}

afterEach(() => {
  process.env = { ...ORIG_ENV };
  vi.restoreAllMocks();
});

describe("Environment & credential isolation guards", () => {
  it("fails closed when live secret or publishable keys are set outside authorized production mode", () => {
    setBaseProdEnv({
      APP_ENV: "staging",
      VERCEL_ENV: "preview",
      ALLOW_LIVE_STRIPE: "false",
      STRIPE_SECRET_KEY: "sk_live_mock_preview_blocked",
    });
    expect(() => getEnv()).toThrow(LiveStripeGuardError);

    setBaseProdEnv({
      APP_ENV: "staging",
      VERCEL_ENV: "preview",
      ALLOW_LIVE_STRIPE: "false",
      STRIPE_PUBLISHABLE_KEY: "pk_live_mock_preview_blocked",
    });
    expect(() => getEnv()).toThrow(LiveStripeGuardError);

    setBaseProdEnv({
      APP_ENV: "production",
      ALLOW_LIVE_STRIPE: "false",
      STRIPE_SECRET_KEY: "rk_live_mock_prod_locked",
    });
    expect(() => getEnv()).toThrow(LiveStripeGuardError);
  });

  it("rejects test Stripe credentials when production live checkout is enabled", () => {
    setBaseProdEnv({
      ALLOW_LIVE_STRIPE: "true",
      STRIPE_SECRET_KEY: "sk_test_wrong_in_live_prod",
      STRIPE_PUBLISHABLE_KEY: "pk_live_valid_format",
    });
    expect(() => getEnv()).toThrow(ConfigValidationError);

    setBaseProdEnv({
      ALLOW_LIVE_STRIPE: "true",
      STRIPE_SECRET_KEY: "sk_live_valid_format",
      STRIPE_PUBLISHABLE_KEY: "pk_test_wrong_in_live_prod",
    });
    expect(() => getEnv()).toThrow(ConfigValidationError);
  });

  it("defaults EMAIL_FROM to orders@tailormadecoloringbook.com and SUPPORT_EMAIL to Gmail", () => {
    setBaseProdEnv({
      ALLOW_LIVE_STRIPE: "false",
      STRIPE_SECRET_KEY: "",
      STRIPE_PUBLISHABLE_KEY: "",
    });
    const env = getEnv();
    expect(env.EMAIL_FROM).toBe("TailorMade Coloring Book <orders@tailormadecoloringbook.com>");
    expect(env.SUPPORT_EMAIL).toBe("tailormadecoloringbook@gmail.com");
  });
});

describe("Canonical domain consistency", () => {
  it("uses https://www.tailormadecoloringbook.com across robots, sitemap, and purchase email links", () => {
    setBaseProdEnv({});
    const r = robots();
    expect(r.sitemap).toBe("https://www.tailormadecoloringbook.com/sitemap.xml");

    const sm = sitemap();
    expect(sm.every((entry) => entry.url.startsWith("https://www.tailormadecoloringbook.com"))).toBe(true);
    expect(sm.some((entry) => entry.url.endsWith("/refunds"))).toBe(true);

    const email = renderPurchaseEmail({
      productTitle: "Space Explorers: The Great Cosmic Adventure",
      orderNumber: "TMCB-20261225-000001",
      downloadPageUrl: "https://www.tailormadecoloringbook.com/download/tok123",
      supportEmail: "tailormadecoloringbook@gmail.com",
      expiryDays: 30,
      maxDownloads: 5,
    });
    expect(email.html).toContain("https://www.tailormadecoloringbook.com/download/tok123");
    expect(email.html).toContain("https://www.tailormadecoloringbook.com/refunds");
    expect(email.text).toContain("https://www.tailormadecoloringbook.com/refunds");
    expect(email.html).toContain("tailormadecoloringbook@gmail.com");
  });
});

describe("Digital download Refund Policy page", () => {
  it("includes exact policy copy and appears in product page, checkout button, footer, and order confirmation", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/refunds/page.tsx"), "utf8");
    expect(src).toContain("Digital Download Refund & Returns Policy");
    expect(src).toContain("Tailor Trends LLC");
    expect(src).toContain("TailorMade Coloring Book");
    expect(src).toContain("all sales are generally");
    expect(src).toContain("considered final once the purchased file has been successfully downloaded");
    expect(src).toContain("No physical product will be shipped for digital");
    expect(src).toContain("Defective or incorrect products");
    expect(src).toContain("Duplicate purchases");
    expect(src).toContain("Personal-use license");
    expect(src).toContain("tailormadecoloringbook@gmail.com");
    expect(src).toContain("does not limit any consumer rights that cannot lawfully be excluded");
    expect(src).not.toContain("Have it reviewed before relying on it legally");
    expect(src).not.toContain("Draft — Pending Owner");

    const storefront = fs.readFileSync(path.resolve(process.cwd(), "src/components/StorefrontView.tsx"), "utf8");
    expect(storefront).toContain("/refunds");

    const purchaseBtn = fs.readFileSync(path.resolve(process.cwd(), "src/components/PurchaseButton.tsx"), "utf8");
    expect(purchaseBtn).toContain("/refunds");
    expect(purchaseBtn).toContain("generally non-refundable after successful download");

    const footer = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteFooter.tsx"), "utf8");
    expect(footer).toContain("/refunds");

    const success = fs.readFileSync(path.resolve(process.cwd(), "src/components/CheckoutSuccessClient.tsx"), "utf8");
    expect(success).toContain("/refunds");
  });
});

describe("Firebase App Hosting & Cloudflare R2 deployment package", () => {
  it("configures apphosting.yaml with ALLOW_LIVE_STRIPE=false, clean R2 origin, and zero hardcoded secrets", () => {
    const yaml = fs.readFileSync(path.resolve(process.cwd(), "apphosting.yaml"), "utf8");
    const activeLines = yaml
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(activeLines).toContain("minInstances: 0");
    expect(activeLines).toContain("maxInstances: 3");
    expect(activeLines).toContain('value: "false"');
    expect(activeLines).toContain("value: https://www.tailormadecoloringbook.com");
    expect(activeLines).toContain("value: tmcb-digital-store-production");
    expect(activeLines).toContain("value: https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com");
    expect(activeLines).toContain("tmcb-a3907");
    expect(activeLines).not.toContain("tmcb-ec772");
    expect(activeLines).not.toContain("prod_Vry5Mtvh3e3w4O");
    expect(activeLines).not.toContain("price_1UqE95FSDs6svZdEqIMs3AGl");
    expect(activeLines).not.toContain("r2.dev");
    expect(activeLines).not.toMatch(/sk_live_|rk_live_|sk_test_|whsec_|re_[A-Za-z0-9]{10,}|vercel_blob_rw_/);
  });

  it("generates R2 SigV4 presigned PUT/GET URLs without double-bucket paths even if endpoint includes bucket suffix", async () => {
    const { S3PrivateStorage } = await import("@/lib/storage/private-storage");
    const r2 = new S3PrivateStorage({
      bucket: "tmcb-digital-store-production",
      region: "auto",
      endpoint: "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com/tmcb-digital-store-production",
      accessKeyId: "test_access_key_id",
      secretAccessKey: "test_secret_access_key",
    });

    const putUrl = r2.createPresignedPutUrl("space-explorers/test.pdf", "application/pdf", 600);
    expect(putUrl).toContain(
      "https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com/tmcb-digital-store-production/space-explorers/test.pdf?"
    );
    expect(putUrl).not.toContain("/tmcb-digital-store-production/tmcb-digital-store-production/");
    expect(putUrl).toContain("X-Amz-Expires=600");

    const getUrl = r2.createPresignedGetUrl(
      "space-explorers/test.pdf",
      "space-explorers-digital-edition-44p.pdf",
      "attachment",
      120
    );
    expect(getUrl).toContain("X-Amz-Expires=120");
    expect(getUrl).toContain("response-content-disposition=attachment");
    expect(getUrl).toContain("response-content-type=application%2Fpdf");
    expect(getUrl).not.toContain("/tmcb-digital-store-production/tmcb-digital-store-production/");
  });
});
