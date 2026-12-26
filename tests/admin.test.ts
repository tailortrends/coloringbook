import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/crypto";
import { ConfigValidationError, getEnv, isPlaceholderValue, isValidScryptHash } from "@/lib/env";
import {
  createAdminSession,
  verifyAdminCookieValue,
  verifyAdminCredentials,
  verifySameOrigin,
} from "@/lib/auth/session";
import { closeDbForTests, getDb, INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import {
  activateDigitalAsset,
  countEntitlementsReferencingAsset,
  createDigitalAsset,
  createPendingOrder,
  deleteDigitalAssetRecord,
  getDownloadDiagnostics,
  getEmailDiagnostics,
  getProductById,
  issueEntitlementForOrder,
  listCustomers,
  listOrdersPaginated,
  listRecentAuditLogs,
  recordAdminAuditLog,
  recordDownloadEvent,
  recordEmailDelivery,
  redactStripeId,
  updateOrderStatus,
} from "@/lib/db/repository";
import { LocalPrivateStorage, S3PrivateStorage } from "@/lib/storage/private-storage";
import { PdfValidationError, validatePdfBuffer } from "@/lib/pdf/validate";
import { buildSystemHealthReport } from "@/lib/admin/health";
import { getRuntimeEnvironmentLabel } from "@/lib/env";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-admin-test-"));
const dbFile = path.join(tmpRoot, "admin-test.sqlite");
const storageDir = path.join(tmpRoot, "private-storage");

async function buildSamplePdf(pageCount = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) doc.addPage([612, 792]);
  return Buffer.from(await doc.save());
}

beforeEach(() => {
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.PUBLIC_APP_URL = "http://localhost:3000";
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.DATABASE_URL = "";
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.STRIPE_SECRET_KEY = "sk_test_dummy_admin_unit";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_dummy_admin_unit";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PRIVATE_STORAGE_DIR = storageDir;
  process.env.EMAIL_PROVIDER = "local";
  process.env.DOWNLOAD_TOKEN_SECRET = "a".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "b".repeat(40);
  process.env.ADMIN_EMAIL = "owner@example.com";
  process.env.ADMIN_PASSWORD_HASH = hashPassword("TempAdminTestPass!2026");
  getDb(dbFile);
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Admin auth & env validation", () => {
  it("validates scrypt hashes and rejects malformed hashes safely", () => {
    expect(isValidScryptHash(process.env.ADMIN_PASSWORD_HASH!)).toBe(true);
    expect(isValidScryptHash("fakeRose123")).toBe(false);
    expect(isValidScryptHash("")).toBe(false);
    expect(verifyAdminCredentials("owner@example.com", "TempAdminTestPass!2026")).toBe(true);
    expect(verifyAdminCredentials("owner@example.com", "WrongPass")).toBe(false);

    process.env.ADMIN_PASSWORD_HASH = "not-a-valid-hash";
    expect(verifyAdminCredentials("owner@example.com", "not-a-valid-hash")).toBe(false);
  });

  it("rejects placeholder secrets in production mode", () => {
    expect(isPlaceholderValue("replace-with-random-32-byte-secret")).toBe(true);
    process.env.APP_ENV = "production";
    process.env.ADMIN_SESSION_SECRET = "replace-with-random-32-byte-secret";
    expect(() => getEnv()).toThrow(ConfigValidationError);
  });

  it("creates, verifies, and rejects tampered admin session cookies", async () => {
    const { cookieValue } = await createAdminSession("owner@example.com");
    expect((await verifyAdminCookieValue(cookieValue))?.email).toBe("owner@example.com");
    expect(await verifyAdminCookieValue(`${cookieValue}tampered`)).toBeNull();
  });

  it("enforces same-origin CSRF check on mutating requests", () => {
    const good = new Request("http://localhost:3000/api/admin/settings", {
      method: "PATCH",
      headers: { Origin: "http://localhost:3000" },
    });
    const bad = new Request("http://localhost:3000/api/admin/settings", {
      method: "PATCH",
      headers: { Origin: "https://evil.example.com" },
    });
    expect(verifySameOrigin(good)).toBe(true);
    expect(verifySameOrigin(bad)).toBe(false);
  });
});

describe("Orders pagination, redaction, customers, downloads & emails", () => {
  it("paginates, filters, redacts Stripe IDs, and aggregates customers accurately", async () => {
    const o1 = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_11112222333344445555",
      environment: "test",
      customerEmail: "alice@example.com",
    });
    await updateOrderStatus(o1.id, {
      paymentStatus: "paid",
      fulfillmentStatus: "fulfilled",
      stripePaymentIntentId: "pi_test_9999888877776666",
      paidAt: new Date().toISOString(),
    });
    await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_aaaaBBBBccccDDDD",
      environment: "test",
      customerEmail: "bob@example.com",
    });

    const page1 = await listOrdersPaginated({ environment: "test", page: 1, pageSize: 1 });
    expect(page1.total).toBe(2);
    expect(page1.totalPages).toBe(2);
    expect(page1.orders[0].stripeCheckoutSessionId).toBeNull();
    expect(redactStripeId("cs_test_11112222333344445555")).toBe("cs_test_1111…5555");

    const paidOnly = await listOrdersPaginated({ environment: "test", status: "paid" });
    expect(paidOnly.total).toBe(1);
    expect(paidOnly.orders[0].orderNumber).toBe(o1.orderNumber);

    const customers = await listCustomers({ environment: "test", search: "alice" });
    expect(customers).toHaveLength(1);
    expect(customers[0].paidOrderCount).toBe(1);
    expect(customers[0].totalSpentCents).toBe(699);

    await recordEmailDelivery({
      orderId: o1.id,
      emailType: "purchase_confirmation",
      recipient: "alice@example.com",
      deliveryStatus: "simulated",
    });
    const emailDiag = await getEmailDiagnostics();
    expect(emailDiag.deliveries[0].deliveryStatus).toBe("simulated");

    const dlDiag = await getDownloadDiagnostics("test");
    expect(dlDiag.paidWithoutDownload).toBe(1);
  });
});

describe("Candidate PDF workflow, activation & deletion guard", () => {
  it("preserves active asset on candidate upload, activates explicitly, and protects referenced assets", async () => {
    const storage = new LocalPrivateStorage(storageDir);
    const pdf1 = await buildSamplePdf(2);
    const meta1 = await validatePdfBuffer(pdf1, "application/pdf");
    const k1 = storage.generateKey("space-explorers", "pdf");
    await storage.put(k1, pdf1);
    const v1 = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "v1.pdf",
      storageProvider: "local",
      privateStorageKey: k1,
      ...meta1,
      isTestEdition: true,
      setActive: true,
    });

    const pdf2 = await buildSamplePdf(5);
    const meta2 = await validatePdfBuffer(pdf2, "application/pdf");
    const k2 = storage.generateKey("space-explorers", "pdf");
    await storage.put(k2, pdf2);
    const v2 = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "v2-candidate.pdf",
      storageProvider: "local",
      privateStorageKey: k2,
      ...meta2,
      isTestEdition: false,
      setActive: false,
    });

    // Candidate does NOT overwrite active v1
    expect((await getProductById(INITIAL_PRODUCT_ID))?.digitalAssetId).toBe(v1.id);

    // Reference v1 from a customer entitlement
    const ord = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      environment: "test",
    });
    const ent = await issueEntitlementForOrder({ orderId: ord.id, digitalAssetId: v1.id });
    await recordDownloadEvent({ entitlementId: ent.entitlement.id, orderId: ord.id, outcome: "allowed" });

    // Explicit activation switches active to v2
    await activateDigitalAsset(INITIAL_PRODUCT_ID, v2.id);
    expect((await getProductById(INITIAL_PRODUCT_ID))?.digitalAssetId).toBe(v2.id);
    expect(await countEntitlementsReferencingAsset(v1.id)).toBe(1);
    expect(await countEntitlementsReferencingAsset(v2.id)).toBe(0);

    // Delete works for unreferenced inactive candidate after switching back
    await activateDigitalAsset(INITIAL_PRODUCT_ID, v1.id);
    await deleteDigitalAssetRecord(v2.id);
    expect((await getProductById(INITIAL_PRODUCT_ID))?.digitalAssetId).toBe(v1.id);
  });
});

describe("System health & audit logs", () => {
  it("flags placeholder secrets and test-edition PDF without exposing secret values", async () => {
    process.env.DOWNLOAD_TOKEN_SECRET = "replace-with-random-32-byte-secret";
    process.env.ADMIN_PASSWORD_HASH = "malformed";

    const report = await buildSystemHealthReport();
    const json = JSON.stringify(report);
    expect(json).not.toContain("replace-with-random");
    expect(json).not.toContain("sk_test_dummy_admin_unit");

    const pwCheck = report.checks.find((c) => c.key === "admin_password_hash");
    const dlCheck = report.checks.find((c) => c.key === "download_token_secret");
    expect(pwCheck?.status).toBe("invalid");
    expect(dlCheck?.status).toBe("placeholder");
    expect(report.summary.localReady).toBe(false);
    expect(report.summary.productionReady).toBe(false);

    await recordAdminAuditLog({
      actorEmail: "owner@example.com",
      action: "asset.upload",
      targetType: "digital_asset",
      targetId: "asset_1",
      outcome: "success",
      detail: "v2 uploaded",
    });
    expect((await listRecentAuditLogs(5))[0].action).toBe("asset.upload");
  });

  it("generates AWS SigV4 presigned PUT URLs, rejects malformed PDFs with codes, and reports accurate env labels", async () => {
    const s3 = new S3PrivateStorage({
      bucket: "tmcb-private-test",
      region: "auto",
      endpoint: "https://example-account.r2.cloudflarestorage.com",
      accessKeyId: "test_access_key_id",
      secretAccessKey: "test_secret_access_key",
    });
    const putUrl = s3.createPresignedPutUrl("space-explorers/test-id.pdf", "application/pdf", 300);
    expect(putUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
    expect(putUrl).toContain("X-Amz-Signature=");
    expect(putUrl).toContain("tmcb-private-test/space-explorers/test-id.pdf");
    expect(putUrl).not.toContain("test_secret_access_key");

    await expect(validatePdfBuffer(Buffer.alloc(0), "application/pdf")).rejects.toMatchObject({
      name: "PdfValidationError",
      code: "EMPTY_FILE",
    });
    await expect(
      validatePdfBuffer(Buffer.from("%PDF-1.4 truncated garbage"), "application/pdf")
    ).rejects.toBeInstanceOf(PdfValidationError);
    await expect(
      validatePdfBuffer(Buffer.from("plain text"), "text/plain")
    ).rejects.toMatchObject({ code: "INVALID_MIME" });

    process.env.APP_ENV = "development";
    expect(getRuntimeEnvironmentLabel(true)).toBe("LOCAL DEVELOPMENT");
    process.env.APP_ENV = "staging";
    expect(getRuntimeEnvironmentLabel(true)).toBe("PREVIEW / STAGING");
    process.env.APP_ENV = "production";
    process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/db";
    process.env.PRIVATE_STORAGE_PROVIDER = "vercel_blob";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_mock_token_123456";
    process.env.STRIPE_SECRET_KEY = "";
    process.env.DOWNLOAD_TOKEN_SECRET = "p".repeat(40);
    process.env.ADMIN_SESSION_SECRET = "q".repeat(40);
    expect(getRuntimeEnvironmentLabel(false)).toBe("PRODUCTION — CHECKOUT DISABLED");
  });
});
