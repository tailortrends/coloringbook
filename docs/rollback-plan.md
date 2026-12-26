# Rollback Plan

## 1. Git / Code Rollback
All digital storefront work lives on the isolated branch `feature/digital-download-store`. The original static site remains untouched on `main` (`a922789`).
```bash
git checkout main
```

## 2. Vercel Deployment Rollback
- In Vercel Dashboard → `coloringbook-gv5f` → **Deployments**, click **Instant Rollback** on the previous `Ready` deployment (`coloringbook-gv5f-rerppo60d-tailors-trends-projects.vercel.app`).
- No production deployment was performed during this implementation.

## 3. Emergency Checkout Pause (Without Redeploying)
- Sign into `/admin` → **Settings**.
- Uncheck **Checkout enabled** or switch **Store Status** to **Maintenance Mode** and click **Save Settings**.
- All new `POST /api/checkout/session` requests immediately return HTTP `503`.

## 4. Stripe Live-Key Rollback
- Remove or set `ALLOW_LIVE_STRIPE=false` in hosting environment variables and redeploy.
- In Stripe Dashboard → **Webhooks**, disable the webhook endpoint if investigating an incident.
- Never delete order records; use status transitions (`refunded`, `disputed`, `revoked`).

## 5. Digital Asset Rollback
- Because uploaded PDFs are versioned (`v1`, `v2`, ...) and previous versions are preserved, switch `products.digital_asset_id` back to the prior verified asset ID in `/admin` (or SQL) if a bad PDF is uploaded.
