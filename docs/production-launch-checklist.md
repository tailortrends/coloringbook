# Production Launch Checklist

**Do NOT complete these steps until the owner explicitly authorizes live launch.**

## 1. Product & Legal Readiness
- [ ] Replace the TEST-ONLY placeholder PDF with the verified final digital edition via `/admin` → **Digital Assets**.
- [ ] Verify exact page count, dimensions, line quality, and print a physical test sheet from the final PDF.
- [ ] Confirm copyright & digital distribution rights for cover, interior art, character art, and lifestyle mockup.
- [ ] Review and approve final copy for `/privacy`, `/terms`, `/license`, and `/refunds` with counsel before live sales.
- [ ] Confirm sales tax treatment for digital goods with a qualified tax advisor (Stripe Tax decision).

## 2. Production Infrastructure
- [ ] Provision managed Postgres database (Neon / Supabase / Railway) and migrate repository layer from `node:sqlite`.
- [ ] Provision private object storage (Cloudflare R2 or AWS S3 with Block Public Access enabled).
- [ ] Configure automated daily database backups and test a restore.
- [ ] Enable distributed rate limiting (e.g., Upstash Redis) and error monitoring (e.g., Sentry).

## 3. Domain & Email Authentication
- [ ] Confirm canonical domain: `https://www.tailormadecoloringbook.com`.
- [ ] Optional: upload `public/images/space-explorers/*` to the public image bucket and set `NEXT_PUBLIC_IMAGE_BASE_URL` so homepage visits do not consume Netlify bandwidth. See `docs/public-product-images.md`.
- [ ] Configure permanent `301` redirect from `tailormadecoloringbook.app` → `tailormadecoloringbook.com` (after owner approval).
- [ ] Verify sending domain in Resend and add required **SPF**, **DKIM**, and **DMARC** DNS records on `tailormadecoloringbook.com`.
- [ ] Test live email delivery to Gmail, Outlook, and Apple Mail.

## 4. Stripe Live Mode Activation (Explicit Approval Required)
- [ ] Complete Stripe account verification for **Tailor Trends LLC**.
- [ ] Create live webhook endpoint: `https://www.tailormadecoloringbook.com/api/webhooks/stripe`.
- [ ] Set production environment variables:
  - `APP_ENV=production`
  - `PUBLIC_APP_URL=https://www.tailormadecoloringbook.com`
  - `ALLOW_LIVE_STRIPE=true`
  - `STRIPE_SECRET_KEY=sk_live_...`
  - `STRIPE_PUBLISHABLE_KEY=pk_live_...`
  - `STRIPE_WEBHOOK_SECRET=whsec_...`
  - Strong unique 32+ byte `DOWNLOAD_TOKEN_SECRET` and `ADMIN_SESSION_SECRET`
  - Fresh strong `ADMIN_PASSWORD_HASH`
  - `EMAIL_PROVIDER=resend` and `RESEND_API_KEY`
- [ ] Perform ONE real `$6.99` smoke-test purchase, verify webhook, download, PDF checksum, email, and admin order, then refund if desired.
