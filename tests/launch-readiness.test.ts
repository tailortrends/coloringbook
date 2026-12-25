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
    expect(email.html).toContain("tailormadecoloringbook@gmail.com");
  });
});

describe("Digital download Refund Policy page", () => {
  it("includes Tailor Trends LLC, digital-only final-sale rule, exceptions, support email, and review notice", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/refunds/page.tsx"), "utf8");
    expect(src).toContain("Tailor Trends LLC");
    expect(src).toContain("TailorMade Coloring Book");
    expect(src).toContain("sales are generally final after successful download");
    expect(src).toContain("No physical book is printed or shipped");
    expect(src).toContain("Defective or incorrect files");
    expect(src).toContain("Duplicate charges");
    expect(src).toContain("Mandatory consumer rights");
    expect(src).toContain("tailormadecoloringbook@gmail.com");
    expect(src).toContain("does not constitute formal legal advice");

    const storefront = fs.readFileSync(path.resolve(process.cwd(), "src/components/StorefrontView.tsx"), "utf8");
    expect(storefront).toContain("/refunds");
    expect(storefront).toContain("Sales are");
    expect(storefront).toContain("generally final after successful download");

    const footer = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteFooter.tsx"), "utf8");
    expect(footer).toContain("/refunds");

    const success = fs.readFileSync(path.resolve(process.cwd(), "src/components/CheckoutSuccessClient.tsx"), "utf8");
    expect(success).toContain("/refunds");
  });
});
