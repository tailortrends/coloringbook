import type Stripe from "stripe";
import { getEnv } from "@/lib/env";
import { formatMoney } from "@/lib/money";
import {
  fulfillOrderAtomically,
  getActiveDigitalAssetForProduct,
  getOrderById,
  getOrderBySessionId,
  getProductById,
  getStoreSettings,
  updateOrderStatus,
} from "@/lib/db/repository";
import {
  renderOwnerOrderEmail,
  renderPurchaseEmail,
} from "@/lib/email/mailer";
import { drainEmailOutbox } from "@/lib/email/outbox";
import { getStripeClient } from "@/lib/stripe/client";
import type { OrderRecord } from "@/lib/types";

export interface ReconcileResult {
  outcome:
    | "paid"
    | "already_paid"
    | "still_pending"
    | "expired"
    | "terminal_protected"
    | "mismatch"
    | "missing_asset"
    | "not_found";
  order: OrderRecord | null;
  message: string;
}

function extractPaymentIntentId(
  value: string | Stripe.PaymentIntent | null | undefined
): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export async function reconcileCheckoutSessionObject(
  session: Stripe.Checkout.Session,
  source: "webhook" | "status_reconcile"
): Promise<ReconcileResult> {
  let order = await getOrderBySessionId(session.id);
  const refOrderId = session.metadata?.orderId || session.client_reference_id;
  if (!order && refOrderId) {
    const candidate = await getOrderById(refOrderId);
    if (candidate && (!candidate.stripeCheckoutSessionId || candidate.stripeCheckoutSessionId === session.id)) {
      order = candidate;
    }
  }

  if (!order) {
    return {
      outcome: "not_found",
      order: null,
      message: "No matching internal order for Checkout Session.",
    };
  }

  const sessionIsLive = Boolean(session.livemode);
  const orderIsLive = order.environment === "live";
  if (sessionIsLive !== orderIsLive) {
    return {
      outcome: "mismatch",
      order,
      message: "Stripe environment mismatch (test vs live).",
    };
  }

  if (order.paymentStatus === "refunded" || order.paymentStatus === "disputed") {
    return {
      outcome: "terminal_protected",
      order,
      message: `Order is already in terminal state (${order.paymentStatus}).`,
    };
  }

  if (session.status === "expired") {
    if (order.paymentStatus === "pending") {
      const updated = await updateOrderStatus(order.id, { paymentStatus: "expired" });
      return {
        outcome: "expired",
        order: updated || order,
        message: "Checkout session expired before payment completed.",
      };
    }
    return {
      outcome: order.paymentStatus === "paid" ? "already_paid" : "expired",
      order,
      message: "Checkout session is expired.",
    };
  }

  if (session.payment_status !== "paid") {
    return {
      outcome: "still_pending",
      order,
      message: `Session payment_status is ${session.payment_status}; awaiting settlement.`,
    };
  }

  // Adaptive Pricing keeps the Checkout Session in the integration currency.
  // The customer's presentment currency lives on presentment_details and must
  // not be used for reconciliation.
  const paidCurrency = (session.currency || "").toLowerCase();
  const paidAmountTotal = session.amount_total ?? 0;
  const paidTax = session.total_details?.amount_tax ?? 0;
  const paidSubtotal = session.amount_subtotal ?? paidAmountTotal - paidTax;
  const expectedCurrency = order.currency.toLowerCase();
  const expectedSubtotal = order.amountSubtotal;

  // Accept only the currency and amount recorded on the order at Checkout Session
  // creation. Tax may increase amount_total, but the merchandise subtotal must match
  // exactly so underpaid or tampered sessions cannot unlock the download.
  if (
    paidCurrency !== expectedCurrency ||
    paidSubtotal !== expectedSubtotal ||
    paidAmountTotal < expectedSubtotal
  ) {
    return {
      outcome: "mismatch",
      order,
      message: "Payment amount or currency mismatch.",
    };
  }

  const asset = await getActiveDigitalAssetForProduct(order.productId);
  const env = getEnv();
  const settings = await getStoreSettings();
  const product = await getProductById(order.productId);
  const productTitle = product?.title || "Space Explorers: The Great Cosmic Adventure";
  const customerEmail =
    session.customer_details?.email || session.customer_email || order.customerEmail;
  const paymentIntentId = extractPaymentIntentId(session.payment_intent);

  const outboxEmails: NonNullable<Parameters<typeof fulfillOrderAtomically>[0]["outboxEmails"]> = [];
  if (customerEmail) {
    outboxEmails.push({
      idempotencyKey: `${order.id}:purchase_confirmation`,
      emailType: "purchase_confirmation",
      recipient: customerEmail,
      subject: `Your ${productTitle} Is Ready!`,
      payloadBuilder: (rawToken, orderNumber) => {
        const tpl = renderPurchaseEmail({
          productTitle,
          orderNumber,
          downloadPageUrl: `${env.PUBLIC_APP_URL}/download/${rawToken}`,
          supportEmail: settings.supportEmail,
          expiryDays: settings.downloadExpiryDays,
          maxDownloads: settings.maxDownloads,
        });
        return { html: tpl.html, text: tpl.text };
      },
    });
  }
  if (env.OWNER_NOTIFICATION_EMAIL) {
    outboxEmails.push({
      idempotencyKey: `${order.id}:owner_notification`,
      emailType: "owner_notification",
      recipient: env.OWNER_NOTIFICATION_EMAIL,
      subject: `${order.environment === "test" ? "[TEST] " : ""}New Order ${order.orderNumber} (${formatMoney(paidAmountTotal, paidCurrency)})`,
      payloadBuilder: (_rawToken, orderNumber) => {
        const tpl = renderOwnerOrderEmail({
          orderNumber,
          productTitle,
          amountFormatted: formatMoney(paidAmountTotal, paidCurrency),
          environment: order.environment,
          supportEmail: settings.supportEmail,
        });
        return { html: tpl.html, text: tpl.text };
      },
    });
  }

  const fulfilled = await fulfillOrderAtomically({
    orderId: order.id,
    customerEmail,
    stripePaymentIntentId: paymentIntentId,
    amountTax: paidTax,
    amountTotal: paidAmountTotal,
    digitalAssetId: asset?.id ?? null,
    outboxEmails,
  });

  if (fulfilled.outcome === "not_found" || !fulfilled.order) {
    return { outcome: "not_found", order: null, message: "Order not found during fulfillment." };
  }

  if (fulfilled.outcome === "terminal_protected") {
    return {
      outcome: "terminal_protected",
      order: fulfilled.order,
      message: `Order is already in terminal state (${fulfilled.order.paymentStatus}).`,
    };
  }

  if (fulfilled.outcome === "missing_asset") {
    return {
      outcome: "missing_asset",
      order: fulfilled.order,
      message: "Order paid, but no ready digital asset is attached to the product.",
    };
  }

  // Best-effort immediate drain of the durable outbox; crashes or provider outages
  // are safely retried with bounded exponential backoff on the next drain cycle.
  if (fulfilled.rawToken) {
    try {
      await drainEmailOutbox({ limit: 5 });
    } catch (err: unknown) {
      console.warn(
        `[reconcile:${source}] Outbox drain deferred:`,
        err instanceof Error ? err.message : "unknown"
      );
    }
  }

  return {
    outcome: fulfilled.outcome === "already_paid" ? "already_paid" : "paid",
    order: fulfilled.order,
    message:
      fulfilled.outcome === "already_paid"
        ? "Order already paid and fulfilled."
        : `Order confirmed paid and fulfilled via ${source}.`,
  };
}

export async function reconcilePendingOrderFromStripe(
  order: OrderRecord
): Promise<ReconcileResult> {
  if (!order.stripeCheckoutSessionId) {
    return {
      outcome: "still_pending",
      order,
      message: "Order has no associated Stripe Checkout Session ID.",
    };
  }

  const stripe = getStripeClient();
  if (!stripe) {
    return {
      outcome: "still_pending",
      order,
      message: "Stripe is not configured for live status reconciliation.",
    };
  }

  const session = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
  return reconcileCheckoutSessionObject(session, "status_reconcile");
}
