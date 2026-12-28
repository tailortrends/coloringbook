import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigValidationError, getEnv } from "@/lib/env";
import { toPostgresPlaceholders } from "@/lib/db/client";
import { closeDbForTests, getDb, INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import {
  claimUploadIntentForProcessing,
  claimWebhookEvent,
  cleanupExpiredUploadIntents,
  createDigitalAsset,
  createPendingOrder,
  createUploadIntent,
  finalizeWebhookEvent,
  getUploadIntentById,
  issueBrowserEntitlementBounded,
  issueEntitlementForOrder,
  markUploadIntentFailed,
  recordWebhookEvent,
  reserveDownloadAtomically,
  updateOrderStatus,
  updateStoreSettings,
} from "@/lib/db/repository";
import { processStripeWebhookEvent } from "@/lib/stripe/webhooks";
import { S3PrivateStorage } from "@/lib/storage/private-storage";
import nextConfig from "../next.config";
import { POST as createProductPost } from "@/app/api/admin/products/route";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-pg-test-"));
const dbFile = path.join(tmpRoot, "pg-unit.sqlite");

beforeEach(() => {
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.DATABASE_URL = "";
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.DOWNLOAD_TOKEN_SECRET = "d".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "e".repeat(40);
  getDb(dbFile);
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Postgres readiness, placeholders & hardening unit tests", () => {
  it("converts ? placeholders to $N while preserving literals", () => {
    const sql =
      "SELECT * FROM orders WHERE email = ? AND note = 'why?' AND status = ? AND quote = 'it''s ? ok' AND id = ?";
    expect(toPostgresPlaceholders(sql)).toBe(
      "SELECT * FROM orders WHERE email = $1 AND note = 'why?' AND status = $2 AND quote = 'it''s ? ok' AND id = $3"
    );
  });

  it("fails closed in production when DATABASE_URL or persistent storage is missing", () => {
    process.env.APP_ENV = "production";
    process.env.DATABASE_URL = "";
    process.env.PRIVATE_STORAGE_PROVIDER = "vercel_blob";
    expect(() => getEnv()).toThrow(ConfigValidationError);

    process.env.DATABASE_URL = "postgresql://user:pass@host.neon.tech/neondb?sslmode=require";
    process.env.PRIVATE_STORAGE_PROVIDER = "local";
    expect(() => getEnv()).toThrow(ConfigValidationError);

    process.env.PRIVATE_STORAGE_PROVIDER = "vercel_blob";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_mock_token_123456";
    expect(getEnv().APP_ENV).toBe("production");
  });

  it("F-01: configures restrictive CSP connect-src allowing Vercel Blob without https: wildcard", async () => {
    const groups = await nextConfig.headers!();
    const globalGroup = groups.find((g) => g.source === "/(.*)");
    const csp = globalGroup?.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
    expect(csp).toContain("https://blob.vercel-storage.com");
    expect(csp).toContain("https://*.blob.vercel-storage.com");
    expect(csp).toContain("https://vercel.com");
    expect(csp).toContain("https://*.r2.cloudflarestorage.com");
    expect(csp).toContain("https://api.stripe.com");
    expect(csp).toContain("https://www.googletagmanager.com");
    expect(csp).toContain("https://*.analytics.google.com");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toMatch(/connect-src[^;]*\shttps:(\s|;|$)/);
  });

  it("F-03: rejects cross-origin POST /api/admin/products with 403 CSRF protection", async () => {
    const req = new Request("http://localhost:3000/api/admin/products", {
      method: "POST",
      headers: {
        Origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ slug: "x", title: "Evil", priceCents: 100, coverImage: "/x.jpg" }),
    });
    const res = await createProductPost(req);
    expect(res.status).toBe(403);
  });

  it("F-02: allows retry after failed webhook and deduplicates processed events", async () => {
    const c1 = await claimWebhookEvent({ eventId: "evt_retry_1", eventType: "checkout.session.completed" });
    expect(c1.outcome).toBe("claimed");
    if (c1.outcome !== "claimed") return;
    const cConcurrent = await claimWebhookEvent({ eventId: "evt_retry_1", eventType: "checkout.session.completed" });
    expect(cConcurrent.outcome).toBe("in_progress");

    const f1 = await finalizeWebhookEvent({
      eventId: "evt_retry_1",
      leaseToken: c1.leaseToken,
      processingStatus: "failed",
      failureReason: "transient DB error",
    });
    expect(f1.updated).toBe(true);

    const cRetry = await claimWebhookEvent({ eventId: "evt_retry_1", eventType: "checkout.session.completed" });
    expect(cRetry.outcome).toBe("claimed");
    if (cRetry.outcome !== "claimed") return;

    const f2 = await finalizeWebhookEvent({
      eventId: "evt_retry_1",
      leaseToken: cRetry.leaseToken,
      processingStatus: "processed",
    });
    expect(f2.updated).toBe(true);
    const cDup = await claimWebhookEvent({ eventId: "evt_retry_1", eventType: "checkout.session.completed" });
    expect(cDup.outcome).toBe("duplicate");
  });

  it("F-02: retries failed checkout.session.completed event end-to-end when asset is later added", async () => {
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_wh_retry_001",
      environment: "test",
    });
    const event = {
      id: "evt_wh_retry_001",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_wh_retry_001",
          livemode: false,
          status: "complete",
          payment_status: "paid",
          payment_intent: "pi_test_wh_retry_001",
          currency: "usd",
          amount_subtotal: 699,
          amount_total: 699,
          total_details: { amount_tax: 0 },
          customer_details: { email: "retry@example.com" },
          metadata: { orderId: order.id },
        },
      },
    } as unknown as Stripe.Event;

    // Attempt 1 fails because no asset exists yet
    const r1 = await processStripeWebhookEvent(event);
    expect(r1.status).toBe("failed");

    // Seed asset, then retry — must NOT be suppressed as duplicate!
    await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "book.pdf",
      storageProvider: "local",
      privateStorageKey: "space-explorers/retry-book.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      checksum: "1".repeat(64),
      pageCount: 2,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: true,
      setActive: true,
    });
    const r2 = await processStripeWebhookEvent(event);
    expect(r2.status).toBe("processed");

    const r3 = await processStripeWebhookEvent(event);
    expect(r3.status).toBe("duplicate");
  });

  it("F-04: enforces atomic upload_intents claim, ownership, replay & expiry cleanup", async () => {
    const intent1 = await createUploadIntent({
      productId: INITIAL_PRODUCT_ID,
      storageProvider: "vercel_blob",
      storageKey: "space-explorers/intent-1.pdf",
      originalFilename: "book-v1.pdf",
      expectedSizeBytes: 1024,
      createdByEmail: "owner@example.com",
      diagnosticId: "diag_1",
      ttlMinutes: 15,
    });

    const wrongOwner = await claimUploadIntentForProcessing({
      intentId: intent1.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "other@example.com",
      storageKey: intent1.storageKey,
    });
    expect(wrongOwner.outcome).toBe("forbidden");

    const wrongKey = await claimUploadIntentForProcessing({
      intentId: intent1.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: "space-explorers/wrong.pdf",
    });
    expect(wrongKey.outcome).toBe("forbidden");

    const claimed = await claimUploadIntentForProcessing({
      intentId: intent1.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent1.storageKey,
    });
    expect(claimed.outcome).toBe("claimed");

    const duplicateClaim = await claimUploadIntentForProcessing({
      intentId: intent1.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent1.storageKey,
    });
    expect(duplicateClaim.outcome).toBe("in_progress");

    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "book-v1.pdf",
      storageProvider: "vercel_blob",
      privateStorageKey: intent1.storageKey,
      mimeType: "application/pdf",
      sizeBytes: 1024,
      checksum: "0".repeat(64),
      pageCount: 85,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: false,
      setActive: false,
      uploadIntentId: intent1.id,
    });
    const replay = await claimUploadIntentForProcessing({
      intentId: intent1.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent1.storageKey,
    });
    expect(replay.outcome).toBe("already_completed");
    if (replay.outcome === "already_completed") {
      expect(replay.asset?.id).toBe(asset.id);
    }

    await markUploadIntentFailed(intent1.id, "SHOULD_NOT_OVERWRITE_COMPLETED");
    expect((await getUploadIntentById(intent1.id))?.status).toBe("completed");

    const expiredIntent = await createUploadIntent({
      productId: INITIAL_PRODUCT_ID,
      storageProvider: "vercel_blob",
      storageKey: "space-explorers/intent-expired.pdf",
      originalFilename: "expired.pdf",
      expectedSizeBytes: 512,
      createdByEmail: "owner@example.com",
      diagnosticId: "diag_2",
      ttlMinutes: -5,
    });
    const cleaned = await cleanupExpiredUploadIntents();
    expect(cleaned.map((i) => i.id)).toContain(expiredIntent.id);
    expect((await getUploadIntentById(expiredIntent.id))?.status).toBe("expired");
  });

  it("F-05 & F-07: reserves downloads atomically and bounds browser entitlement issuance", async () => {
    await updateStoreSettings({ maxDownloads: 2 });
    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "test.pdf",
      storageProvider: "local",
      privateStorageKey: "space-explorers/dl-test.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      checksum: crypto.randomBytes(32).toString("hex"),
      pageCount: 2,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: true,
      setActive: true,
    });
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_bounded_001",
      environment: "test",
    });
    const paidOrder = (await updateOrderStatus(order.id, {
      paymentStatus: "paid",
      fulfillmentStatus: "fulfilled",
      paidAt: new Date().toISOString(),
    }))!;

    // Browser token cap = 5
    for (let i = 0; i < 5; i += 1) {
      const issued = await issueBrowserEntitlementBounded({ order: paidOrder, digitalAssetId: asset.id });
      expect(issued.ok).toBe(true);
    }
    const sixth = await issueBrowserEntitlementBounded({ order: paidOrder, digitalAssetId: asset.id });
    expect(sixth.ok).toBe(false);
    if (!sixth.ok) expect(sixth.reason).toBe("cap_reached");

    // Stale order (>24h) rejected
    const staleOrder = { ...paidOrder, paidAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() };
    const staleAttempt = await issueBrowserEntitlementBounded({ order: staleOrder, digitalAssetId: asset.id });
    expect(staleAttempt.ok).toBe(false);
    if (!staleAttempt.ok) expect(staleAttempt.reason).toBe("window_expired");

    // Atomic reservation stops at maxDownloads=2
    const ent = await issueEntitlementForOrder({ orderId: paidOrder.id, digitalAssetId: asset.id, source: "email" });
    expect((await reserveDownloadAtomically({ rawToken: ent.rawToken })).ok).toBe(true);
    expect((await reserveDownloadAtomically({ rawToken: ent.rawToken })).ok).toBe(true);
    const blocked = await reserveDownloadAtomically({ rawToken: ent.rawToken });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("limit_reached");
  });

  it("enforces unique Stripe checkout session & webhook deduplication constraints", async () => {
    await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_unique_1",
      environment: "test",
    });
    await expect(
      createPendingOrder({
        productId: INITIAL_PRODUCT_ID,
        amountSubtotal: 699,
        stripeCheckoutSessionId: "cs_test_unique_1",
        environment: "test",
      })
    ).rejects.toThrow();

    const first = await recordWebhookEvent({
      eventId: "evt_unique_1",
      eventType: "checkout.session.completed",
      processingStatus: "processed",
    });
    const second = await recordWebhookEvent({
      eventId: "evt_unique_1",
      eventType: "checkout.session.completed",
      processingStatus: "processed",
    });
    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("signs S3/R2 presigned GET URLs and includes friendly filename in storage keys (F-08)", () => {
    const s3 = new S3PrivateStorage({
      bucket: "tmcb-private-staging",
      region: "auto",
      endpoint: "https://account.r2.cloudflarestorage.com",
      accessKeyId: "ak_test",
      secretAccessKey: "sk_test_never_leak",
    });
    const key = s3.generateKey("space-explorers", "pdf", "Space Explorers Digital.pdf");
    expect(key).toMatch(/^space-explorers\/[a-f0-9-]+\/Space-Explorers-Digital\.pdf$/);

    const getUrl = s3.createPresignedGetUrl(key, "Space Explorers.pdf", "attachment", 120);
    expect(getUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
    expect(getUrl).toContain("X-Amz-Expires=120");
    expect(getUrl).toContain("response-content-type=application%2Fpdf");
    expect(getUrl).toContain("response-content-disposition=attachment");
    expect(getUrl).not.toContain("sk_test_never_leak");
  });
});
