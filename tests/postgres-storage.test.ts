import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ConfigValidationError, getEnv } from "@/lib/env";
import { toPostgresPlaceholders } from "@/lib/db/client";
import { closeDbForTests, getDb, INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import {
  cleanupExpiredUploadIntents,
  createDigitalAsset,
  createPendingOrder,
  createUploadIntent,
  getUploadIntentById,
  markUploadIntentFailed,
  recordWebhookEvent,
} from "@/lib/db/repository";
import { S3PrivateStorage } from "@/lib/storage/private-storage";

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

describe("Postgres readiness, placeholders & upload intents", () => {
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
    expect(getEnv().APP_ENV).toBe("production");
  });

  it("tracks upload_intents through creation, failure, expiry cleanup, and completion", async () => {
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
    expect(intent1.status).toBe("pending");

    await markUploadIntentFailed(intent1.id, "SIZE_MISMATCH");
    expect((await getUploadIntentById(intent1.id))?.status).toBe("failed");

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

    const intentOk = await createUploadIntent({
      productId: INITIAL_PRODUCT_ID,
      storageProvider: "vercel_blob",
      storageKey: "space-explorers/intent-ok.pdf",
      originalFilename: "candidate.pdf",
      expectedSizeBytes: 2048,
      createdByEmail: "owner@example.com",
      diagnosticId: "diag_3",
      ttlMinutes: 15,
    });
    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "candidate.pdf",
      storageProvider: "vercel_blob",
      privateStorageKey: intentOk.storageKey,
      mimeType: "application/pdf",
      sizeBytes: 2048,
      checksum: "0".repeat(64),
      pageCount: 85,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: false,
      setActive: false,
      uploadIntentId: intentOk.id,
    });
    const completed = await getUploadIntentById(intentOk.id);
    expect(completed?.status).toBe("completed");
    expect(completed?.assetId).toBe(asset.id);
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

  it("signs S3/R2 presigned GET URLs with response-content-disposition and short TTL", () => {
    const s3 = new S3PrivateStorage({
      bucket: "tmcb-private-staging",
      region: "auto",
      endpoint: "https://account.r2.cloudflarestorage.com",
      accessKeyId: "ak_test",
      secretAccessKey: "sk_test_never_leak",
    });
    const getUrl = s3.createPresignedGetUrl(
      "space-explorers/book.pdf",
      "Space Explorers.pdf",
      "attachment",
      120
    );
    expect(getUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
    expect(getUrl).toContain("X-Amz-Expires=120");
    expect(getUrl).toContain("response-content-type=application%2Fpdf");
    expect(getUrl).toContain("response-content-disposition=attachment");
    expect(getUrl).not.toContain("sk_test_never_leak");
  });
});
