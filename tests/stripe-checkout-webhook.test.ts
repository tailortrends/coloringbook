import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Stripe from "stripe";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSessionCreate } = vi.hoisted(() => ({
  mockSessionCreate: vi.fn(),
}));

import * as stripeClientMod from "@/lib/stripe/client";
import {
  activateDigitalAsset,
  createDigitalAsset,
  createPendingOrder,
  createProduct,
  getOrderById,
  listEntitlementsForOrder,
  updateProduct,
  updateStoreSettings,
} from "@/lib/db/repository";
import { INITIAL_PRODUCT_ID, closeDbForTests, getDb } from "@/lib/db/schema";
import { renderPurchaseEmail } from "@/lib/email/mailer";
import { POST as checkoutPost } from "@/app/api/checkout/session/route";
import { POST as webhookPost } from "@/app/api/webhooks/stripe/route";

const TEST_WEBHOOK_SECRET = "whsec_test_local_regression_secret_123456";
const TEST_STRIPE_KEY = "sk_test_local_regression_key_123456";
const realTestStripe = new Stripe(TEST_STRIPE_KEY, { typescript: true });

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-stripe-reg-"));
const dbFile = path.join(tmpRoot, "stripe-reg.sqlite");
const storageDir = path.join(tmpRoot, "storage");

async function seedReadyAsset(productId: string, label: string) {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText(label);
  const bytes = Buffer.from(await doc.save());
  const storageKey = `assets/${productId}/${crypto.randomUUID()}.pdf`;
  const abs = path.join(storageDir, storageKey);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, bytes);

  const asset = await createDigitalAsset({
    productId,
    originalFilename: `${label}.pdf`,
    storageProvider: "local",
    privateStorageKey: storageKey,
    mimeType: "application/pdf",
    sizeBytes: bytes.length,
    checksum: crypto.createHash("sha256").update(bytes).digest("hex"),
    pageCount: 1,
    pageWidthPt: 612,
    pageHeightPt: 792,
    orientation: "portrait",
    isTestEdition: true,
    setActive: false,
  });
  await activateDigitalAsset(productId, asset.id);
  return asset;
}

function signWebhookRequest(eventObj: Record<string, unknown>, secret = TEST_WEBHOOK_SECRET) {
  const payload = JSON.stringify(eventObj);
  const signature = realTestStripe.webhooks.generateTestHeaderString({ payload, secret });
  return new Request("http://localhost:3000/api/webhooks/stripe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "stripe-signature": signature,
    },
    body: payload,
  });
}

beforeEach(async () => {
  closeDbForTests();
  vi.restoreAllMocks();
  mockSessionCreate.mockReset();

  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  fs.rmSync(storageDir, { recursive: true, force: true });
  fs.mkdirSync(storageDir, { recursive: true });

  process.env.APP_ENV = "test";
  process.env.ALLOW_LIVE_STRIPE = "false";
  process.env.DATABASE_URL = "";
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.PRIVATE_STORAGE_DIR = storageDir;
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PUBLIC_APP_URL = "http://localhost:3000";
  process.env.EMAIL_PROVIDER = "local";
  process.env.RESEND_API_KEY = "";
  process.env.STRIPE_SECRET_KEY = TEST_STRIPE_KEY;
  process.env.STRIPE_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
  process.env.STRIPE_PRICE_ID = "price_test_flagship_699";
  process.env.DOWNLOAD_TOKEN_SECRET = "d".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "a".repeat(40);
  process.env.OWNER_NOTIFICATION_EMAIL = "owner@example.com";

  getDb(dbFile);
  await updateStoreSettings({
    storeStatus: "open",
    checkoutEnabled: true,
    maxDownloads: 3,
    downloadExpiryDays: 30,
    refundRevokesAccess: true,
  });
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Dynamic purchase email subject", () => {
  it("uses the actual product title instead of hardcoding Space Explorers", () => {
    const email = renderPurchaseEmail({
      productTitle: "Ocean Friends Coloring Book",
      orderNumber: "TMCB-20261224-000100",
      downloadPageUrl: "http://localhost:3000/download/token123",
      supportEmail: "tailormadecoloringbook@gmail.com",
      expiryDays: 30,
      maxDownloads: 5,
    });
    expect(email.subject).toBe("Your Ocean Friends Coloring Book Is Ready!");
    expect(email.subject).not.toContain("Space Explorers");
    expect(email.html).toContain("Ocean Friends Coloring Book");
    expect(email.text).toContain("Ocean Friends Coloring Book");
  });
});

describe("Checkout session route pricing, metadata, and safety gates", () => {
  it("passes client_reference_id, metadata.orderId, mode=payment, {CHECKOUT_SESSION_ID}, and STRIPE_PRICE_ID for flagship $6.99 product", async () => {
    await seedReadyAsset(INITIAL_PRODUCT_ID, "space-flagship");
    mockSessionCreate.mockResolvedValue({
      id: "cs_test_flagship_1",
      url: "https://checkout.stripe.com/c/pay/cs_test_flagship_1",
    });
    vi.spyOn(stripeClientMod, "getStripeClient").mockReturnValue({
      checkout: { sessions: { create: mockSessionCreate } },
    } as unknown as Stripe);

    const res = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Attempt client-side price tampering — must be ignored server-side
        body: JSON.stringify({
          productId: INITIAL_PRODUCT_ID,
          priceCents: 1,
          amount: 1,
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    const params = mockSessionCreate.mock.calls[0][0] as Record<string, unknown>;
    expect(params.mode).toBe("payment");
    expect(params.success_url).toBe(
      "http://localhost:3000/checkout/success?session_id={CHECKOUT_SESSION_ID}"
    );
    expect(params.cancel_url).toBe("http://localhost:3000/checkout/cancel");
    expect(params.line_items).toEqual([{ price: "price_test_flagship_699", quantity: 1 }]);
    expect(params.adaptive_pricing).toEqual({ enabled: true });
    const metadata = params.metadata as Record<string, string>;
    expect(params.client_reference_id).toBe(metadata.orderId);
    expect(metadata.productId).toBe(INITIAL_PRODUCT_ID);
    expect(metadata.environment).toBe("test");
    const order = await getOrderById(metadata.orderId);
    expect(order?.currency).toBe("usd");
    expect(order?.amountSubtotal).toBe(699);
  });

  it("creates a localized Checkout Session from Netlify geo and ignores client-supplied country or price", async () => {
    await seedReadyAsset(INITIAL_PRODUCT_ID, "space-flagship-jp");
    mockSessionCreate.mockResolvedValue({
      id: "cs_test_flagship_jp",
      url: "https://checkout.stripe.com/c/pay/cs_test_flagship_jp",
    });
    vi.spyOn(stripeClientMod, "getStripeClient").mockReturnValue({
      checkout: { sessions: { create: mockSessionCreate } },
    } as unknown as Stripe);

    const geo = Buffer.from(JSON.stringify({ country: { code: "JP" } }), "utf8").toString("base64");
    const res = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-nf-geo": geo,
        },
        body: JSON.stringify({
          productId: INITIAL_PRODUCT_ID,
          country: "US",
          currency: "usd",
          priceCents: 1,
        }),
      })
    );

    expect(res.status).toBe(200);
    const params = mockSessionCreate.mock.calls[0][0] as {
      adaptive_pricing: { enabled: boolean };
      line_items: Array<{ price?: string; price_data?: { unit_amount: number; currency: string } }>;
      metadata: { orderId: string; currency: string; unitAmount: string; buyerCountry: string };
    };
    expect(params.adaptive_pricing).toEqual({ enabled: false });
    expect(params.line_items[0].price).toBeUndefined();
    expect(params.line_items[0].price_data).toMatchObject({ currency: "jpy", unit_amount: 980 });
    expect(params.metadata.buyerCountry).toBe("JP");
    const order = await getOrderById(params.metadata.orderId);
    expect(order?.currency).toBe("jpy");
    expect(order?.amountSubtotal).toBe(980);
    expect(order?.buyerCountry).toBe("JP");
  });

  it("keeps Adaptive Pricing enabled for default USD checkout from an unlisted country", async () => {
    await seedReadyAsset(INITIAL_PRODUCT_ID, "space-flagship-ca");
    mockSessionCreate.mockResolvedValue({
      id: "cs_test_flagship_ca",
      url: "https://checkout.stripe.com/c/pay/cs_test_flagship_ca",
    });
    vi.spyOn(stripeClientMod, "getStripeClient").mockReturnValue({
      checkout: { sessions: { create: mockSessionCreate } },
    } as unknown as Stripe);

    const geo = Buffer.from(JSON.stringify({ country: { code: "CA" } }), "utf8").toString("base64");
    const res = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-nf-geo": geo,
        },
        body: JSON.stringify({ productId: INITIAL_PRODUCT_ID }),
      })
    );

    expect(res.status).toBe(200);
    const params = mockSessionCreate.mock.calls[0][0] as {
      adaptive_pricing: { enabled: boolean };
      line_items: Array<{ price?: string; price_data?: { unit_amount: number; currency: string } }>;
      metadata: { orderId: string; buyerCountry: string };
    };
    expect(params.adaptive_pricing).toEqual({ enabled: true });
    expect(params.line_items[0].price).toBe("price_test_flagship_699");
    expect(params.metadata.buyerCountry).toBe("CA");
    const order = await getOrderById(params.metadata.orderId);
    expect(order?.currency).toBe("usd");
    expect(order?.amountSubtotal).toBe(699);
    expect(order?.buyerCountry).toBe("CA");
  });

  it("uses authoritative server-side price_data for secondary or repriced books", async () => {
    const secondary = await createProduct({
      slug: "jungle-pals",
      title: "Jungle Pals",
      subtitle: "Digital PDF",
      description: "Jungle coloring book",
      priceCents: 899,
      status: "active",
      coverImage: "/api/media/jungle-pals/cover.png",
    });
    await seedReadyAsset(secondary.id, "jungle-pals");

    mockSessionCreate.mockResolvedValue({
      id: "cs_test_secondary_1",
      url: "https://checkout.stripe.com/c/pay/cs_test_secondary_1",
    });
    vi.spyOn(stripeClientMod, "getStripeClient").mockReturnValue({
      checkout: { sessions: { create: mockSessionCreate } },
    } as unknown as Stripe);

    const res = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: secondary.id, priceCents: 100 }),
      })
    );
    expect(res.status).toBe(200);
    const params = mockSessionCreate.mock.calls[0][0] as {
      line_items: Array<{ price?: string; price_data?: { unit_amount: number; currency: string } }>;
      client_reference_id: string;
      metadata: { orderId: string };
    };
    expect(params.line_items[0].price).toBeUndefined();
    expect(params.line_items[0].price_data?.unit_amount).toBe(899);
    expect(params.line_items[0].price_data?.currency).toBe("usd");
    expect((mockSessionCreate.mock.calls[0][0] as { adaptive_pricing: { enabled: boolean } }).adaptive_pricing).toEqual({
      enabled: true,
    });
    expect(params.client_reference_id).toBe(params.metadata.orderId);
  });

  it("rejects draft/inactive products (404) and disabled checkout kill switch (503)", async () => {
    const draft = await createProduct({
      slug: "draft-book",
      title: "Draft Book",
      subtitle: "",
      description: "Not published",
      priceCents: 699,
      status: "draft",
      coverImage: "",
    });
    const rDraft = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: draft.id }),
      })
    );
    expect(rDraft.status).toBe(404);

    await updateProduct(draft.id, { status: "inactive" });
    const rInactive = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: draft.id }),
      })
    );
    expect(rInactive.status).toBe(404);

    await updateStoreSettings({ checkoutEnabled: false });
    const rDisabled = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: INITIAL_PRODUCT_ID }),
      })
    );
    expect(rDisabled.status).toBe(503);
  });
});

describe("Signed POST /api/webhooks/stripe across all 7 recommended events", () => {
  it("fails closed on missing/invalid signatures and processes completed, duplicate, async, expired, refund, and dispute events", async () => {
    await seedReadyAsset(INITIAL_PRODUCT_ID, "space-webhook");

    // Missing signature -> 400
    const missingSig = await webhookPost(
      new Request("http://localhost:3000/api/webhooks/stripe", {
        method: "POST",
        body: "{}",
      })
    );
    expect(missingSig.status).toBe(400);

    // Wrong signing secret -> 400
    const badSig = await webhookPost(
      signWebhookRequest({ id: "evt_bad", type: "checkout.session.completed" }, "whsec_wrong_secret")
    );
    expect(badSig.status).toBe(400);

    // 1. checkout.session.completed (paid) + duplicate replay
    const o1 = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_wh_1",
      environment: "test",
    });
    const completedEvt = {
      id: "evt_wh_completed_1",
      type: "checkout.session.completed",
      livemode: false,
      data: {
        object: {
          id: "cs_test_wh_1",
          status: "complete",
          payment_status: "paid",
          currency: "usd",
          amount_subtotal: 699,
          amount_total: 699,
          total_details: { amount_tax: 0 },
          payment_intent: "pi_wh_1",
          livemode: false,
          metadata: { orderId: o1.id },
          customer_details: { email: "buyer1@example.com" },
        },
      },
    };
    const r1 = await webhookPost(signWebhookRequest(completedEvt));
    expect(r1.status).toBe(200);
    expect((await r1.json()).status).toBe("processed");
    expect((await getOrderById(o1.id))?.paymentStatus).toBe("paid");
    expect((await listEntitlementsForOrder(o1.id)).length).toBe(1);

    const r1Dup = await webhookPost(signWebhookRequest(completedEvt));
    expect(r1Dup.status).toBe(200);
    expect((await r1Dup.json()).status).toBe("duplicate");
    expect((await listEntitlementsForOrder(o1.id)).length).toBe(1);

    // 2. checkout.session.async_payment_succeeded
    const o2 = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_wh_2",
      environment: "test",
    });
    const r2 = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_async_ok",
        type: "checkout.session.async_payment_succeeded",
        livemode: false,
        data: {
          object: {
            id: "cs_test_wh_2",
            status: "complete",
            payment_status: "paid",
            currency: "usd",
            amount_subtotal: 699,
            amount_total: 699,
            total_details: { amount_tax: 0 },
            payment_intent: "pi_wh_2",
            livemode: false,
            metadata: { orderId: o2.id },
            customer_details: { email: "buyer2@example.com" },
          },
        },
      })
    );
    expect(r2.status).toBe(200);
    expect((await getOrderById(o2.id))?.paymentStatus).toBe("paid");

    // 3. checkout.session.async_payment_failed
    const o3 = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_wh_3",
      environment: "test",
    });
    const r3 = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_async_fail",
        type: "checkout.session.async_payment_failed",
        livemode: false,
        data: { object: { id: "cs_test_wh_3", metadata: { orderId: o3.id } } },
      })
    );
    expect(r3.status).toBe(200);
    expect((await getOrderById(o3.id))?.paymentStatus).toBe("payment_failed");

    // 4. checkout.session.expired
    const o4 = await createPendingOrder({
      productId: INITIAL_PRODUCT_ID,
      amountSubtotal: 699,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_wh_4",
      environment: "test",
    });
    const r4 = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_expired",
        type: "checkout.session.expired",
        livemode: false,
        data: {
          object: {
            id: "cs_test_wh_4",
            status: "expired",
            payment_status: "unpaid",
            livemode: false,
            metadata: { orderId: o4.id },
          },
        },
      })
    );
    expect(r4.status).toBe(200);
    expect((await getOrderById(o4.id))?.paymentStatus).toBe("expired");

    // 5. charge.refunded (full refund revokes access)
    const r5 = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_refund_1",
        type: "charge.refunded",
        livemode: false,
        data: {
          object: {
            id: "ch_wh_1",
            payment_intent: "pi_wh_1",
            refunded: true,
            amount: 699,
            amount_refunded: 699,
            currency: "usd",
            status: "succeeded",
          },
        },
      })
    );
    expect(r5.status).toBe(200);
    expect((await getOrderById(o1.id))?.paymentStatus).toBe("refunded");
    expect((await getOrderById(o1.id))?.fulfillmentStatus).toBe("revoked");

    // 6. charge.dispute.created -> disputed + revoked
    const r6 = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_dispute_open",
        type: "charge.dispute.created",
        livemode: false,
        data: {
          object: {
            id: "dp_wh_2",
            payment_intent: "pi_wh_2",
            charge: "ch_wh_2",
            amount: 699,
            currency: "usd",
            status: "needs_response",
          },
        },
      })
    );
    expect(r6.status).toBe(200);
    expect((await getOrderById(o2.id))?.paymentStatus).toBe("disputed");
    expect((await getOrderById(o2.id))?.fulfillmentStatus).toBe("revoked");

    // 7. charge.dispute.closed (won does NOT silently auto-regrant access; alerts owner)
    const r7 = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_dispute_closed",
        type: "charge.dispute.closed",
        livemode: false,
        data: {
          object: {
            id: "dp_wh_2",
            payment_intent: "pi_wh_2",
            charge: "ch_wh_2",
            amount: 699,
            currency: "usd",
            status: "won",
          },
        },
      })
    );
    expect(r7.status).toBe(200);
    expect((await getOrderById(o2.id))?.fulfillmentStatus).toBe("revoked");
  });

  it("uses secondary book title in email_outbox subject, reconciles via client_reference_id, and ignores unrelated Railway events without spurious alerts", async () => {
    const secondary = await createProduct({
      slug: "forest-friends",
      title: "Forest Friends Coloring Book",
      subtitle: "Digital PDF",
      description: "Woodland coloring scenes",
      priceCents: 799,
      status: "active",
      coverImage: "/api/media/forest-friends/cover.png",
    });
    await seedReadyAsset(secondary.id, "forest-friends");

    const order = await createPendingOrder({
      productId: secondary.id,
      amountSubtotal: 799,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_client_ref_only",
      environment: "test",
    });

    // Reconcile using client_reference_id ONLY (no metadata.orderId)
    const rPaid = await webhookPost(
      signWebhookRequest({
        id: "evt_wh_client_ref_only",
        type: "checkout.session.completed",
        livemode: false,
        data: {
          object: {
            id: "cs_test_client_ref_only",
            client_reference_id: order.id,
            status: "complete",
            payment_status: "paid",
            currency: "usd",
            amount_subtotal: 799,
            amount_total: 799,
            total_details: { amount_tax: 0 },
            payment_intent: "pi_client_ref_1",
            livemode: false,
            metadata: {},
            customer_details: { email: "forest-buyer@example.com" },
          },
        },
      })
    );
    expect(rPaid.status).toBe(200);
    expect((await getOrderById(order.id))?.paymentStatus).toBe("paid");

    const outboxRow = getDb()
      .prepare("SELECT subject FROM email_outbox WHERE order_id = ? AND email_type = 'purchase_confirmation'")
      .get(order.id) as { subject: string } | undefined;
    expect(outboxRow?.subject).toBe("Your Forest Friends Coloring Book Is Ready!");

    // Unrelated events from coexisting Railway app (no matching storefront order)
    const alertsBefore = (
      getDb().prepare("SELECT COUNT(*) as c FROM operational_alerts").get() as { c: number }
    ).c;
    const entsBefore = (
      getDb().prepare("SELECT COUNT(*) as c FROM download_entitlements").get() as { c: number }
    ).c;

    const rUnrelatedCheckout = await webhookPost(
      signWebhookRequest({
        id: "evt_railway_checkout_1",
        type: "checkout.session.completed",
        livemode: false,
        data: {
          object: {
            id: "cs_test_railway_unrelated",
            status: "complete",
            payment_status: "paid",
            currency: "usd",
            amount_subtotal: 1999,
            amount_total: 1999,
            payment_intent: "pi_railway_1",
            livemode: false,
            metadata: { app: "tmcb-studio-v2" },
          },
        },
      })
    );
    expect(rUnrelatedCheckout.status).toBe(200);

    const rUnrelatedPartialRefund = await webhookPost(
      signWebhookRequest({
        id: "evt_railway_partial_refund_1",
        type: "charge.refunded",
        livemode: false,
        data: {
          object: {
            id: "ch_railway_1",
            payment_intent: "pi_railway_1",
            refunded: false,
            amount: 1999,
            amount_refunded: 500,
            currency: "usd",
            status: "succeeded",
          },
        },
      })
    );
    expect(rUnrelatedPartialRefund.status).toBe(200);

    const rUnrelatedDispute = await webhookPost(
      signWebhookRequest({
        id: "evt_railway_dispute_1",
        type: "charge.dispute.created",
        livemode: false,
        data: {
          object: {
            id: "dp_railway_1",
            payment_intent: "pi_railway_1",
            charge: "ch_railway_1",
            amount: 1999,
            currency: "usd",
            status: "needs_response",
          },
        },
      })
    );
    expect(rUnrelatedDispute.status).toBe(200);

    const rUnrelatedDisputeClosed = await webhookPost(
      signWebhookRequest({
        id: "evt_railway_dispute_closed_1",
        type: "charge.dispute.closed",
        livemode: false,
        data: {
          object: {
            id: "dp_railway_1",
            payment_intent: "pi_railway_1",
            charge: "ch_railway_1",
            amount: 1999,
            currency: "usd",
            status: "won",
          },
        },
      })
    );
    expect(rUnrelatedDisputeClosed.status).toBe(200);

    const alertsAfter = (
      getDb().prepare("SELECT COUNT(*) as c FROM operational_alerts").get() as { c: number }
    ).c;
    const entsAfter = (
      getDb().prepare("SELECT COUNT(*) as c FROM download_entitlements").get() as { c: number }
    ).c;
    expect(alertsAfter).toBe(alertsBefore);
    expect(entsAfter).toBe(entsBefore);
  });
});
