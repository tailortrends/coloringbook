import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbClientForTests, getDbClient, runMigrationsExplicitly } from "@/lib/db/client";
import {
  claimUploadIntentForProcessing,
  claimWebhookEvent,
  createDigitalAsset,
  createPendingOrder,
  createUploadIntent,
  finalizeWebhookEvent,
  issueBrowserEntitlementBounded,
  issueEntitlementForOrder,
  reserveDownloadAtomically,
  updateOrderStatus,
  updateStoreSettings,
} from "@/lib/db/repository";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";

const RUN = process.env.RUN_PG_TESTS === "1" && Boolean(process.env.DATABASE_URL);
const tag = `pgtest_${crypto.randomBytes(4).toString("hex")}`;

const createdOrderIds: string[] = [];
const createdAssetIds: string[] = [];
const createdIntentIds: string[] = [];
const createdWebhookIds: string[] = [];
let originalMaxDownloads = 10;

describe.skipIf(!RUN)("Real PostgreSQL concurrency & hardening integration tests", () => {
  beforeAll(async () => {
    process.env.DOWNLOAD_TOKEN_SECRET = process.env.DOWNLOAD_TOKEN_SECRET || "p".repeat(40);
    process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "q".repeat(40);
    const mig = await runMigrationsExplicitly();
    expect(mig.dialect).toBe("postgres");
    expect(mig.migrations?.every((m) => Boolean(m.checksum))).toBe(true);

    const db = await getDbClient();
    const s = await db.queryOne<{ max_downloads: number }>(
      "SELECT max_downloads FROM store_settings WHERE id = 'default'"
    );
    originalMaxDownloads = Number(s?.max_downloads ?? 10);
  });

  afterAll(async () => {
    if (!RUN) return;
    const db = await getDbClient();
    await updateStoreSettings({ maxDownloads: originalMaxDownloads }).catch(() => {});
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
    await closeDbClientForTests();
  });

  async function makePaidOrderWithDownloads(maxDl: number) {
    const db = await getDbClient();
    await updateStoreSettings({ maxDownloads: maxDl });
    const assetRow = await db.queryOne<{ id: string }>(
      "SELECT id FROM digital_assets WHERE product_id = ? ORDER BY version ASC LIMIT 1",
      [INITIAL_PRODUCT_ID]
    );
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
      digitalAssetId: assetRow!.id,
      source: "email",
    });
    return { order: paid, entitlement: ent.entitlement, rawToken: ent.rawToken };
  }

  it("F-02: 5 concurrent identical webhook claims allow exactly 1 winner; failed event retries; stale lease reclaims", async () => {
    const evtId = `evt_${tag}_concurrent`;
    createdWebhookIds.push(evtId);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" })
      )
    );
    expect(results.filter((r) => r === "claimed")).toHaveLength(1);
    expect(results.filter((r) => r === "in_progress")).toHaveLength(4);

    // Fail the claimed event and confirm retry succeeds
    await finalizeWebhookEvent({ eventId: evtId, processingStatus: "failed", failureReason: "boom" });
    expect(await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" })).toBe("claimed");

    // Simulate stale processing claim (5 min old) and confirm reclaim succeeds
    const db = await getDbClient();
    await db.execute("UPDATE webhook_events SET claimed_at = ? WHERE event_id = ?", [
      new Date(Date.now() - 5 * 60_000).toISOString(),
      evtId,
    ]);
    expect(await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" })).toBe("claimed");

    await finalizeWebhookEvent({ eventId: evtId, processingStatus: "processed" });
    expect(await claimWebhookEvent({ eventId: evtId, eventType: "checkout.session.completed" })).toBe("duplicate");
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

  it("F-04: 10 concurrent upload intent claims allow exactly 1 winner and replay completed idempotently", async () => {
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
    expect(claims.filter((c) => c.outcome === "claimed")).toHaveLength(1);
    expect(claims.filter((c) => c.outcome === "in_progress")).toHaveLength(9);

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
});
