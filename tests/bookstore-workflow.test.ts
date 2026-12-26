import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import type Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const cookieMap = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value ? { name, value } : undefined;
    },
  }),
}));

import { ADMIN_COOKIE_NAME, createAdminSession } from "@/lib/auth/session";
import { hashPassword } from "@/lib/crypto";
import {
  getOrderById,
  listOrders,
  updateStoreSettings,
} from "@/lib/db/repository";
import { closeDbForTests, getDb } from "@/lib/db/schema";
import { drainEmailOutbox } from "@/lib/email/outbox";
import { processStripeWebhookEvent } from "@/lib/stripe/webhooks";
import { POST as createProductPost } from "@/app/api/admin/products/route";
import { PATCH as updateProductPatch } from "@/app/api/admin/products/[id]/route";
import { POST as uploadImagePost } from "@/app/api/admin/products/[id]/images/route";
import { POST as uploadAssetPost } from "@/app/api/admin/products/[id]/assets/route";
import { POST as activateAssetPost } from "@/app/api/admin/assets/[id]/activate/route";
import { GET as mediaGet } from "@/app/api/media/[...key]/route";
import { POST as checkoutPost } from "@/app/api/checkout/session/route";
import { GET as downloadGet } from "@/app/api/download/[token]/route";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-workflow-test-"));
const dbFile = path.join(tmpRoot, "workflow.sqlite");
const storageDir = path.join(tmpRoot, "private-storage");

// Valid minimal 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

async function makeTinyPdf(label: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText(label);
  return Buffer.from(await doc.save());
}

function sameOriginHeaders(extra?: Record<string, string>) {
  return {
    Origin: "http://localhost:3000",
    ...extra,
  };
}

beforeEach(async () => {
  closeDbForTests();
  cookieMap.clear();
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
  process.env.STRIPE_SECRET_KEY = "";
  process.env.STRIPE_PRICE_ID = "price_flagship_699_should_not_override_other_books";
  process.env.ADMIN_EMAIL = "owner@example.com";
  process.env.ADMIN_PASSWORD_HASH = hashPassword("OwnerSynth!2026");
  process.env.DOWNLOAD_TOKEN_SECRET = "d".repeat(40);
  process.env.ADMIN_SESSION_SECRET = "a".repeat(40);
  process.env.OWNER_NOTIFICATION_EMAIL = "owner@example.com";
  getDb(dbFile);

  const sess = await createAdminSession("owner@example.com");
  cookieMap.set(ADMIN_COOKIE_NAME, sess.cookieValue);
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Complete 19-step synthetic digital bookstore workflow", () => {
  it("creates, uploads cover/preview/PDF, blocks draft checkout, publishes, fulfills, downloads, limits, refunds, and retires preserving orders", async () => {
    await updateStoreSettings({ maxDownloads: 2, downloadExpiryDays: 30, refundRevokesAccess: true });

    // 1–2. Create a brand-new synthetic digital coloring book (always starts as draft)
    const createRes = await createProductPost(
      new Request("http://localhost:3000/api/admin/products", {
        method: "POST",
        headers: sameOriginHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title: "Dino Explorers Adventure",
          slug: "dino-explorers",
          subtitle: "Printable Digital Coloring Book",
          category: "Dinosaurs",
          ageRange: "Ages 4–6",
          shortDescription: "Friendly dinosaurs to color at home.",
          description: "A complete synthetic digital coloring and activity book for testing.",
          priceCents: 999,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const { product: draft } = (await createRes.json()) as {
      product: { id: string; slug: string; status: string; priceCents: number; metadata: Record<string, string> };
    };
    expect(draft.status).toBe("draft");
    expect(draft.priceCents).toBe(999);
    expect(draft.metadata.category).toBe("Dinosaurs");
    expect(draft.metadata.ageRange).toBe("Ages 4–6");

    // 3. Cannot publish yet (missing cover + PDF)
    const prematurelyPublish = await updateProductPatch(
      new Request(`http://localhost:3000/api/admin/products/${draft.id}`, {
        method: "PATCH",
        headers: sameOriginHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: "active" }),
      }),
      { params: Promise.resolve({ id: draft.id }) }
    );
    expect(prematurelyPublish.status).toBe(422);
    const pubErr = (await prematurelyPublish.json()) as { missing: string[] };
    expect(pubErr.missing.join(" ")).toContain("cover");
    expect(pubErr.missing.join(" ")).toContain("PDF");

    // 4. Upload synthetic PNG cover & preview image
    const coverFd = new FormData();
    coverFd.append("file", new File([TINY_PNG], "cover.png", { type: "image/png" }));
    coverFd.append("role", "cover");
    const coverRes = await uploadImagePost(
      new Request(`http://localhost:3000/api/admin/products/${draft.id}/images`, {
        method: "POST",
        headers: sameOriginHeaders(),
        body: coverFd,
      }),
      { params: Promise.resolve({ id: draft.id }) }
    );
    expect(coverRes.status).toBe(201);
    const coverJson = (await coverRes.json()) as { url: string };
    expect(coverJson.url).toMatch(/^\/api\/media\/dino-explorers\/.+\.png$/);

    // Media route serves uploaded image and strictly blocks PDFs/traversal
    const mediaSegs = coverJson.url.replace("/api/media/", "").split("/");
    const mediaOk = await mediaGet(new Request(`http://localhost:3000${coverJson.url}`), {
      params: Promise.resolve({ key: mediaSegs }),
    });
    expect(mediaOk.status).toBe(200);
    expect(mediaOk.headers.get("content-type")).toBe("image/png");

    const mediaBlockPdf = await mediaGet(
      new Request("http://localhost:3000/api/media/dino-explorers/secret.pdf"),
      { params: Promise.resolve({ key: ["dino-explorers", "secret.pdf"] }) }
    );
    expect(mediaBlockPdf.status).toBe(404);

    // Reject spoofed non-image file
    const badImgFd = new FormData();
    badImgFd.append("file", new File([Buffer.from("NOT_AN_IMAGE_12345")], "fake.png", { type: "image/png" }));
    badImgFd.append("role", "preview");
    const badImgRes = await uploadImagePost(
      new Request(`http://localhost:3000/api/admin/products/${draft.id}/images`, {
        method: "POST",
        headers: sameOriginHeaders(),
        body: badImgFd,
      }),
      { params: Promise.resolve({ id: draft.id }) }
    );
    expect(badImgRes.status).toBe(400);

    // 5. Upload synthetic PDF candidate & activate it
    const pdfBytes = await makeTinyPdf("Dino Explorers Synthetic Book");
    const pdfFd = new FormData();
    pdfFd.append("file", new File([new Uint8Array(pdfBytes)], "dino-explorers.pdf", { type: "application/pdf" }));
    pdfFd.append("isTestEdition", "true");
    pdfFd.append("activateNow", "false");
    const uploadRes = await uploadAssetPost(
      new Request(`http://localhost:3000/api/admin/products/${draft.id}/assets`, {
        method: "POST",
        headers: sameOriginHeaders(),
        body: pdfFd,
      }),
      { params: Promise.resolve({ id: draft.id }) }
    );
    expect(uploadRes.status).toBe(201);
    const { asset } = (await uploadRes.json()) as {
      asset: { id: string; sizeBytes: number; checksum: string; pageCount: number };
    };
    expect(asset.pageCount).toBe(1);
    expect(asset.checksum).toBe(crypto.createHash("sha256").update(pdfBytes).digest("hex"));

    const actRes = await activateAssetPost(
      new Request(`http://localhost:3000/api/admin/assets/${asset.id}/activate`, {
        method: "POST",
        headers: sameOriginHeaders(),
      }),
      { params: Promise.resolve({ id: asset.id }) }
    );
    expect(actRes.status).toBe(200);

    // 6. Draft product CANNOT be purchased publicly
    const draftCheckout = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: sameOriginHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ productId: draft.id }),
      })
    );
    expect(draftCheckout.status).toBe(404);

    // 7. Publish the product (now passes all publishing requirements!)
    const publishRes = await updateProductPatch(
      new Request(`http://localhost:3000/api/admin/products/${draft.id}`, {
        method: "PATCH",
        headers: sameOriginHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: "active" }),
      }),
      { params: Promise.resolve({ id: draft.id }) }
    );
    expect(publishRes.status).toBe(200);

    // 8. Simulate pending order creation + signed webhook fulfillment at $9.99 (999c)
    const { createPendingOrder } = await import("@/lib/db/repository");
    const order = await createPendingOrder({
      productId: draft.id,
      amountSubtotal: 999,
      currency: "usd",
      stripeCheckoutSessionId: "cs_test_dino_999",
      environment: "test",
      customerEmail: "dino-buyer@example.com",
    });

    const paidEvt = {
      id: "evt_dino_paid_1",
      type: "checkout.session.completed",
      livemode: false,
      data: {
        object: {
          id: "cs_test_dino_999",
          status: "complete",
          payment_status: "paid",
          currency: "usd",
          amount_subtotal: 999,
          amount_total: 999,
          total_details: { amount_tax: 0 },
          payment_intent: "pi_dino_999",
          livemode: false,
          metadata: { orderId: order.id },
          customer_details: { email: "dino-buyer@example.com" },
        },
      },
    } as unknown as Stripe.Event;

    const f1 = await processStripeWebhookEvent(paidEvt);
    expect(f1.status).toBe("processed");
    // Duplicate webhook event does NOT duplicate fulfillment or email
    const f2 = await processStripeWebhookEvent(paidEvt);
    expect(f2.status).toBe("duplicate");

    // 9. Outbox was ALREADY drained immediately by reconciliation (verify 'sent' & zero duplicate on second drain)
    const outboxRows = getDb()
      .prepare("SELECT email_type, status, payload_json FROM email_outbox WHERE order_id = ?")
      .all(order.id) as Array<{ email_type: string; status: string; payload_json: string }>;
    const buyerMsg = outboxRows.find((r) => r.email_type === "purchase_confirmation");
    expect(buyerMsg).toBeDefined();
    expect(buyerMsg!.status).toBe("sent");
    const tokenMatch = buyerMsg!.payload_json.match(/\/download\/([a-zA-Z0-9_-]+)/);
    expect(tokenMatch).toBeTruthy();
    const rawToken = tokenMatch![1];

    const secondDrain = await drainEmailOutbox({ limit: 5 });
    expect(secondDrain.sent).toBe(0);

    // 10. Download synthetic PDF twice (maxDownloads = 2), 3rd returns 429
    const dl1 = await downloadGet(new Request(`http://localhost:3000/api/download/${rawToken}`), {
      params: Promise.resolve({ token: rawToken }),
    });
    expect(dl1.status).toBe(200);
    expect(dl1.headers.get("content-type")).toBe("application/pdf");
    const gotBytes = Buffer.from(await dl1.arrayBuffer());
    expect(crypto.createHash("sha256").update(gotBytes).digest("hex")).toBe(asset.checksum);

    const dl2 = await downloadGet(new Request(`http://localhost:3000/api/download/${rawToken}`), {
      params: Promise.resolve({ token: rawToken }),
    });
    expect(dl2.status).toBe(200);

    const dl3 = await downloadGet(new Request(`http://localhost:3000/api/download/${rawToken}`), {
      params: Promise.resolve({ token: rawToken }),
    });
    expect(dl3.status).toBe(429);

    // 11. Refund webhook revokes access (403)
    const refRes = await processStripeWebhookEvent({
      id: "evt_dino_refund_1",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          id: "ch_dino_1",
          payment_intent: "pi_dino_999",
          refunded: true,
          amount: 999,
          amount_refunded: 999,
          currency: "usd",
          status: "succeeded",
        },
      },
    } as unknown as Stripe.Event);
    expect(refRes.status).toBe("processed");

    const dlAfterRefund = await downloadGet(
      new Request(`http://localhost:3000/api/download/${rawToken}`),
      { params: Promise.resolve({ token: rawToken }) }
    );
    expect(dlAfterRefund.status).toBe(403);

    // 12. Unpublish / retire product -> blocks new purchases, preserves historical order!
    const retireRes = await updateProductPatch(
      new Request(`http://localhost:3000/api/admin/products/${draft.id}`, {
        method: "PATCH",
        headers: sameOriginHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: "inactive" }),
      }),
      { params: Promise.resolve({ id: draft.id }) }
    );
    expect(retireRes.status).toBe(200);

    const retiredCheckout = await checkoutPost(
      new Request("http://localhost:3000/api/checkout/session", {
        method: "POST",
        headers: sameOriginHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ productId: draft.id }),
      })
    );
    expect(retiredCheckout.status).toBe(404);

    const preserved = await getOrderById(order.id);
    expect(preserved?.paymentStatus).toBe("refunded");
    expect(preserved?.amountTotal).toBe(999);
    expect((await listOrders({ environment: "test" })).some((o) => o.id === order.id)).toBe(true);
  });
});
