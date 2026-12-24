import type Stripe from "stripe";
import {
  claimWebhookEvent,
  finalizeWebhookEvent,
  getOrderById,
  getOrderByPaymentIntentId,
  getOrderBySessionId,
  getStoreSettings,
  revokeEntitlementsForOrder,
  updateOrderStatus,
} from "@/lib/db/repository";
import { reconcileCheckoutSessionObject } from "@/lib/stripe/reconcile";

export interface WebhookProcessResult {
  status: "processed" | "duplicate" | "in_progress" | "ignored" | "failed";
  eventType: string;
  eventId: string;
  message: string;
}

function getPaymentIntentId(value: string | Stripe.PaymentIntent | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export async function processStripeWebhookEvent(
  event: Stripe.Event,
  options?: { staleLeaseMs?: number }
): Promise<WebhookProcessResult> {
  // Atomic claim (F-02): allows retry after 'failed' or stale 'processing' lease,
  // while deduplicating 'processed'/'ignored' and flagging concurrent 'in_progress' claims.
  const claim = await claimWebhookEvent({
    eventId: event.id,
    eventType: event.type,
    staleLeaseMs: options?.staleLeaseMs,
  });

  if (claim === "duplicate") {
    return {
      status: "duplicate",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event already processed.",
    };
  }
  if (claim === "in_progress") {
    return {
      status: "in_progress",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event is currently being processed by another worker.",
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
          await finalizeWebhookEvent({
            eventId: event.id,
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
          await finalizeWebhookEvent({
            eventId: event.id,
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

        await finalizeWebhookEvent({
          eventId: event.id,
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
        await finalizeWebhookEvent({
          eventId: event.id,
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
        await finalizeWebhookEvent({
          eventId: event.id,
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
        await finalizeWebhookEvent({
          eventId: event.id,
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
          // Policy: mirror refundRevokesAccess setting during active disputes
          await updateOrderStatus(order.id, {
            paymentStatus: "disputed",
            fulfillmentStatus: settings.refundRevokesAccess ? "revoked" : order.fulfillmentStatus,
          });
          if (settings.refundRevokesAccess) {
            await revokeEntitlementsForOrder(order.id);
          }
        }
        await finalizeWebhookEvent({
          eventId: event.id,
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
        await finalizeWebhookEvent({
          eventId: event.id,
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
    await finalizeWebhookEvent({
      eventId: event.id,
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
