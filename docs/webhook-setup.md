# Stripe Webhook Setup & Verification Guide

## Endpoint
`POST /api/webhooks/stripe` (`src/app/api/webhooks/stripe/route.ts`)

## Local Forwarding with Stripe CLI
1. Start the app:
   ```bash
   npm run dev
   ```
2. In a second terminal, forward sandbox events from your configured `tmcb-staging` profile:
   ```bash
   stripe listen --forward-to localhost:3000/api/webhooks/stripe
   ```
3. Copy the printed `whsec_...` signing secret into `.env.local`:
   ```bash
   STRIPE_WEBHOOK_SECRET=whsec_...
   ```
4. Restart `npm run dev` so it loads `STRIPE_WEBHOOK_SECRET`.

## Handled Events
- `checkout.session.completed` — verifies `payment_status === 'paid'`, currency, and subtotal; transitions order to `paid` / `fulfilled`; issues hashed download entitlement; sends customer confirmation + owner notification emails.
- `checkout.session.async_payment_succeeded` — same fulfillment flow for delayed payment methods.
- `checkout.session.async_payment_failed` / `checkout.session.expired` — transitions pending order to `payment_failed` / `expired`.
- `payment_intent.payment_failed` — records failure on pending order.
- `charge.refunded` — marks order `refunded` and revokes active download links if `refundRevokesAccess` is enabled.
- `charge.dispute.created` — marks order `disputed`.
- `charge.dispute.closed` — records dispute closure and alerts the owner; a won dispute does not silently restore download access.

## Security Guarantees
- Reads raw request body (`await request.text()`) for `stripe.webhooks.constructEvent`.
- Rejects missing/invalid signatures with `400`.
- Records processed `event_id` in `webhook_events` to guarantee idempotency across retries.
