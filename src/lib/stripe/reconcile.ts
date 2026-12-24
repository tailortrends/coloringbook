import type Stripe from "stripe";
import { getEnv } from "@/lib/env";
import { formatUsd } from "@/lib/money";
import {
  fulfillOrderAtomically,
  getActiveDigitalAssetForProduct,
  getOrderById,
  getOrderBySessionId,
  getProductById,
  getStoreSettings,
  hasSuccessfulEmailDelivery,
  recordEmailDelivery,
  updateOrderStatus,
} from "@/lib/db/repository";
import {
  renderOwnerOrderEmail,
  renderPurchaseEmail,
  sendTransactionalEmail,
} from "@/lib/email/mailer";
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
  // Match strictly on checkout session ID; metadata fallback only if mapped to the same session ID
  let order = getOrderBySessionId(session.id);
  if (!order && session.metadata?.orderId) {
    const candidate = getOrderById(session.metadata.orderId);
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

  // Enforce test/live environment isolation
  const sessionIsLive = Boolean(session.livemode);
  const orderIsLive = order.environment === "live";
  if (sessionIsLive !== orderIsLive) {
    return {
      outcome: "mismatch",
      order,
      message: "Stripe environment mismatch (test vs live).",
    };
  }

  // Never overwrite terminal post-payment states with delayed events
  if (order.paymentStatus === "refunded" || order.paymentStatus === "disputed") {
    return {
      outcome: "terminal_protected",
      order,
      message: `Order is already in terminal state (${order.paymentStatus}).`,
    };
  }

  // Handle expired sessions safely
  if (session.status === "expired") {
    if (order.paymentStatus === "pending") {
      const updated = updateOrderStatus(order.id, { paymentStatus: "expired" });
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

  // Only fulfill when Stripe authoritatively confirms payment_status === 'paid'
  if (session.payment_status !== "paid") {
    return {
      outcome: "still_pending",
      order,
      message: `Session payment_status is ${session.payment_status}; awaiting settlement.`,
    };
  }

  // Authoritative currency & amount verification
  const paidCurrency = (session.currency || "").toLowerCase();
  const paidAmountTotal = session.amount_total ?? 0;
  const paidTax = session.total_details?.amount_tax ?? 0;
  const paidSubtotal = session.amount_subtotal ?? paidAmountTotal - paidTax;

  if (
    paidCurrency !== order.currency.toLowerCase() ||
    paidSubtotal < order.amountSubtotal ||
    paidAmountTotal < order.amountSubtotal
  ) {
    return {
      outcome: "mismatch",
      order,
      message: "Payment amount or currency mismatch.",
    };
  }

  const asset = getActiveDigitalAssetForProduct(order.productId);
  const customerEmail =
    session.customer_details?.email || session.customer_email || order.customerEmail;
  const paymentIntentId = extractPaymentIntentId(session.payment_intent);

  // Atomic DB persistence BEFORE any optional email side-effects
  const fulfilled = fulfillOrderAtomically({
    orderId: order.id,
    customerEmail,
    stripePaymentIntentId: paymentIntentId,
    amountTax: paidTax,
    amountTotal: paidAmountTotal,
    digitalAssetId: asset?.id ?? null,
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

  // Send confirmation email ONLY once when we issued the initial entitlement (or none sent yet)
  // Wrapped so email failure NEVER blocks or rolls back the paid order state.
  if (fulfilled.rawToken) {
    const env = getEnv();
    const settings = getStoreSettings();
    const product = getProductById(fulfilled.order.productId);
    const productTitle = product?.title || "Space Explorers: The Great Cosmic Adventure";
    const downloadPageUrl = `${env.PUBLIC_APP_URL}/download/${fulfilled.rawToken}`;

    if (customerEmail && !hasSuccessfulEmailDelivery(fulfilled.order.id, "purchase_confirmation")) {
      try {
        const tpl = renderPurchaseEmail({
          productTitle,
          orderNumber: fulfilled.order.orderNumber,
          downloadPageUrl,
          supportEmail: settings.supportEmail,
          expiryDays: settings.downloadExpiryDays,
          maxDownloads: settings.maxDownloads,
        });
        await sendTransactionalEmail({
          orderId: fulfilled.order.id,
          emailType: "purchase_confirmation",
          to: customerEmail,
          ...tpl,
        });
      } catch (err: unknown) {
        recordEmailDelivery({
          orderId: fulfilled.order.id,
          emailType: "purchase_confirmation",
          recipient: customerEmail,
          deliveryStatus: "failed",
          failureReason: err instanceof Error ? err.message.slice(0, 180) : "Email dispatch threw",
        });
      }
    }

    if (
      env.OWNER_NOTIFICATION_EMAIL &&
      !hasSuccessfulEmailDelivery(fulfilled.order.id, "owner_notification")
    ) {
      try {
        const ownerTpl = renderOwnerOrderEmail({
          orderNumber: fulfilled.order.orderNumber,
          productTitle,
          amountFormatted: formatUsd(paidAmountTotal),
          environment: fulfilled.order.environment,
          supportEmail: settings.supportEmail,
        });
        await sendTransactionalEmail({
          orderId: fulfilled.order.id,
          emailType: "owner_notification",
          to: env.OWNER_NOTIFICATION_EMAIL,
          ...ownerTpl,
        });
      } catch (err: unknown) {
        console.warn(
          `[reconcile:${source}] Owner notification failed:`,
          err instanceof Error ? err.message : "unknown"
        );
      }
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
