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
  const already = await getWebhookEvent(event.id);
  if (already) {
    return {
      status: "duplicate",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event already processed.",
    };
  }

  const settings = await getStoreSettings();

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const result = await reconcileCheckoutSessionObject(session, "webhook");

        if (result.outcome === "mismatch" || result.outcome === "missing_asset") {
          await recordWebhookEvent({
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
          await recordWebhookEvent({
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

        await recordWebhookEvent({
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
          (await getOrderBySessionId(session.id)) ||
          (session.metadata?.orderId ? await getOrderById(session.metadata.orderId) : null);

        if (order && order.paymentStatus === "pending") {
          await updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
        }
        await recordWebhookEvent({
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
        const order = await getOrderByPaymentIntentId(intent.id);
        if (order && order.paymentStatus === "pending") {
          await updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
        }
        await recordWebhookEvent({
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
        const order = piId ? await getOrderByPaymentIntentId(piId) : null;
        if (order && charge.refunded) {
          await updateOrderStatus(order.id, {
            paymentStatus: "refunded",
            fulfillmentStatus: settings.refundRevokesAccess ? "revoked" : order.fulfillmentStatus,
            refundedAt: new Date().toISOString(),
          });
          if (settings.refundRevokesAccess) {
            await revokeEntitlementsForOrder(order.id);
          }
        }
        await recordWebhookEvent({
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
        const order = piId ? await getOrderByPaymentIntentId(piId) : null;
        if (order) {
          await updateOrderStatus(order.id, { paymentStatus: "disputed" });
        }
        await recordWebhookEvent({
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
        await recordWebhookEvent({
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
    await recordWebhookEvent({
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
