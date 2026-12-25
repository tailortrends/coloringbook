import {
  claimNextEmailOutboxBatch,
  completeEmailOutboxItem,
} from "@/lib/db/repository";
import { sendTransactionalEmail } from "@/lib/email/mailer";
import type { EmailDeliveryRecord } from "@/lib/types";

export interface OutboxEmailPayload {
  html: string;
  text: string;
}

export type OutboxSender = (input: {
  orderId: string | null;
  emailType: EmailDeliveryRecord["emailType"];
  to: string;
  subject: string;
  html: string;
  text: string;
}) => Promise<EmailDeliveryRecord>;

export function computeBackoffMs(attemptCount: number): number {
  const baseMs = 30_000;
  const maxMs = 60 * 60_000;
  return Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptCount - 1)));
}

/**
 * Drains due email_outbox rows using fenced leases and bounded exponential backoff.
 * Safe to invoke concurrently across serverless instances or after crashes.
 */
export async function drainEmailOutbox(options?: {
  limit?: number;
  leaseMs?: number;
  sender?: OutboxSender;
}): Promise<{
  claimed: number;
  sent: number;
  retried: number;
  permanentFailed: number;
  leaseLost: number;
}> {
  const batch = await claimNextEmailOutboxBatch(options?.limit ?? 5, options?.leaseMs ?? 60_000);
  const sender = options?.sender ?? sendTransactionalEmail;

  let sent = 0;
  let retried = 0;
  let permanentFailed = 0;
  let leaseLost = 0;

  for (const item of batch) {
    let payload: OutboxEmailPayload;
    try {
      payload = JSON.parse(item.payloadJson) as OutboxEmailPayload;
      if (typeof payload.html !== "string" || typeof payload.text !== "string") {
        throw new Error("Invalid outbox email payload shape");
      }
    } catch (err) {
      const fin = await completeEmailOutboxItem({
        id: item.id,
        leaseToken: item.leaseToken,
        outcome: "permanent_failed",
        error: err instanceof Error ? err.message : "Corrupt payload JSON",
      });
      if (fin.updated) permanentFailed += 1;
      else leaseLost += 1;
      continue;
    }

    try {
      const delivery = await sender({
        orderId: item.orderId,
        emailType: item.emailType,
        to: item.recipient,
        subject: item.subject,
        html: payload.html,
        text: payload.text,
      });

      if (delivery.deliveryStatus === "accepted" || delivery.deliveryStatus === "simulated") {
        const fin = await completeEmailOutboxItem({
          id: item.id,
          leaseToken: item.leaseToken,
          outcome: "sent",
        });
        if (fin.updated) sent += 1;
        else leaseLost += 1;
      } else {
        const exhausted = item.attemptCount >= item.maxAttempts;
        const fin = await completeEmailOutboxItem({
          id: item.id,
          leaseToken: item.leaseToken,
          outcome: exhausted ? "permanent_failed" : "failed",
          error: delivery.failureReason || "Email provider failed",
          retryDelayMs: computeBackoffMs(item.attemptCount),
        });
        if (!fin.updated) leaseLost += 1;
        else if (exhausted) permanentFailed += 1;
        else retried += 1;
      }
    } catch (err) {
      const exhausted = item.attemptCount >= item.maxAttempts;
      const fin = await completeEmailOutboxItem({
        id: item.id,
        leaseToken: item.leaseToken,
        outcome: exhausted ? "permanent_failed" : "failed",
        error: err instanceof Error ? err.message : "Outbox send exception",
        retryDelayMs: computeBackoffMs(item.attemptCount),
      });
      if (!fin.updated) leaseLost += 1;
      else if (exhausted) permanentFailed += 1;
      else retried += 1;
    }
  }

  return { claimed: batch.length, sent, retried, permanentFailed, leaseLost };
}
