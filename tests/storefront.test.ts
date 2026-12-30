import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Stripe from "stripe";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { formatUsd, validatePriceCents } from "@/lib/money";
import {
  hashPassword,
  hashToken,
  signSessionValue,
  verifyPassword,
  verifySignedSessionValue,
} from "@/lib/crypto";
import { getEnv, LiveStripeGuardError } from "@/lib/env";
import { LocalPrivateStorage } from "@/lib/storage/private-storage";
import { PdfValidationError, validatePdfBuffer } from "@/lib/pdf/validate";
import { closeDbForTests, getDb, INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import {
  countAllowedDownloadsForOrder,
  createDigitalAsset,
  createPendingOrder,
  getOrderById,
  incrementDownloadCount,
  issueEntitlementForOrder,
  listEmailDeliveriesForOrder,
  listEntitlementsForOrder,
  recordDownloadEvent,
  updateStoreSettings,
} from "@/lib/db/repository";
import { reconcileCheckoutSessionObject } from "@/lib/stripe/reconcile";
import { processStripeWebhookEvent } from "@/lib/stripe/webhooks";
import { validateDownloadToken } from "@/lib/download/service";
import { checkRateLimit, resetRateLimitsForTests } from "@/lib/rate-limit";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-test-"));
const dbFile = path.join(tmpRoot, "test.sqlite");
const storageDir = path.join(tmpRoot, "private-storage");

async function buildSamplePdf(pageCount = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    doc.addPage([612, 792]);
  }
  return Buffer.from(await doc.save());
}

async function seedAsset() {
  const pdfBuf = await buildSamplePdf(2);
  const meta = await validatePdfBuffer(pdfBuf, "application/pdf");
  const storage = new LocalPrivateStorage(storageDir);
  const key = storage.generateKey("space-explorers", "pdf");
  await storage.put(key, pdfBuf);

  return createDigitalAsset({
    productId: INITIAL_PRODUCT_ID,
    originalFilename: "book.pdf",
    storageProvider: "local",
    privateStorageKey: key,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    checksum: meta.checksum,
    pageCount: meta.pageCount,
    pageWidthPt: meta.pageWidthPt,
    pageHeightPt: meta.pageHeightPt,
    orientation: meta.orientation,
    isTestEdition: true,
  });
}

beforeEach(() => {
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.DATABASE_URL = "";
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.STRIPE_SECRET_KEY = "sk_test_dummy_for_unit_tests";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PRIVATE_STORAGE_DIR = storageDir;
  process.env.EMAIL_PROVIDER = "local";
  process.env.DOWNLOAD_TOKEN_SECRET = "test-download-secret-1234567890";
  process.env.ADMIN_SESSION_SECRET = "test-admin-secret-1234567890";
  resetRateLimitsForTests();
  getDb(dbFile);
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Money & pricing helpers", () => {
  it("formats integer cents as USD", () => {
    expect(formatUsd(699)).toBe("$6.99");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(1250)).toBe("$12.50");
  });

  it("rejects non-integer or out-of-range prices", () => {
    expect(validatePriceCents(699)).toBe(699);
    expect(() => validatePriceCents(6.99)).toThrow();
    expect(() => validatePriceCents(10)).toThrow();
    expect(() => validatePriceCents(999_999)).toThrow();
  });
});

describe("Security guards & crypto", () => {
  it("refuses live Stripe keys outside authorized production mode", () => {
    process.env.APP_ENV = "development";
    process.env.ALLOW_LIVE_STRIPE = "false";
    process.env.STRIPE_SECRET_KEY = "sk_live_not_allowed";
    expect(() => getEnv()).toThrow(LiveStripeGuardError);
  });

  it("hashes and verifies passwords with scrypt", () => {
    const hash = hashPassword("StrongTestPass!2026");
    expect(verifyPassword("StrongTestPass!2026", hash)).toBe(true);
    expect(verifyPassword("WrongPassword", hash)).toBe(false);
    expect(hash).not.toContain("StrongTestPass");
  });

  it("detects tampered signed session cookies", () => {
    const signed = signSessionValue("abc123", "my-secret");
    expect(verifySignedSessionValue(signed, "my-secret")).toBe("abc123");
    expect(verifySignedSessionValue(`${signed}x`, "my-secret")).toBeNull();
    expect(verifySignedSessionValue(signed, "other-secret")).toBeNull();
  });

  it("blocks private storage inside public/ and path traversal keys", async () => {
    expect(() => new LocalPrivateStorage("public/secret")).toThrow(/public/);
    const storage = new LocalPrivateStorage(storageDir);
    await expect(storage.put("../escape.pdf", Buffer.from("nope"))).rejects.toThrow();
    await expect(storage.getBuffer("../../etc/passwd")).rejects.toThrow();
  });

  it("enforces sliding-window rate limits", async () => {
    expect((await checkRateLimit("k1", 2, 60_000)).allowed).toBe(true);
    expect((await checkRateLimit("k1", 2, 60_000)).allowed).toBe(true);
    const blocked = await checkRateLimit("k1", 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe("PDF validation", () => {
  it("validates genuine PDFs and extracts page count, dimensions, and checksum", async () => {
    const buf = await buildSamplePdf(3);
    const meta = await validatePdfBuffer(buf, "application/pdf");
    expect(meta.pageCount).toBe(3);
    expect(meta.pageWidthPt).toBe(612);
    expect(meta.pageHeightPt).toBe(792);
    expect(meta.orientation).toBe("portrait");
    expect(meta.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects non-PDF files pretending to be PDFs", async () => {
    await expect(
      validatePdfBuffer(Buffer.from("not a pdf"), "application/pdf")
    ).rejects.toThrow(PdfValidationError);
  });
});

describe("Stripe reconciliation, webhook idempotency & state machine", () => {
  it("reconciles a paid Stripe session when webhook never arrived, then handles delayed webhook idempotently", async () => {
    await seedAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_reconcile_001",
      environment: "test",
    });

    const paidSession = {
      id: "cs_test_reconcile_001",
      livemode: false,
      status: "complete",
      payment_status: "paid",
      payment_intent: "pi_test_reconcile_001",
      currency: "usd",
      amount_subtotal: 699,
      amount_total: 699,
      total_details: { amount_tax: 0 },
      customer_details: { email: "buyer@example.com" },
      metadata: { orderId: order.id },
    } as unknown as Stripe.Checkout.Session;

    // 1. Success-page reconciliation fulfills pending order without webhook
    const r1 = await reconcileCheckoutSessionObject(paidSession, "status_reconcile");
    expect(r1.outcome).toBe("paid");
    expect((await getOrderById(order.id))?.paymentStatus).toBe("paid");
    expect((await getOrderById(order.id))?.fulfillmentStatus).toBe("fulfilled");
    expect(await listEntitlementsForOrder(order.id)).toHaveLength(1);
    expect(
      (await listEmailDeliveriesForOrder(order.id)).filter((e) => e.emailType === "purchase_confirmation")
    ).toHaveLength(1);

    // 2. Repeating reconciliation is idempotent (no duplicate entitlement or email)
    const r2 = await reconcileCheckoutSessionObject(paidSession, "status_reconcile");
    expect(r2.outcome).toBe("already_paid");
    expect(await listEntitlementsForOrder(order.id)).toHaveLength(1);
    expect(
      (await listEmailDeliveriesForOrder(order.id)).filter((e) => e.emailType === "purchase_confirmation")
    ).toHaveLength(1);

    // 3. Delayed webhook arriving afterwards creates no duplicate entitlement or email
    const whResult = await processStripeWebhookEvent({
      id: "evt_delayed_001",
      type: "checkout.session.completed",
      data: { object: paidSession },
    } as unknown as Stripe.Event);
    expect(whResult.status).toBe("processed");
    expect(await listEntitlementsForOrder(order.id)).toHaveLength(1);
    expect(
      (await listEmailDeliveriesForOrder(order.id)).filter((e) => e.emailType === "purchase_confirmation")
    ).toHaveLength(1);

    // 4. Delayed failure event never overwrites paid order
    const failAfterPaid = await processStripeWebhookEvent({
      id: "evt_late_fail_001",
      type: "checkout.session.async_payment_failed",
      data: { object: paidSession },
    } as unknown as Stripe.Event);
    expect(failAfterPaid.status).toBe("processed");
    expect((await getOrderById(order.id))?.paymentStatus).toBe("paid");
  });

  it("rejects amount, currency, session-mapping, and test/live mismatches during reconciliation", async () => {
    await seedAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_guard_001",
      environment: "test",
    });

    const baseSession = {
      id: "cs_test_guard_001",
      livemode: false,
      status: "complete",
      payment_status: "paid",
      currency: "usd",
      amount_subtotal: 699,
      amount_total: 699,
      metadata: { orderId: order.id },
    };

    const amountMismatch = await reconcileCheckoutSessionObject(
      { ...baseSession, amount_subtotal: 199, amount_total: 199 } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(amountMismatch.outcome).toBe("mismatch");

    const currencyMismatch = await reconcileCheckoutSessionObject(
      { ...baseSession, currency: "eur" } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(currencyMismatch.outcome).toBe("mismatch");

    const overpayMismatch = await reconcileCheckoutSessionObject(
      { ...baseSession, amount_subtotal: 799, amount_total: 799 } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(overpayMismatch.outcome).toBe("mismatch");

    const modeMismatch = await reconcileCheckoutSessionObject(
      { ...baseSession, livemode: true } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(modeMismatch.outcome).toBe("mismatch");

    const wrongMapping = await reconcileCheckoutSessionObject(
      { ...baseSession, id: "cs_test_other_999" } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(wrongMapping.outcome).toBe("not_found");

    expect((await getOrderById(order.id))?.paymentStatus).toBe("pending");
    expect(await listEntitlementsForOrder(order.id)).toHaveLength(0);
  });

  it("fulfills localized EUR and JPY payments that match the order amount, and rejects a mismatched local session", async () => {
    await seedAsset();

    const eurOrder = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 649,
      currency: "eur",
      buyerCountry: "FR",
      stripeCheckoutSessionId: "cs_test_eur_fr_001",
      environment: "test",
    });
    const eurPaid = await reconcileCheckoutSessionObject(
      {
        id: "cs_test_eur_fr_001",
        livemode: false,
        status: "complete",
        payment_status: "paid",
        payment_intent: "pi_test_eur_fr_001",
        currency: "eur",
        amount_subtotal: 649,
        amount_total: 649,
        total_details: { amount_tax: 0 },
        customer_details: { email: "fr@example.com" },
        metadata: { orderId: eurOrder.id },
      } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(eurPaid.outcome).toBe("paid");
    expect((await getOrderById(eurOrder.id))?.paymentStatus).toBe("paid");

    const italyOrder = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 599,
      currency: "eur",
      buyerCountry: "IT",
      stripeCheckoutSessionId: "cs_test_eur_it_001",
      environment: "test",
    });
    const italyWrongTier = await reconcileCheckoutSessionObject(
      {
        id: "cs_test_eur_it_001",
        livemode: false,
        status: "complete",
        payment_status: "paid",
        currency: "eur",
        amount_subtotal: 649,
        amount_total: 649,
        metadata: { orderId: italyOrder.id },
      } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(italyWrongTier.outcome).toBe("mismatch");

    const jpyOrder = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 980,
      currency: "jpy",
      buyerCountry: "JP",
      stripeCheckoutSessionId: "cs_test_jpy_001",
      environment: "test",
    });
    const jpyPaid = await reconcileCheckoutSessionObject(
      {
        id: "cs_test_jpy_001",
        livemode: false,
        status: "complete",
        payment_status: "paid",
        payment_intent: "pi_test_jpy_001",
        currency: "jpy",
        amount_subtotal: 980,
        amount_total: 980,
        total_details: { amount_tax: 0 },
        customer_details: { email: "jp@example.com" },
        metadata: { orderId: jpyOrder.id },
      } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );
    expect(jpyPaid.outcome).toBe("paid");
    expect((await getOrderById(jpyOrder.id))?.currency).toBe("jpy");
    expect((await getOrderById(italyOrder.id))?.paymentStatus).toBe("pending");
  });

  it("fulfills an Adaptive Pricing USD session using session currency and amount, not presentment_details", async () => {
    await seedAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      buyerCountry: "CA",
      stripeCheckoutSessionId: "cs_test_adaptive_cad_001",
      environment: "test",
    });

    const adaptivePaid = await reconcileCheckoutSessionObject(
      {
        id: "cs_test_adaptive_cad_001",
        livemode: false,
        status: "complete",
        payment_status: "paid",
        payment_intent: "pi_test_adaptive_cad_001",
        currency: "usd",
        amount_subtotal: 699,
        amount_total: 699,
        total_details: { amount_tax: 0 },
        presentment_details: {
          presentment_amount: 980,
          presentment_currency: "cad",
        },
        customer_details: { email: "ca@example.com" },
        metadata: { orderId: order.id },
      } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );

    expect(adaptivePaid.outcome).toBe("paid");
    expect((await getOrderById(order.id))?.paymentStatus).toBe("paid");
    expect((await getOrderById(order.id))?.fulfillmentStatus).toBe("fulfilled");
    expect((await getOrderById(order.id))?.currency).toBe("usd");
    expect((await getOrderById(order.id))?.amountTotal).toBe(699);
  });

  it("handles expired sessions cleanly and never grants access", async () => {
    await seedAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_expired_001",
      environment: "test",
    });

    const expired = await reconcileCheckoutSessionObject(
      {
        id: "cs_test_expired_001",
        livemode: false,
        status: "expired",
        payment_status: "unpaid",
        currency: "usd",
        amount_subtotal: 699,
        amount_total: 699,
      } as unknown as Stripe.Checkout.Session,
      "status_reconcile"
    );

    expect(expired.outcome).toBe("expired");
    expect((await getOrderById(order.id))?.paymentStatus).toBe("expired");
    expect(await listEntitlementsForOrder(order.id)).toHaveLength(0);
  });

  it("does not roll back paid order if email provider throws", async () => {
    await seedAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_email_fail_001",
      environment: "test",
    });
    process.env.EMAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "re_invalid_test_key";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("Simulated email outage");
    };
    try {
      const res = await reconcileCheckoutSessionObject(
        {
          id: "cs_test_email_fail_001",
          livemode: false,
          status: "complete",
          payment_status: "paid",
          payment_intent: "pi_email_fail",
          currency: "usd",
          amount_subtotal: 699,
          amount_total: 699,
          customer_details: { email: "buyer@example.com" },
        } as unknown as Stripe.Checkout.Session,
        "webhook"
      );
      expect(res.outcome).toBe("paid");
      expect((await getOrderById(order.id))?.paymentStatus).toBe("paid");
      expect(await listEntitlementsForOrder(order.id)).toHaveLength(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("enforces order-level download limits across browser & email tokens and revokes on refund", async () => {
    const asset = await seedAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_1234567890",
      environment: "test",
    });

    const paidEvent = {
      id: "evt_paid_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_1234567890",
          livemode: false,
          status: "complete",
          payment_status: "paid",
          payment_intent: "pi_test_999",
          currency: "usd",
          amount_total: 699,
          amount_subtotal: 699,
          customer_details: { email: "buyer@example.com" },
          total_details: { amount_tax: 0 },
        },
      },
    } as unknown as Stripe.Event;

    expect((await processStripeWebhookEvent(paidEvent)).status).toBe("processed");
    expect((await processStripeWebhookEvent(paidEvent)).status).toBe("duplicate");

    await updateStoreSettings({ maxDownloads: 1 });
    const emailLink = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
      revokeExisting: true,
    });
    expect(emailLink.entitlement.accessTokenHash).toBe(
      hashToken(emailLink.rawToken, process.env.DOWNLOAD_TOKEN_SECRET)
    );
    const browserLink = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
      revokeExisting: false,
      expiryMinutes: 120,
    });

    expect((await validateDownloadToken(emailLink.rawToken)).ok).toBe(true);
    expect((await validateDownloadToken(browserLink.rawToken)).ok).toBe(true);

    await incrementDownloadCount(browserLink.entitlement.id);
    await recordDownloadEvent({
      entitlementId: browserLink.entitlement.id,
      orderId: order.id,
      outcome: "allowed",
    });
    expect(await countAllowedDownloadsForOrder(order.id)).toBe(1);

    const freshAfterLimit = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
      revokeExisting: false,
    });
    const overOrderCap = await validateDownloadToken(freshAfterLimit.rawToken);
    expect(overOrderCap.ok).toBe(false);
    if (!overOrderCap.ok) expect(overOrderCap.reason).toBe("limit_reached");

    const refundEvent = {
      id: "evt_refund_1",
      type: "charge.refunded",
      data: { object: { payment_intent: "pi_test_999", refunded: true } },
    } as unknown as Stripe.Event;
    expect((await processStripeWebhookEvent(refundEvent)).status).toBe("processed");
    expect((await getOrderById(order.id))?.paymentStatus).toBe("refunded");

    const latePaid = await processStripeWebhookEvent({
      ...paidEvent,
      id: "evt_paid_after_refund",
    } as unknown as Stripe.Event);
    expect(latePaid.status).toBe("processed");
    expect((await getOrderById(order.id))?.paymentStatus).toBe("refunded");
  });
});
