import type Stripe from "stripe";
import {
  claimWebhookEvent,
  createOperationalAlert,
  finalizeWebhookEvent,
  getOrderById,
  getOrderByPaymentIntentId,
  getOrderBySessionId,
  getStoreSettings,
  recordStripePaymentEvent,
  revokeEntitlementsForOrder,
  updateOrderStatus,
} from "@/lib/db/repository";
import { reconcileCheckoutSessionObject } from "@/lib/stripe/reconcile";

export interface WebhookProcessResult {
  status:
    | "processed"
    | "duplicate"
    | "in_progress"
    | "lease_lost"
    | "ignored"
    | "failed"
    | "permanent_failed";
  eventType: string;
  eventId: string;
  message: string;
}

function getPaymentIntentId(value: string | Stripe.PaymentIntent | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function getChargeId(value: string | Stripe.Charge | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export async function processStripeWebhookEvent(
  event: Stripe.Event,
  options?: { staleLeaseMs?: number }
): Promise<WebhookProcessResult> {
  // Fenced atomic claim (N-2, N-6): returns a unique leaseToken or explicit status.
  // Non-constraint DB errors propagate cleanly to the route (HTTP 503).
  const claim = await claimWebhookEvent({
    eventId: event.id,
    eventType: event.type,
    staleLeaseMs: options?.staleLeaseMs,
  });

  if (claim.outcome === "duplicate") {
    return {
      status: "duplicate",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event already processed.",
    };
  }
  if (claim.outcome === "permanent_failed") {
    return {
      status: "permanent_failed",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event previously failed permanently and requires manual review.",
    };
  }
  if (claim.outcome === "in_progress") {
    return {
      status: "in_progress",
      eventType: event.type,
      eventId: event.id,
      message: "Webhook event is currently being processed by another worker.",
    };
  }

  const { leaseToken } = claim;
  const finish = async (
    processingStatus: "processed" | "ignored" | "failed" | "permanent_failed",
    message: string,
    failureReason?: string | null
  ): Promise<WebhookProcessResult> => {
    const fin = await finalizeWebhookEvent({
      eventId: event.id,
      leaseToken,
      processingStatus,
      failureReason,
    });
    if (!fin.updated) {
      return {
        status: "lease_lost",
        eventType: event.type,
        eventId: event.id,
        message: "Webhook lease was lost to another worker before finalization.",
      };
    }
    return {
      status: processingStatus,
      eventType: event.type,
      eventId: event.id,
      message,
    };
  };

  const settings = await getStoreSettings();

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const result = await reconcileCheckoutSessionObject(session, "webhook");

        // N-8: Permanent mismatches (amount, currency, livemode) must NOT retry endlessly.
        if (result.outcome === "mismatch") {
          await createOperationalAlert({
            category: "webhook_permanent_mismatch",
            severity: "critical",
            sourceId: event.id,
            message: result.message,
            detail: { eventType: event.type, orderId: result.order?.id ?? null },
          }).catch(() => {});
          return finish("permanent_failed", result.message, result.message);
        }

        // Missing asset is operational/retryable until owner attaches/activates a ready asset.
        if (result.outcome === "missing_asset") {
          await createOperationalAlert({
            category: "fulfillment_missing_asset",
            severity: "high",
            sourceId: event.id,
            message: result.message,
            detail: { eventType: event.type, orderId: result.order?.id ?? null },
          }).catch(() => {});
          return finish("failed", result.message, result.message);
        }

        if (result.outcome === "not_found" || result.outcome === "still_pending") {
          return finish("ignored", result.message, result.message);
        }

        return finish("processed", result.message);
      }

      case "checkout.session.async_payment_failed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const order =
          (await getOrderBySessionId(session.id)) ||
          (session.metadata?.orderId ? await getOrderById(session.metadata.orderId) : null);

        if (order && order.paymentStatus === "pending") {
          await updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
        }
        return finish("processed", "Async payment failure recorded.");
      }

      case "payment_intent.payment_failed": {
        const intent = event.data.object as Stripe.PaymentIntent;
        const order = await getOrderByPaymentIntentId(intent.id);
        if (order && order.paymentStatus === "pending") {
          await updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
        }
        return finish("processed", "Payment failure recorded.");
      }

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        const piId = getPaymentIntentId(charge.payment_intent);
        const amount = typeof charge.amount === "number" ? charge.amount : 0;
        const refundedAmount = typeof charge.amount_refunded === "number" ? charge.amount_refunded : 0;
        const isFullRefund = Boolean(charge.refunded) || (amount > 0 && refundedAmount >= amount);
        const outcome = isFullRefund ? "full_refund" : "partial_refund";

        // N-4: Persist durable refund fact even if fulfillment has NOT arrived yet.
        if (piId) {
          await recordStripePaymentEvent({
            eventId: event.id,
            stripePaymentIntentId: piId,
            stripeChargeId: charge.id,
            eventType: event.type,
            outcome,
            amountCents: refundedAmount,
            currency: charge.currency || null,
            rawStatus: charge.status || null,
          });
        }

        const order = piId ? await getOrderByPaymentIntentId(piId) : null;
        if (isFullRefund && order) {
          await updateOrderStatus(order.id, {
            paymentStatus: "refunded",
            fulfillmentStatus: settings.refundRevokesAccess ? "revoked" : order.fulfillmentStatus,
            refundedAt: new Date().toISOString(),
          });
          if (settings.refundRevokesAccess) {
            await revokeEntitlementsForOrder(order.id);
          }
        } else if (!isFullRefund && order) {
          // Policy: partial refunds are recorded + alerted for owner review; do not auto-revoke
          // until owner decides partial-refund policy. Ignore unrelated account charges.
          await createOperationalAlert({
            category: "partial_refund",
            severity: "warning",
            sourceId: event.id,
            message: `Partial refund (${refundedAmount} of ${amount} ${String(charge.currency || "").toUpperCase()}) recorded for manual review.`,
            detail: { paymentIntentId: piId, orderId: order.id },
          }).catch(() => {});
        }
        return finish(
          "processed",
          isFullRefund ? "Full refund recorded." : "Partial refund recorded for owner review."
        );
      }

      case "charge.dispute.created": {
        const dispute = event.data.object as Stripe.Dispute;
        const piId = getPaymentIntentId(dispute.payment_intent);

        if (piId) {
          await recordStripePaymentEvent({
            eventId: event.id,
            stripePaymentIntentId: piId,
            stripeChargeId: getChargeId(dispute.charge),
            eventType: event.type,
            outcome: "dispute_opened",
            amountCents: typeof dispute.amount === "number" ? dispute.amount : null,
            currency: dispute.currency || null,
            rawStatus: dispute.status || null,
          });
        }

        const order = piId ? await getOrderByPaymentIntentId(piId) : null;
        if (order) {
          await updateOrderStatus(order.id, {
            paymentStatus: "disputed",
            fulfillmentStatus: settings.refundRevokesAccess ? "revoked" : order.fulfillmentStatus,
          });
          if (settings.refundRevokesAccess) {
            await revokeEntitlementsForOrder(order.id);
          }
          await createOperationalAlert({
            category: "dispute_opened",
            severity: "high",
            sourceId: event.id,
            message: "Stripe dispute opened. Download access revoked per policy.",
            detail: { paymentIntentId: piId, orderId: order.id, status: dispute.status },
          }).catch(() => {});
        }
        return finish("processed", "Dispute recorded.");
      }

      case "charge.dispute.closed": {
        const dispute = event.data.object as Stripe.Dispute;
        const piId = getPaymentIntentId(dispute.payment_intent);
        const status = String(dispute.status || "").toLowerCase();
        const outcome =
          status === "won"
            ? "dispute_won"
            : status === "lost"
              ? "dispute_lost"
              : "dispute_closed";

        if (piId) {
          await recordStripePaymentEvent({
            eventId: event.id,
            stripePaymentIntentId: piId,
            stripeChargeId: getChargeId(dispute.charge),
            eventType: event.type,
            outcome,
            amountCents: typeof dispute.amount === "number" ? dispute.amount : null,
            currency: dispute.currency || null,
            rawStatus: status || null,
          });
        }

        const order = piId ? await getOrderByPaymentIntentId(piId) : null;
        if (order) {
          // Policy: lost disputes stay revoked; won/closed disputes do NOT silently auto-regrant
          // access — raise an owner alert for explicit review & reissue if appropriate.
          if (status === "lost" && settings.refundRevokesAccess) {
            await updateOrderStatus(order.id, {
              paymentStatus: "disputed",
              fulfillmentStatus: "revoked",
            });
            await revokeEntitlementsForOrder(order.id);
          }
          await createOperationalAlert({
            category: "dispute_closed",
            severity: status === "won" ? "info" : "high",
            sourceId: event.id,
            message: `Stripe dispute closed (${status || "unknown"}). Manual review required before changing customer access.`,
            detail: { paymentIntentId: piId, orderId: order.id, status },
          }).catch(() => {});
        }
        return finish("processed", `Dispute closed (${status || "unknown"}) recorded.`);
      }

      default: {
        return finish("ignored", `Unhandled event type: ${event.type}`);
      }
    }
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message.slice(0, 200) : "Unexpected webhook error";
    return finish("failed", reason, reason);
  }
}
