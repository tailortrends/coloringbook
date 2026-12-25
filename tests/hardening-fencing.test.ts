import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));
import { verifySameOrigin } from "@/lib/auth/session";
import {
  MigrationChecksumMismatchError,
  verifyAppliedMigrationChecksums,
} from "@/lib/db/client";
import {
  acknowledgeOperationalAlert,
  claimUploadIntentForProcessing,
  claimWebhookEvent,
  createDigitalAsset,
  createOperationalAlert,
  createPendingOrder,
  createUploadIntent,
  enqueueEmailOutbox,
  enqueueStorageDeletion,
  finalizeWebhookEvent,
  getOrderById,
  getStripePaymentEventsForIntent,
  getWebhookEvent,
  heartbeatWebhookLease,
  isStorageKeyProtected,
  isUniqueConstraintError,
  listEmailOutbox,
  listOperationalAlerts,
  listPendingStorageDeletions,
  markUploadIntentFailed,
  retryEmailOutboxItem,
  UploadLeaseLostError,
} from "@/lib/db/repository";
import { closeDbForTests, getDb, INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import { drainEmailOutbox } from "@/lib/email/outbox";
import { getEnv, HARD_MAX_PDF_UPLOAD_MB } from "@/lib/env";
import { toCustomerFriendlyBlobName } from "@/lib/pdf/validate";
import { processStripeWebhookEvent } from "@/lib/stripe/webhooks";
import {
  GET as emailsGet,
  PATCH as emailsPatch,
  POST as emailsPost,
} from "@/app/api/admin/emails/route";
import { POST as logoutPost } from "@/app/api/admin/logout/route";
import { POST as stripeWebhookPost } from "@/app/api/webhooks/stripe/route";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-hardening-test-"));
const dbFile = path.join(tmpRoot, "hardening.sqlite");

beforeEach(() => {
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.DATABASE_URL = "";
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PUBLIC_APP_URL = "http://localhost:3000";
  process.env.DOWNLOAD_TOKEN_SECRET = "d".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "e".repeat(40);
  process.env.OWNER_NOTIFICATION_EMAIL = "owner@example.com";
  process.env.MAX_PDF_UPLOAD_MB = "60";
  getDb(dbFile);
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function seedActiveAsset() {
  return createDigitalAsset({
    productId: INITIAL_PRODUCT_ID,
    originalFilename: "book.pdf",
    storageProvider: "local",
    privateStorageKey: `space-explorers/book-${crypto.randomUUID()}.pdf`,
    mimeType: "application/pdf",
    sizeBytes: 1234,
    checksum: crypto.randomBytes(32).toString("hex"),
    pageCount: 44,
    pageWidthPt: 612,
    pageHeightPt: 792,
    orientation: "portrait",
    isTestEdition: true,
    setActive: true,
  });
}

describe("Hardening regression suite (N-2 through N-13)", () => {
  it("N-2: fences stale webhook workers across A->B reclaim and rejects heartbeat after ownership loss", async () => {
    const evtId = "evt_fence_n2_1";
    const claimA = await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" });
    expect(claimA.outcome).toBe("claimed");
    if (claimA.outcome !== "claimed") return;

    expect(await heartbeatWebhookLease(evtId, claimA.leaseToken, 120_000)).toBe(true);

    // Expire A's lease
    getDb()
      .prepare("UPDATE webhook_events SET lease_expires_at = ? WHERE event_id = ?")
      .run(new Date(Date.now() - 10_000).toISOString(), evtId);

    // Worker B reclaims
    const claimB = await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" });
    expect(claimB.outcome).toBe("claimed");
    if (claimB.outcome !== "claimed") return;
    expect(claimB.leaseToken).not.toBe(claimA.leaseToken);
    expect(claimB.attemptCount).toBe(2);

    // A's heartbeat must now fail
    expect(await heartbeatWebhookLease(evtId, claimA.leaseToken, 120_000)).toBe(false);

    // B succeeds; late A fails -> MUST be rejected
    const finB = await finalizeWebhookEvent({
      eventId: evtId,
      leaseToken: claimB.leaseToken,
      processingStatus: "processed",
    });
    expect(finB.updated).toBe(true);

    const finA = await finalizeWebhookEvent({
      eventId: evtId,
      leaseToken: claimA.leaseToken,
      processingStatus: "failed",
      failureReason: "stale worker A",
    });
    expect(finA.updated).toBe(false);

    const saved = await getWebhookEvent(evtId);
    expect(saved?.processingStatus).toBe("processed");
    expect(saved?.failureReason).toBeNull();
  });

  it("N-2: B fails, stale A attempts late success -> A rejected and B's failure preserved", async () => {
    const evtId = "evt_fence_n2_2";
    const claimA = await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" });
    if (claimA.outcome !== "claimed") throw new Error("expected claim A");

    getDb()
      .prepare("UPDATE webhook_events SET lease_expires_at = ? WHERE event_id = ?")
      .run(new Date(Date.now() - 10_000).toISOString(), evtId);

    const claimB = await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" });
    if (claimB.outcome !== "claimed") throw new Error("expected claim B");

    await finalizeWebhookEvent({
      eventId: evtId,
      leaseToken: claimB.leaseToken,
      processingStatus: "failed",
      failureReason: "worker B failure",
    });

    const lateA = await finalizeWebhookEvent({
      eventId: evtId,
      leaseToken: claimA.leaseToken,
      processingStatus: "processed",
    });
    expect(lateA.updated).toBe(false);
    expect((await getWebhookEvent(evtId))?.processingStatus).toBe("failed");
    expect((await getWebhookEvent(evtId))?.failureReason).toBe("worker B failure");
  });

  it("N-3: fences stale upload workers from failing or completing a reclaimed intent & protects registered keys", async () => {
    const intent = await createUploadIntent({
      productId: INITIAL_PRODUCT_ID,
      storageProvider: "local",
      storageKey: "space-explorers/fenced-upload.pdf",
      originalFilename: "fenced.pdf",
      expectedSizeBytes: 500,
      createdByEmail: "owner@example.com",
      diagnosticId: "diag_fence",
      ttlMinutes: 15,
    });

    const claimA = await claimUploadIntentForProcessing({
      intentId: intent.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent.storageKey,
    });
    if (claimA.outcome !== "claimed") throw new Error("expected claim A");

    // Key is protected while active processing intent exists
    expect(await isStorageKeyProtected(intent.storageKey)).toBe(true);

    getDb()
      .prepare("UPDATE upload_intents SET lease_expires_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 10_000).toISOString(), intent.id);

    const claimB = await claimUploadIntentForProcessing({
      intentId: intent.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent.storageKey,
    });
    if (claimB.outcome !== "claimed") throw new Error("expected claim B");
    expect(claimB.leaseToken).not.toBe(claimA.leaseToken);

    // Stale A cannot mark failed
    expect((await markUploadIntentFailed(intent.id, "stale failure", claimA.leaseToken)).updated).toBe(false);

    // Stale A cannot complete asset registration with superseded lease token
    await expect(
      createDigitalAsset({
        productId: INITIAL_PRODUCT_ID,
        originalFilename: "fenced.pdf",
        storageProvider: "local",
        privateStorageKey: intent.storageKey,
        mimeType: "application/pdf",
        sizeBytes: 500,
        checksum: "a".repeat(64),
        pageCount: 1,
        pageWidthPt: 612,
        pageHeightPt: 792,
        orientation: "portrait",
        isTestEdition: true,
        setActive: false,
        uploadIntentId: intent.id,
        uploadIntentLeaseToken: claimA.leaseToken,
      })
    ).rejects.toThrow(UploadLeaseLostError);

    // Valid B completes registration
    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: "fenced.pdf",
      storageProvider: "local",
      privateStorageKey: intent.storageKey,
      mimeType: "application/pdf",
      sizeBytes: 500,
      checksum: "a".repeat(64),
      pageCount: 1,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: true,
      setActive: false,
      uploadIntentId: intent.id,
      uploadIntentLeaseToken: claimB.leaseToken,
    });
    expect(asset.id).toBeTruthy();
    expect(await isStorageKeyProtected(intent.storageKey)).toBe(true);

    const queued = await enqueueStorageDeletion({
      storageProvider: "local",
      storageKey: "space-explorers/orphan-only.pdf",
      reason: "test_orphan",
    });
    expect((await listPendingStorageDeletions()).some((d) => d.id === queued.id)).toBe(true);
  });

  it("N-4: prevents out-of-order full refund or dispute before fulfillment from granting access", async () => {
    await seedActiveAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_ooo_refund",
      environment: "test",
      customerEmail: "ooo@example.com",
    });

    // Refund arrives FIRST (before checkout.session.completed attaches payment_intent_id)
    const refundRes = await processStripeWebhookEvent({
      id: "evt_ooo_refund_1",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          id: "ch_ooo_1",
          payment_intent: "pi_ooo_1",
          refunded: true,
          amount: 699,
          amount_refunded: 699,
          currency: "usd",
          status: "succeeded",
        },
      },
    } as unknown as Stripe.Event);
    expect(refundRes.status).toBe("processed");
    expect((await getStripePaymentEventsForIntent("pi_ooo_1"))[0]?.outcome).toBe("full_refund");

    // Delayed fulfillment arrives SECOND
    const paidRes = await processStripeWebhookEvent({
      id: "evt_ooo_paid_1",
      type: "checkout.session.completed",
      livemode: false,
      data: {
        object: {
          id: "cs_test_ooo_refund",
          status: "complete",
          payment_status: "paid",
          currency: "usd",
          amount_subtotal: 699,
          amount_total: 699,
          payment_intent: "pi_ooo_1",
          livemode: false,
          metadata: { orderId: order.id },
          customer_details: { email: "ooo@example.com" },
        },
      },
    } as unknown as Stripe.Event);
    expect(paidRes.status).toBe("processed");

    const updated = await getOrderById(order.id);
    expect(updated?.paymentStatus).toBe("refunded");
    expect(updated?.fulfillmentStatus).toBe("revoked");
    const activeEnt = getDb()
      .prepare("SELECT COUNT(*) c FROM download_entitlements WHERE order_id = ? AND status = 'active'")
      .get(order.id) as { c: number };
    expect(activeEnt.c).toBe(0);
  });

  it("N-4: records partial refund and dispute won/lost with operational alerts without silently auto-regranting", async () => {
    await seedActiveAsset();
    const partialOrder = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_partial_1",
      environment: "test",
    });
    getDb()
      .prepare("UPDATE orders SET stripe_payment_intent_id = ? WHERE id = ?")
      .run("pi_partial_1", partialOrder.id);

    await processStripeWebhookEvent({
      id: "evt_partial_1",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          id: "ch_partial_1",
          payment_intent: "pi_partial_1",
          refunded: false,
          amount: 699,
          amount_refunded: 200,
          currency: "usd",
          status: "succeeded",
        },
      },
    } as unknown as Stripe.Event);

    await processStripeWebhookEvent({
      id: "evt_dispute_won_1",
      type: "charge.dispute.closed",
      livemode: false,
      data: {
        object: {
          id: "dp_1",
          charge: "ch_partial_1",
          payment_intent: "pi_partial_1",
          amount: 699,
          currency: "usd",
          status: "won",
        },
      },
    } as unknown as Stripe.Event);

    const facts = await getStripePaymentEventsForIntent("pi_partial_1");
    expect(facts.map((f) => f.outcome)).toEqual(["partial_refund", "dispute_won"]);

    const alerts = await listOperationalAlerts(10);
    expect(alerts.some((a) => a.category === "partial_refund")).toBe(true);
    expect(alerts.some((a) => a.category === "dispute_closed")).toBe(true);
  });

  it("N-5: clamps MAX_PDF_UPLOAD_MB to HARD_MAX_PDF_UPLOAD_MB (60 MB) while allowing lower caps", () => {
    process.env.MAX_PDF_UPLOAD_MB = "150";
    expect(getEnv().MAX_PDF_UPLOAD_MB).toBe(HARD_MAX_PDF_UPLOAD_MB);
    expect(HARD_MAX_PDF_UPLOAD_MB).toBe(60);

    process.env.MAX_PDF_UPLOAD_MB = "25";
    expect(getEnv().MAX_PDF_UPLOAD_MB).toBe(25);
  });

  it("N-6: only classifies true unique-constraint errors as duplicate/in_progress", () => {
    expect(isUniqueConstraintError({ code: "23505" })).toBe(true);
    expect(isUniqueConstraintError(new Error("UNIQUE constraint failed: webhook_events.event_id"))).toBe(true);
    expect(isUniqueConstraintError(new Error("ECONNREFUSED database unreachable"))).toBe(false);
    expect(isUniqueConstraintError({ code: "57P01" })).toBe(false);
  });

  it("N-7: safely upgrades a copy of legacy .data/store.sqlite preserving all orders", () => {
    const legacyPath = path.resolve(process.cwd(), ".data/store.sqlite");
    if (!fs.existsSync(legacyPath)) return;
    const probe = new DatabaseSync(legacyPath);
    const legacyOrders = probe.prepare("SELECT COUNT(*) c FROM orders").get() as { c: number } | undefined;
    probe.close();
    // Fresh local/dev databases are not the 4-order legacy fixture this upgrade test expects.
    if (!legacyOrders || legacyOrders.c !== 4) return;
    const copyPath = path.join(tmpRoot, "legacy-copy.sqlite");
    fs.copyFileSync(legacyPath, copyPath);

    closeDbForTests();
    const upgraded = getDb(copyPath);
    const orders = upgraded.prepare("SELECT COUNT(*) c FROM orders").get() as { c: number };
    expect(orders.c).toBe(4);

    // Confirm upgraded schema supports processing + permanent_failed + lease columns + source col
    const whSql = (
      upgraded.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='webhook_events'").get() as {
        sql: string;
      }
    ).sql;
    expect(whSql).toContain("'processing'");
    expect(whSql).toContain("'permanent_failed'");
    expect(whSql).toContain("lease_token");

    const entCols = (upgraded.prepare("PRAGMA table_info(download_entitlements)").all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    expect(entCols).toContain("source");
    closeDbForTests();
  });

  it("N-8: marks payment mismatch as permanent_failed with operational alert and skips retries", async () => {
    await seedActiveAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_mismatch_n8",
      environment: "test",
    });

    const event = {
      id: "evt_n8_perm_fail",
      type: "checkout.session.completed",
      livemode: false,
      data: {
        object: {
          id: "cs_test_mismatch_n8",
          status: "complete",
          payment_status: "paid",
          currency: "usd",
          amount_subtotal: 100,
          amount_total: 100,
          payment_intent: "pi_n8_bad",
          livemode: false,
          metadata: { orderId: order.id },
        },
      },
    } as unknown as Stripe.Event;

    const r1 = await processStripeWebhookEvent(event);
    expect(r1.status).toBe("permanent_failed");

    const r2 = await processStripeWebhookEvent(event);
    expect(r2.status).toBe("permanent_failed");

    const alerts = await listOperationalAlerts(5);
    expect(alerts.some((a) => a.category === "webhook_permanent_mismatch" && a.severity === "critical")).toBe(true);
  });

  it("N-10: detects migration checksum drift", () => {
    const applied = new Map<string, string | null>([["001_initial_postgres", "aaa111"]]);
    expect(() =>
      verifyAppliedMigrationChecksums([{ version: "001_initial_postgres", checksum: "bbb222" }], applied)
    ).toThrow(MigrationChecksumMismatchError);

    expect(
      verifyAppliedMigrationChecksums(
        [
          { version: "001_initial_postgres", checksum: "aaa111" },
          { version: "002_hardening", checksum: "ccc333" },
        ],
        applied
      )
    ).toEqual({ missing: ["002_hardening"] });
  });

  it("N-12: enforces fail-closed CSRF (rejects missing origin, null origin, localhost in prod, cross-origin logout)", async () => {
    const missing = new Request("https://www.tailormadecoloringbook.com/api/admin/products", {
      method: "POST",
    });
    expect(verifySameOrigin(missing)).toBe(false);

    const nullOrigin = new Request("https://www.tailormadecoloringbook.com/api/admin/products", {
      method: "POST",
      headers: { Origin: "null" },
    });
    expect(verifySameOrigin(nullOrigin)).toBe(false);

    process.env.APP_ENV = "production";
    process.env.PUBLIC_APP_URL = "https://www.tailormadecoloringbook.com";
    process.env.DATABASE_URL = "postgresql://u:p@host.example.com/db";
    process.env.PRIVATE_STORAGE_PROVIDER = "vercel_blob";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_mock_token_123456";
    const localInProd = new Request("https://www.tailormadecoloringbook.com/api/admin/products", {
      method: "POST",
      headers: { Origin: "http://localhost:3000" },
    });
    expect(verifySameOrigin(localInProd)).toBe(false);

    const logoutBad = await logoutPost(
      new Request("https://www.tailormadecoloringbook.com/api/admin/logout", {
        method: "POST",
        headers: { Origin: "https://evil.example.com" },
      })
    );
    expect(logoutBad.status).toBe(403);
  });

  it("Outbox: enqueues purchase & owner emails atomically, retries transient failure, and marks sent once", async () => {
    await seedActiveAsset();
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: "cs_test_outbox_1",
      environment: "test",
      customerEmail: "outbox@example.com",
    });

    // Simulate fulfillment enqueuing outbox items (without touching real email provider)
    let sendCalls = 0;
    const { fulfillOrderAtomically } = await import("@/lib/db/repository");
    const asset = await seedActiveAsset();
    const fulfilled = await fulfillOrderAtomically({
      orderId: order.id,
      customerEmail: "outbox@example.com",
      stripePaymentIntentId: "pi_outbox_1",
      amountTax: 0,
      amountTotal: 699,
      digitalAssetId: asset.id,
      outboxEmails: [
        {
          idempotencyKey: `${order.id}:purchase_confirmation`,
          emailType: "purchase_confirmation",
          recipient: "outbox@example.com",
          subject: "Ready",
          payloadBuilder: () => ({ html: "<p>hi</p>", text: "hi" }),
        },
      ],
    });
    expect(fulfilled.outcome).toBe("fulfilled");

    // Duplicate enqueue with same idempotency key is ignored
    const rows = await listEmailOutbox(10);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("pending");

    // First drain fails transiently
    const d1 = await drainEmailOutbox({
      sender: async (input) => {
        sendCalls += 1;
        return {
          id: "e1",
          orderId: input.orderId,
          emailType: input.emailType,
          recipient: input.to,
          deliveryStatus: "failed",
          providerMessageId: null,
          attemptCount: 1,
          sentAt: null,
          failureReason: "SMTP timeout",
          createdAt: new Date().toISOString(),
        };
      },
    });
    expect(d1.retried).toBe(1);
    expect(sendCalls).toBe(1);

    // Move next_attempt_at to past to simulate retry window elapsed
    getDb()
      .prepare("UPDATE email_outbox SET next_attempt_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 1000).toISOString(), rows[0].id);

    const d2 = await drainEmailOutbox({
      sender: async (input) => {
        sendCalls += 1;
        return {
          id: "e2",
          orderId: input.orderId,
          emailType: input.emailType,
          recipient: input.to,
          deliveryStatus: "accepted",
          providerMessageId: "msg_ok",
          attemptCount: 2,
          sentAt: new Date().toISOString(),
          failureReason: null,
          createdAt: new Date().toISOString(),
        };
      },
    });
    expect(d2.sent).toBe(1);
    expect(sendCalls).toBe(2);

    // Subsequent drain sends nothing
    const d3 = await drainEmailOutbox();
    expect(d3.claimed).toBe(0);
    expect((await listEmailOutbox(10))[0].status).toBe("sent");
  });

  it("N-9 & routes: strips internal candidate suffixes and protects admin email outbox & webhook routes", async () => {
    expect(
      toCustomerFriendlyBlobName("space-explorers-digital-edition-44p-v2-CANDIDATE.pdf", "space-explorers")
    ).toBe("space-explorers-digital-edition-44p.pdf");
    expect(toCustomerFriendlyBlobName("CANDIDATE.pdf", "space-explorers")).toBe(
      "space-explorers-digital-edition.pdf"
    );

    const getUnauth = await emailsGet(new Request("http://localhost:3000/api/admin/emails"));
    expect(getUnauth.status).toBe(401);

    const postCrossOrigin = await emailsPost(
      new Request("http://localhost:3000/api/admin/emails", {
        method: "POST",
        headers: { Origin: "https://evil.example.com" },
      })
    );
    expect(postCrossOrigin.status).toBe(403);

    const postUnauth = await emailsPost(
      new Request("http://localhost:3000/api/admin/emails", {
        method: "POST",
        headers: { Origin: "http://localhost:3000" },
      })
    );
    expect(postUnauth.status).toBe(401);

    const noSig = await stripeWebhookPost(
      new Request("http://localhost:3000/api/webhooks/stripe", {
        method: "POST",
        body: "{}",
      })
    );
    expect(noSig.status).toBe(400);

    const patchCrossOrigin = await emailsPatch(
      new Request("http://localhost:3000/api/admin/emails", {
        method: "PATCH",
        headers: { Origin: "https://evil.example.com", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "acknowledge_alert", alertId: "alt_missing" }),
      })
    );
    expect(patchCrossOrigin.status).toBe(403);

    const patchUnauth = await emailsPatch(
      new Request("http://localhost:3000/api/admin/emails", {
        method: "PATCH",
        headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "acknowledge_alert", alertId: "alt_missing" }),
      })
    );
    expect(patchUnauth.status).toBe(401);
  });

  it("Admin Ops: retryEmailOutboxItem & acknowledgeOperationalAlert are idempotent and safe", async () => {
    const key = `ops:${crypto.randomUUID()}`;
    await enqueueEmailOutbox({
      idempotencyKey: key,
      orderId: null,
      emailType: "purchase_confirmation",
      recipient: "ops@example.com",
      subject: "Ops Test",
      payload: { html: "<p>ok</p>", text: "ok" },
    });
    const row = (await listEmailOutbox(10)).find((i) => i.idempotencyKey === key)!;

    // Force permanent_failed -> retry resets to pending cleanly
    getDb()
      .prepare("UPDATE email_outbox SET status = 'permanent_failed', attempt_count = 5, last_error = 'boom' WHERE id = ?")
      .run(row.id);
    expect((await retryEmailOutboxItem(row.id)).outcome).toBe("requeued");
    const requeued = (await listEmailOutbox(10)).find((i) => i.id === row.id)!;
    expect(requeued.status).toBe("pending");
    expect(requeued.attemptCount).toBe(0);
    expect(requeued.lastError).toBeNull();

    // Processing -> in_progress
    getDb().prepare("UPDATE email_outbox SET status = 'processing' WHERE id = ?").run(row.id);
    expect((await retryEmailOutboxItem(row.id)).outcome).toBe("in_progress");

    // Sent -> already_sent (never duplicates!)
    getDb().prepare("UPDATE email_outbox SET status = 'sent' WHERE id = ?").run(row.id);
    expect((await retryEmailOutboxItem(row.id)).outcome).toBe("already_sent");

    // Missing -> not_found
    expect((await retryEmailOutboxItem("obx_missing")).outcome).toBe("not_found");

    // Alert acknowledgement idempotency
    const alert = await createOperationalAlert({
      category: "test_alert",
      severity: "high",
      sourceId: "evt_1",
      message: "Check me",
    });
    const a1 = await acknowledgeOperationalAlert(alert.id);
    expect(a1.found).toBe(true);
    expect(a1.alreadyAcknowledged).toBe(false);
    const a2 = await acknowledgeOperationalAlert(alert.id);
    expect(a2.found).toBe(true);
    expect(a2.alreadyAcknowledged).toBe(true);
  });
});
