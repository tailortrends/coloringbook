import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbClientForTests, getDbClient, runMigrationsExplicitly } from "@/lib/db/client";
import {
  acknowledgeOperationalAlert,
  claimNextEmailOutboxBatch,
  claimUploadIntentForProcessing,
  claimWebhookEvent,
  completeEmailOutboxItem,
  createDigitalAsset,
  createOperationalAlert,
  createPendingOrder,
  createUploadIntent,
  enqueueEmailOutbox,
  finalizeWebhookEvent,
  getOrderById,
  issueBrowserEntitlementBounded,
  issueEntitlementForOrder,
  markUploadIntentFailed,
  reserveDownloadAtomically,
  retryEmailOutboxItem,
  updateOrderStatus,
} from "@/lib/db/repository";
import { processStripeWebhookEvent } from "@/lib/stripe/webhooks";
import type Stripe from "stripe";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";

function isLocalPostgresUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

const dbUrl = process.env.DATABASE_URL || "";
const isLocal = isLocalPostgresUrl(dbUrl);
const allowedHost = isLocal || process.env.ALLOW_REMOTE_PG_TESTS === "1";

// N-11: Fail closed unless explicitly opted into destructive Postgres integration tests
// against a non-production database (local by default; remote requires ALLOW_REMOTE_PG_TESTS=1).
const RUN =
  process.env.RUN_PG_TESTS === "1" &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "1" &&
  process.env.APP_ENV !== "production" &&
  Boolean(dbUrl) &&
  allowedHost;

const tag = `pgtest_${crypto.randomBytes(4).toString("hex")}`;

const createdOrderIds: string[] = [];
const createdAssetIds: string[] = [];
const createdIntentIds: string[] = [];
const createdWebhookIds: string[] = [];
const createdAlertIds: string[] = [];
const createdOutboxKeys: string[] = [];
const createdPaymentEventIds: string[] = [];
let seededAssetId: string | null = null;

describe.skipIf(!RUN)("Real PostgreSQL concurrency & hardening integration tests", () => {
  beforeAll(async () => {
    if (process.env.APP_ENV === "production") {
      throw new Error("REFUSING to run destructive Postgres tests with APP_ENV=production.");
    }
    if (!allowedHost) {
      throw new Error("REFUSING to run destructive Postgres tests against a remote DATABASE_URL.");
    }
    process.env.DOWNLOAD_TOKEN_SECRET = process.env.DOWNLOAD_TOKEN_SECRET || "p".repeat(40);
    process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "q".repeat(40);
    const mig = await runMigrationsExplicitly();
    expect(mig.dialect).toBe("postgres");
    expect(mig.migrations?.every((m) => Boolean(m.checksum))).toBe(true);

    const db = await getDbClient();
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM digital_assets WHERE product_id = ? ORDER BY version ASC LIMIT 1",
      [INITIAL_PRODUCT_ID]
    );
    if (existing) {
      seededAssetId = existing.id;
    } else {
      const a = await createDigitalAsset({
        productId: INITIAL_PRODUCT_ID,
        originalFilename: `${tag}-seed.pdf`,
        storageProvider: "local",
        privateStorageKey: `space-explorers/${tag}/seed.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 123,
        checksum: crypto.randomBytes(32).toString("hex"),
        pageCount: 1,
        pageWidthPt: 612,
        pageHeightPt: 792,
        orientation: "portrait",
        isTestEdition: true,
        setActive: true,
      });
      createdAssetIds.push(a.id);
      seededAssetId = a.id;
    }
  });

  afterAll(async () => {
    if (!RUN) return;
    const db = await getDbClient();
    for (const id of createdOrderIds) {
      await db.execute("DELETE FROM orders WHERE id = ?", [id]).catch(() => {});
    }
    for (const id of createdIntentIds) {
      await db.execute("DELETE FROM upload_intents WHERE id = ?", [id]).catch(() => {});
    }
    for (const id of createdAssetIds) {
      await db.execute("DELETE FROM digital_assets WHERE id = ?", [id]).catch(() => {});
    }
    for (const id of createdWebhookIds) {
      await db.execute("DELETE FROM webhook_events WHERE event_id = ?", [id]).catch(() => {});
    }
    for (const id of createdPaymentEventIds) {
      await db.execute("DELETE FROM stripe_payment_events WHERE event_id = ?", [id]).catch(() => {});
    }
    for (const key of createdOutboxKeys) {
      await db.execute("DELETE FROM email_outbox WHERE idempotency_key = ?", [key]).catch(() => {});
    }
    for (const id of createdAlertIds) {
      await db.execute("DELETE FROM operational_alerts WHERE id = ?", [id]).catch(() => {});
    }
    await closeDbClientForTests();
  });

  async function makePaidOrderWithDownloads(maxDl: number) {
    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: `cs_test_${tag}_${crypto.randomBytes(4).toString("hex")}`,
      environment: "test",
      customerEmail: `${tag}@example.com`,
    });
    createdOrderIds.push(order.id);
    const paid = (await updateOrderStatus(order.id, {
      paymentStatus: "paid",
      fulfillmentStatus: "fulfilled",
      paidAt: new Date().toISOString(),
    }))!;
    const ent = await issueEntitlementForOrder({
      orderId: paid.id,
      digitalAssetId: seededAssetId!,
      source: "email",
      maximumDownloads: maxDl,
    });
    return { order: paid, entitlement: ent.entitlement, rawToken: ent.rawToken };
  }

  it("N-2: 5 concurrent identical webhook claims allow exactly 1 winner; stale worker cannot overwrite newer result", async () => {
    const evtId = `evt_${tag}_concurrent`;
    createdWebhookIds.push(evtId);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" })
      )
    );
    const winners = results.filter((r) => r.outcome === "claimed");
    expect(winners).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "in_progress")).toHaveLength(4);
    const tokenA = winners[0].leaseToken;

    // Expire Worker A lease and reclaim with Worker B
    const db = await getDbClient();
    await db.execute("UPDATE webhook_events SET lease_expires_at = ?, claimed_at = ? WHERE event_id = ?", [
      new Date(Date.now() - 5 * 60_000).toISOString(),
      new Date(Date.now() - 5 * 60_000).toISOString(),
      evtId,
    ]);
    const claimB = await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" });
    expect(claimB.outcome).toBe("claimed");
    if (claimB.outcome !== "claimed") return;

    // Worker B succeeds; late Worker A fails — Worker A MUST be rejected!
    expect((await finalizeWebhookEvent({ eventId: evtId, leaseToken: claimB.leaseToken, processingStatus: "processed" })).updated).toBe(true);
    expect((await finalizeWebhookEvent({ eventId: evtId, leaseToken: tokenA, processingStatus: "failed", failureReason: "stale" })).updated).toBe(false);
    expect((await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" })).outcome).toBe("duplicate");
  });

  it("F-05: remaining=1 with 5 concurrent download requests allows exactly 1", async () => {
    const { rawToken } = await makePaidOrderWithDownloads(1);
    const res = await Promise.all(
      Array.from({ length: 5 }, () => reserveDownloadAtomically({ rawToken }))
    );
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    expect(res.filter((r) => !r.ok && r.reason === "limit_reached")).toHaveLength(4);
  });

  it("F-05: remaining=3 with 10 concurrent download requests allows exactly 3", async () => {
    const { rawToken } = await makePaidOrderWithDownloads(3);
    const res = await Promise.all(
      Array.from({ length: 10 }, () => reserveDownloadAtomically({ rawToken }))
    );
    expect(res.filter((r) => r.ok)).toHaveLength(3);
    expect(res.filter((r) => !r.ok && r.reason === "limit_reached")).toHaveLength(7);
  });

  it("F-05: remaining=5 with 20 concurrent download requests allows exactly 5", async () => {
    const { rawToken } = await makePaidOrderWithDownloads(5);
    const res = await Promise.all(
      Array.from({ length: 20 }, () => reserveDownloadAtomically({ rawToken }))
    );
    expect(res.filter((r) => r.ok)).toHaveLength(5);
    expect(res.filter((r) => !r.ok && r.reason === "limit_reached")).toHaveLength(15);
  });

  it("F-05: remaining=0 with 10 concurrent download requests allows 0", async () => {
    const { rawToken } = await makePaidOrderWithDownloads(1);
    expect((await reserveDownloadAtomically({ rawToken })).ok).toBe(true);
    const res = await Promise.all(
      Array.from({ length: 10 }, () => reserveDownloadAtomically({ rawToken }))
    );
    expect(res.filter((r) => r.ok)).toHaveLength(0);
    expect(res.filter((r) => !r.ok && r.reason === "limit_reached")).toHaveLength(10);
  });

  it("N-3: 10 concurrent upload intent claims allow exactly 1 winner; stale worker cannot fail reclaimed intent", async () => {
    const intent = await createUploadIntent({
      productId: INITIAL_PRODUCT_ID,
      storageProvider: "vercel_blob",
      storageKey: `space-explorers/${tag}/concurrent-intent.pdf`,
      originalFilename: `${tag}.pdf`,
      expectedSizeBytes: 100,
      createdByEmail: "owner@example.com",
      diagnosticId: `diag_${tag}`,
      ttlMinutes: 15,
    });
    createdIntentIds.push(intent.id);

    const claims = await Promise.all(
      Array.from({ length: 10 }, () =>
        claimUploadIntentForProcessing({
          intentId: intent.id,
          productId: INITIAL_PRODUCT_ID,
          actorEmail: "owner@example.com",
          storageKey: intent.storageKey,
        })
      )
    );
    const winners = claims.filter((c) => c.outcome === "claimed");
    expect(winners).toHaveLength(1);
    expect(claims.filter((c) => c.outcome === "in_progress")).toHaveLength(9);

    const leaseA = winners[0].leaseToken;
    const db = await getDbClient();
    await db.execute("UPDATE upload_intents SET lease_expires_at = ?, claimed_at = ? WHERE id = ?", [
      new Date(Date.now() - 10 * 60_000).toISOString(),
      new Date(Date.now() - 10 * 60_000).toISOString(),
      intent.id,
    ]);
    const claimB = await claimUploadIntentForProcessing({
      intentId: intent.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent.storageKey,
    });
    expect(claimB.outcome).toBe("claimed");
    if (claimB.outcome !== "claimed") return;

    expect((await markUploadIntentFailed(intent.id, "stale", leaseA)).updated).toBe(false);

    const asset = await createDigitalAsset({
      productId: INITIAL_PRODUCT_ID,
      originalFilename: `${tag}.pdf`,
      storageProvider: "vercel_blob",
      privateStorageKey: intent.storageKey,
      mimeType: "application/pdf",
      sizeBytes: 100,
      checksum: crypto.randomBytes(32).toString("hex"),
      pageCount: 1,
      pageWidthPt: 612,
      pageHeightPt: 792,
      orientation: "portrait",
      isTestEdition: true,
      setActive: false,
      uploadIntentId: intent.id,
      uploadIntentLeaseToken: claimB.leaseToken,
    });
    createdAssetIds.push(asset.id);

    const replay = await claimUploadIntentForProcessing({
      intentId: intent.id,
      productId: INITIAL_PRODUCT_ID,
      actorEmail: "owner@example.com",
      storageKey: intent.storageKey,
    });
    expect(replay.outcome).toBe("already_completed");
  });

  it("F-07: 10 concurrent browser token issuances never exceed maxBrowserTokens=5", async () => {
    const { order, entitlement } = await makePaidOrderWithDownloads(5);
    const res = await Promise.all(
      Array.from({ length: 10 }, () =>
        issueBrowserEntitlementBounded({
          order,
          digitalAssetId: entitlement.digitalAssetId,
          maxAgeHours: 24,
          maxBrowserTokens: 5,
        })
      )
    );
    expect(res.filter((r) => r.ok)).toHaveLength(5);
    expect(res.filter((r) => !r.ok && r.reason === "cap_reached")).toHaveLength(5);
  });

  it("N-4 (real PG): out-of-order full refund before fulfillment keeps order refunded & revoked", async () => {
    const db = await getDbClient();
    const assetRow = await db.queryOne<{ id: string }>(
      "SELECT id FROM digital_assets WHERE product_id = ? ORDER BY version ASC LIMIT 1",
      [INITIAL_PRODUCT_ID]
    );
    if (!assetRow) {
      const a = await createDigitalAsset({
        productId: INITIAL_PRODUCT_ID,
        originalFilename: `${tag}-seed.pdf`,
        storageProvider: "local",
        privateStorageKey: `space-explorers/${tag}/seed.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 123,
        checksum: crypto.randomBytes(32).toString("hex"),
        pageCount: 1,
        pageWidthPt: 612,
        pageHeightPt: 792,
        orientation: "portrait",
        isTestEdition: true,
        setActive: true,
      });
      createdAssetIds.push(a.id);
    }

    const order = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      stripeCheckoutSessionId: `cs_test_${tag}_ooo`,
      environment: "test",
      customerEmail: `${tag}-ooo@example.com`,
    });
    createdOrderIds.push(order.id);
    const piId = `pi_${tag}_ooo`;
    const refEvtId = `evt_${tag}_ooo_refund`;
    const paidEvtId = `evt_${tag}_ooo_paid`;
    createdWebhookIds.push(refEvtId, paidEvtId);
    createdPaymentEventIds.push(refEvtId);

    const r1 = await processStripeWebhookEvent({
      id: refEvtId,
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          id: `ch_${tag}_ooo`,
          payment_intent: piId,
          refunded: true,
          amount: 699,
          amount_refunded: 699,
          currency: "usd",
          status: "succeeded",
        },
      },
    } as unknown as Stripe.Event);
    expect(r1.status).toBe("processed");

    const r2 = await processStripeWebhookEvent({
      id: paidEvtId,
      type: "checkout.session.completed",
      livemode: false,
      data: {
        object: {
          id: `cs_test_${tag}_ooo`,
          status: "complete",
          payment_status: "paid",
          currency: "usd",
          amount_subtotal: 699,
          amount_total: 699,
          payment_intent: piId,
          livemode: false,
          metadata: { orderId: order.id },
          customer_details: { email: `${tag}-ooo@example.com` },
        },
      },
    } as unknown as Stripe.Event);
    expect(r2.status).toBe("processed");

    const saved = await getOrderById(order.id);
    expect(saved?.paymentStatus).toBe("refunded");
    expect(saved?.fulfillmentStatus).toBe("revoked");
    const activeCnt = await db.queryOne<{ cnt: string | number }>(
      "SELECT COUNT(*) AS cnt FROM download_entitlements WHERE order_id = ? AND status = 'active'",
      [order.id]
    );
    expect(Number(activeCnt?.cnt ?? 0)).toBe(0);
  });

  it("Outbox & Alerts (real PG): FOR UPDATE SKIP LOCKED prevents duplicate claims; retry & ack are idempotent", async () => {
    const key = `${tag}:outbox_skip_locked`;
    createdOutboxKeys.push(key);
    expect(
      await enqueueEmailOutbox({
        idempotencyKey: key,
        orderId: null,
        emailType: "purchase_confirmation",
        recipient: `${tag}@example.com`,
        subject: "PG Test",
        payload: { html: "<p>pg</p>", text: "pg" },
      })
    ).toBe(true);
    // Duplicate idempotency key is rejected cleanly
    expect(
      await enqueueEmailOutbox({
        idempotencyKey: key,
        orderId: null,
        emailType: "purchase_confirmation",
        recipient: `${tag}@example.com`,
        subject: "PG Test",
        payload: { html: "<p>pg</p>", text: "pg" },
      })
    ).toBe(false);

    // 5 concurrent claimers must claim this single row AT MOST once
    const batches = await Promise.all(
      Array.from({ length: 5 }, () => claimNextEmailOutboxBatch(5, 60_000))
    );
    const matching = batches.flat().filter((i) => i.idempotencyKey === key);
    expect(matching).toHaveLength(1);
    const claimed = matching[0];

    // While processing, retry must return in_progress
    expect((await retryEmailOutboxItem(claimed.id)).outcome).toBe("in_progress");

    // Mark permanent_failed -> manual retry requeues safely
    expect(
      (
        await completeEmailOutboxItem({
          id: claimed.id,
          leaseToken: claimed.leaseToken,
          outcome: "permanent_failed",
          error: "simulated bounce",
        })
      ).updated
    ).toBe(true);
    expect((await retryEmailOutboxItem(claimed.id)).outcome).toBe("requeued");

    // Re-claim, mark sent -> retry must return already_sent (never duplicate!)
    const reclaimed = (await claimNextEmailOutboxBatch(5, 60_000)).find(
      (i) => i.idempotencyKey === key
    );
    expect(reclaimed).toBeDefined();
    if (!reclaimed) return;
    expect(
      (
        await completeEmailOutboxItem({
          id: reclaimed.id,
          leaseToken: reclaimed.leaseToken,
          outcome: "sent",
        })
      ).updated
    ).toBe(true);
    expect((await retryEmailOutboxItem(reclaimed.id)).outcome).toBe("already_sent");

    // Alert acknowledgement idempotency
    const alert = await createOperationalAlert({
      category: "pg_test_alert",
      severity: "warning",
      sourceId: tag,
      message: "PG alert test",
    });
    createdAlertIds.push(alert.id);
    const ack1 = await acknowledgeOperationalAlert(alert.id);
    expect(ack1.found).toBe(true);
    expect(ack1.alreadyAcknowledged).toBe(false);
    const ack2 = await acknowledgeOperationalAlert(alert.id);
    expect(ack2.found).toBe(true);
    expect(ack2.alreadyAcknowledged).toBe(true);
  });
});
