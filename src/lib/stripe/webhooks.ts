import type Stripe from "stripe";
import {
  getOrderById,
  getOrderByPaymentIntentId,
  getOrderBySessionId,
  getStoreSettings,
  getWebhookEvent,
  recordWebhookEvent,
  revokeEntitlementsForOrder,
  updateOrderStatus,
} from "@/lib/db/repository";
import { reconcileCheckoutSessionObject } from "@/lib/stripe/reconcile";

export interface WebhookProcessResult {
  status: "processed" | "duplicate" | "ignored" | "failed";
  eventType: string;
  eventId: string;
  message: string;
}

function getPaymentIntentId(value: string | Stripe.PaymentIntent | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export async function processStripeWebhookEvent(
  event: Stripe.Event
): Promise<WebhookProcessResult> {
  // Idempotency check
  const already = getWebhookEvent(event.id);
  if (already) {
    return {
      status: "duplicate",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event already processed.",
    };
  }

  const settings = getStoreSettings();

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const result = await reconcileCheckoutSessionObject(session, "webhook");

        if (result.outcome === "mismatch" || result.outcome === "missing_asset") {
          recordWebhookEvent({
            eventId: event.id,
            eventType: event.type,
            processingStatus: "failed",
            failureReason: result.message,
          });
          return {
            status: "failed",
            eventType: event.type,
            eventId: event.id,
            message: result.message,
          };
        }

        if (result.outcome === "not_found" || result.outcome === "still_pending") {
          recordWebhookEvent({
            eventId: event.id,
            eventType: event.type,
            processingStatus: "ignored",
            failureReason: result.message,
          });
          return {
            status: "ignored",
            eventType: event.type,
            eventId: event.id,
            message: result.message,
          };
        }

        recordWebhookEvent({
          eventId: event.id,
          eventType: event.type,
          processingStatus: "processed",
        });
        return {
          status: "processed",
          eventType: event.type,
          eventId: event.id,
          message: result.message,
        };
      }

      case "checkout.session.async_payment_failed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const order =
          getOrderBySessionId(session.id) ||
          (session.metadata?.orderId ? getOrderById(session.metadata.orderId) : null);

        // Only move pending -> payment_failed; never overwrite paid/refunded/disputed
        if (order && order.paymentStatus === "pending") {
          updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
        }
        recordWebhookEvent({
          eventId: event.id,
          eventType: event.type,
          processingStatus: "processed",
        });
        return {
          status: "processed",
          eventType: event.type,
          eventId: event.id,
          message: "Async payment failure recorded.",
        };
      }

      case "payment_intent.payment_failed": {
        const intent = event.data.object as Stripe.PaymentIntent;
        const order = getOrderByPaymentIntentId(intent.id);
        if (order && order.paymentStatus === "pending") {
          updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
        }
        recordWebhookEvent({
          eventId: event.id,
          eventType: event.type,
          processingStatus: "processed",
        });
        return {
          status: "processed",
          eventType: event.type,
          eventId: event.id,
          message: "Payment failure recorded.",
        };
      }

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        const piId = getPaymentIntentId(charge.payment_intent);
        const order = piId ? getOrderByPaymentIntentId(piId) : null;
        if (order && charge.refunded) {
          updateOrderStatus(order.id, {
            paymentStatus: "refunded",
            fulfillmentStatus: settings.refundRevokesAccess ? "revoked" : order.fulfillmentStatus,
            refundedAt: new Date().toISOString(),
          });
          if (settings.refundRevokesAccess) {
            revokeEntitlementsForOrder(order.id);
          }
        }
        recordWebhookEvent({
          eventId: event.id,
          eventType: event.type,
          processingStatus: "processed",
        });
        return {
          status: "processed",
          eventType: event.type,
          eventId: event.id,
          message: "Refund recorded.",
        };
      }

      case "charge.dispute.created": {
        const dispute = event.data.object as Stripe.Dispute;
        const piId = getPaymentIntentId(dispute.payment_intent);
        const order = piId ? getOrderByPaymentIntentId(piId) : null;
        if (order) {
          updateOrderStatus(order.id, { paymentStatus: "disputed" });
        }
        recordWebhookEvent({
          eventId: event.id,
          eventType: event.type,
          processingStatus: "processed",
        });
        return {
          status: "processed",
          eventType: event.type,
          eventId: event.id,
          message: "Dispute recorded.",
        };
      }

      default: {
        recordWebhookEvent({
          eventId: event.id,
          eventType: event.type,
          processingStatus: "ignored",
        });
        return {
          status: "ignored",
          eventType: event.type,
          eventId: event.id,
          message: `Unhandled event type: ${event.type}`,
        };
      }
    }
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message.slice(0, 200) : "Unexpected webhook error";
    recordWebhookEvent({
      eventId: event.id,
      eventType: event.type,
      processingStatus: "failed",
      failureReason: reason,
    });
    return {
      status: "failed",
      eventType: event.type,
      eventId: event.id,
      message: reason,
    };
  }
}
