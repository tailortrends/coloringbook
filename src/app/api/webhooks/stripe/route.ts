import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripeClient, getStripeWebhookSecret } from "@/lib/stripe/client";
import { processStripeWebhookEvent } from "@/lib/stripe/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing stripe-signature header." }, { status: 400 });
  }

  const stripe = getStripeClient();
  const webhookSecret = getStripeWebhookSecret();
  if (!stripe || !webhookSecret) {
    return NextResponse.json(
      { error: "Stripe webhook verification is not configured." },
      { status: 503 }
    );
  }

  // Raw body is mandatory for official Stripe signature verification
  const rawBody = await request.text();
  if (!rawBody) {
    return NextResponse.json({ error: "Empty webhook payload." }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: unknown) {
    console.warn(
      "[webhooks/stripe] Invalid webhook signature:",
      err instanceof Error ? err.message : "verification failed"
    );
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 400 });
  }

  let result;
  try {
    result = await processStripeWebhookEvent(event);
  } catch (err: unknown) {
    console.error(
      "[webhooks/stripe] Transient database or processing error:",
      err instanceof Error ? err.message : "unknown"
    );
    return NextResponse.json(
      { received: false, status: "unavailable", message: "Service temporarily unavailable; please retry." },
      { status: 503 }
    );
  }

  if (result.status === "in_progress" || result.status === "lease_lost") {
    return NextResponse.json(
      { received: false, status: result.status, message: result.message },
      { status: 409 }
    );
  }

  if (result.status === "failed") {
    return NextResponse.json(
      { received: false, status: result.status, message: result.message },
      { status: 500 }
    );
  }

  // N-8: permanent_failed returns HTTP 200 so Stripe stops retrying for 72h;
  // an operational_alerts row has already been recorded for owner review.
  return NextResponse.json({
    received: true,
    status: result.status,
    eventType: result.eventType,
  });
}
