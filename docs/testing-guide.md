# Testing Guide — End-to-End Local Storefront Verification

## 1. Install & Prepare Local Environment
```bash
cd /Users/shyamtailor/Desktop/Projects/coloringbook/01-cosmic-adventure-tailor-trends
cp .env.example .env.local
npm install
npm run seed:test-pdf
npm run admin:hash-password -- "YourLocalTestAdminPass!2026"
```
Paste the printed hash into `ADMIN_PASSWORD_HASH` inside `.env.local`, and add your Stripe sandbox `sk_test_...` and `pk_test_...` keys.

## 2. Run Automated Tests, Typecheck & Build
```bash
npm test
npm run typecheck
npm run build
```

## 3. Start App + Stripe Test Webhook Listener
Terminal 1:
```bash
npm run dev
```
Terminal 2:
```bash
stripe listen --forward-to localhost:3000/api/webhooks/stripe
```
Copy the printed `whsec_...` into `STRIPE_WEBHOOK_SECRET` in `.env.local` and restart `npm run dev`.

## 4. Test Scenarios
- **Scenario A (Successful Purchase):** Open `http://localhost:3000`, click **Get the Digital Coloring Book — $6.99**, pay with Stripe test card `4242 4242 4242 4242`, confirm webhook logs `200`, verify `/checkout/success` unlocks download, download and inspect the PDF, verify simulated email in `.local-outbox/`, verify order in `/admin`.
- **Scenario B (Canceled Checkout):** Start checkout, click Back/Cancel on Stripe, verify `/checkout/cancel` shows friendly message and no paid order exists in `/admin`.
- **Scenario C (Failed Payment):** Use Stripe test decline card `4000 0000 0000 0002`, confirm download stays locked.
- **Scenario D (Unauthorized Access):**
  ```bash
  curl -i http://localhost:3000/api/admin/orders
  curl -i http://localhost:3000/api/download/invalid-token-1234567890
  ```
  Expect `401` and `404` respectively.
- **Scenario E (Recovery):** Open `/recover`, submit test buyer email, confirm generic message and recovery email in `.local-outbox/`.
- **Scenario F (Verify PDF Integrity):**
  ```bash
  shasum -a 256 ~/Downloads/Space-Explorers-TEST-EDITION.pdf
  ```
  Compare against the SHA-256 shown in `/admin` → **Digital Assets**.
