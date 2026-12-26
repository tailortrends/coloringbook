# Stripe Setup Guide (Test Mode Only)

## Safety Guard
`src/lib/env.ts` **refuses to start** if `STRIPE_SECRET_KEY` starts with `sk_live_` or `rk_live_` unless BOTH:
- `APP_ENV=production`
- `ALLOW_LIVE_STRIPE=true`

## Existing Sandbox Detected
- Stripe CLI profile: `tmcb-staging`
- Account ID: `acct_1T9VK5FN7iNj7m67` ("TailorMade Coloring Book sandbox")

## Local Test Configuration
1. Copy `.env.example` to `.env.local`.
2. In your Stripe **Test/Sandbox** dashboard (`Developers → API keys`), copy your test keys:
   ```bash
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_PUBLISHABLE_KEY=pk_test_...
   ```
3. (Optional) Create a one-time product/price in Stripe Test Mode for `$6.99 USD` (`699` cents) and paste `STRIPE_PRODUCT_ID` / `STRIPE_PRICE_ID`. If left blank, checkout securely uses inline `price_data` built from the **authoritative DB price (`699` cents)**.
4. Do **not** put live Product/Price IDs in pre-launch config while `ALLOW_LIVE_STRIPE=false`. Live IDs cannot be used with test keys. The live account currently has two Space Explorers products; the owner must choose one pair before switching to live. Paperback purchases stay on Amazon and never go through Stripe Checkout.
4. Do NOT enable Stripe Tax automatically; review digital-product tax obligations for your jurisdiction first (see `docs/owner-decisions.md`).

## Official Stripe Test Cards
- **Success:** `4242 4242 4242 4242` (any future expiry, any 3-digit CVC, any ZIP)
- **Decline:** `4000 0000 0000 0002`

Never use real credit cards during development or staging tests.
