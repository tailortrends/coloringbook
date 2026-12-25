# TailorMade Coloring Book — Production Release Runbook

This runbook covers the exact owner-approved steps required to move **Space Explorers: The Great Cosmic Adventure** (`$6.99 USD` digital PDF download) from **Protected Staging / Preview** to **Live Production**.

> **Safety Rule:** Do NOT merge `feature/digital-download-store` to `main`, enable live Stripe keys, or repoint DNS until every gate in this checklist is checked off and explicitly approved by Tailor Trends LLC.

---

## 1. Current Staging Stack (Already Verified)

| Component | Staging / Preview | Production |
|---|---|---|
| Branch / Deploy | `feature/digital-download-store` (PR #1) | `main` (untouched) |
| Hosting | Vercel `coloringbook-gv5f` Preview (Deployment Protection ON, `noindex`) | Not yet promoted |
| Database | Neon Free PostgreSQL (`tmcb-staging-db`, `iad1`) | Needs dedicated prod Postgres |
| Private Storage | Vercel Private Blob (`tmcb-store-staging-private`, `access: "private"`, `iad1`) | Needs dedicated prod private Blob or R2/S3 |
| Payments | Stripe Sandbox (`sk_test_...`, `ALLOW_LIVE_STRIPE=false`) | Not enabled |
| Email | Simulated (`EMAIL_PROVIDER=local`) | Needs Resend + verified DNS |
| Digital Asset | `v1` active `STAGING TEST EDITION` + `v2` inactive 85-page candidate PDF | Needs owner approval & activation |

---

## 2. Transactional Email DNS Setup (Resend)

Create a Resend account (free tier covers 3,000 emails/month) and add domain **`tailormadecoloringbook.com`**. Do NOT modify DNS until you verify the exact values issued in your Resend dashboard. Typical records required by Resend:

| Type | Host / Name | Value (from Resend dashboard) | Purpose |
|---|---|---|---|
| `TXT` | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3...` (issued by Resend) | DKIM signing |
| `MX` | `send` | `feedback-smtp.<region>.amazonses.com` (Priority `10`) | Bounce handling |
| `TXT` | `send` | `v=spf1 include:amazonses.com ~all` | SPF authorization |
| `TXT` | `_dmarc` | `v=DMARC1; p=none; rua=mailto:tailormadecoloringbook@gmail.com` | DMARC reporting (tighten to `quarantine` once verified) |

Once DNS verifies green in Resend:
1. Create a **sending-only** Resend API key.
2. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY=<key>`, and `EMAIL_FROM=TailorMade Coloring Book <orders@tailormadecoloringbook.com>`.
3. Trigger a test purchase confirmation + recovery email to your own mailbox and confirm inbox delivery (SPF/DKIM/DMARC = `PASS`).

---

## 3. Production Infrastructure Provisioning

1. **Dedicated Production PostgreSQL:** Create a separate Neon production database (do NOT share the staging database containing sandbox orders). Run `DATABASE_URL=<prod-url> npm run db:migrate`.
2. **Dedicated Production Private Object Storage:** Create a separate Vercel Private Blob store (`access: "private"`) or Cloudflare R2 private bucket (`tmcb-store-prod-private`). Confirm unsigned direct object URLs return `403`.
3. **Production Environment Variables (Vercel `production` target only):**
   - `APP_ENV=production`
   - `PUBLIC_APP_URL=https://www.tailormadecoloringbook.com`
   - `DATABASE_URL=<prod-neon-pooled-url>`
   - `PRIVATE_STORAGE_PROVIDER=vercel_blob` (or `s3`) + corresponding credentials
   - `ADMIN_EMAIL=tailormadecoloringbook@gmail.com`
   - `ADMIN_PASSWORD_HASH=<fresh scrypt hash from npm run admin:hash-password>`
   - `ADMIN_SESSION_SECRET=<fresh 32-byte random hex>`
   - `DOWNLOAD_TOKEN_SECRET=<fresh 32-byte random hex, independent>`
   - `EMAIL_PROVIDER=resend` + `RESEND_API_KEY` + `EMAIL_FROM`
   - `SUPPORT_EMAIL=tailormadecoloringbook@gmail.com`
   - `OWNER_NOTIFICATION_EMAIL=tailormadecoloringbook@gmail.com`
   - `ALLOW_LIVE_STRIPE=false` (flip to `true` ONLY in Step 5!)
   - `MAX_PDF_UPLOAD_MB=60`
   - Note: Production `getEnv()` **fails closed** if `DATABASE_URL`, persistent storage, or strong 32+ char secrets are missing.

---

## 4. Digital Book Final Approval

1. Log in to `/admin` > **Digital Assets**.
2. Securely preview and download candidate `v2` (`space-explorers-digital-edition-CANDIDATE.pdf`, 85 pages: standalone cover + 84 interior pages including 41 blank reverse KDP pages so Answer Key refs 15, 31, 59, 69 stay exact).
3. **Optional v2 enhancement:** Confirm whether you want to keep the 41 blank reverse pages (easier single-sided printing) or produce a compact digital-only edition (44 pages) with updated Answer Key page references.
4. Confirm Tailor Trends LLC holds full commercial distribution rights for all artwork, fonts, and layout elements.
5. In Production `/admin` > **Digital Assets**, upload the approved final PDF, mark `isTestEdition = false`, preview it, and click **Activate**.

---

## 5. Stripe Live Mode Activation (Owner Only)

1. Confirm Stripe business verification, payout bank account, and digital-goods tax decision (Stripe Tax vs manual handling) are finalized.
2. Review and approve `/privacy`, `/terms`, `/license`, and `/refunds`. Attorney review is still recommended before live sales.
3. Create the live Stripe Product & Price (`$6.99 USD`, `699` cents, one-time payment).
4. Create a live Stripe Webhook endpoint pointing to `https://www.tailormadecoloringbook.com/api/webhooks/stripe` listening to:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `payment_intent.payment_failed`
   - `charge.refunded`
   - `charge.dispute.created`
   - `charge.dispute.closed`
5. Set live `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRODUCT_ID`, `STRIPE_PRICE_ID`, and `ALLOW_LIVE_STRIPE=true` in Vercel `production`.
6. Execute one real `$6.99` smoke purchase by the owner, verify order fulfillment, email receipt, PDF download byte-for-byte SHA-256, and webhook `200 OK` in Stripe Dashboard.

---

## 6. Rollback Plan

- **Code rollback:** Instant rollback to previous deployment in Vercel Dashboard (`Deployments` → `Promote` previous `READY` production deployment).
- **Emergency checkout kill-switch:** Toggle `Checkout Enabled = OFF` or `Store Status = Maintenance` inside `/admin` > **Settings** (takes effect immediately without redeploying).
- **Asset rollback:** Re-activate a previous `digital_assets` version in `/admin` > **Digital Assets**.
- **Database safety:** All migrations are additive and idempotent (`CREATE TABLE IF NOT EXISTS`). Never run `DROP TABLE` against production.
