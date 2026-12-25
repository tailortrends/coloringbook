# Firebase App Hosting Activation Checklist (`tmcb-a3907`)

Deployment package for **TailorMade Coloring Book** (Tailor Trends LLC):
- **Hosting:** Firebase App Hosting (`tmcb-a3907`, Node.js 22+, Next.js 15)
- **Firebase account:** `tailormadecoloringbook@gmail.com`
- **Database:** Separate production Neon PostgreSQL (`free_v3`, pooled connection)
- **Private Storage:** Cloudflare R2 bucket `tmcb-digital-store-production` (WNAM)
- **Email:** Resend (`tailormadecoloringbook.com`; sender `orders@tailormadecoloringbook.com`, Reply-To `tailormadecoloringbook@gmail.com`)
- **Payments:** Stripe test mode until live sign-off. Live catalog currently has two Space Explorers products; this repo previously referenced `prod_Vry5Mtvh3e3w4O` / `price_1UqE95FSDs6svZdEqIMs3AGl`. A later duplicate is `prod_VrzBbDP0FbPnOR` / `price_1UqdEKFSDs6svZdEQD9FBeHE`. Owner must choose one pair before live. Pre-launch `apphosting.yaml` leaves these IDs unset so test checkout uses inline `price_data`.
- **Canonical URL:** `https://www.tailormadecoloringbook.com`
- **Fallback:** Keep Vercel project `coloringbook-gv5f` intact and on Option A hold (do not delete or upgrade).
- **Cost posture:** keep `minInstances: 0`, `ANALYTICS_ENABLED=false`, and Blaze disabled until the owner explicitly approves a test deploy.

> **CRITICAL R2 SECURITY ACTION BEFORE ANY UPLOAD:**
> In Cloudflare Dashboard → R2 → `tmcb-digital-store-production` → Settings → **Public Development URL (`r2.dev`)**, disable the public `r2.dev` URL. Commercial PDFs must remain strictly private and served only via short-lived SigV4 presigned GET URLs.

> **Firebase web config:** Public `NEXT_PUBLIC_FIREBASE_*` values for `tmcb-a3907` are listed in `apphosting.yaml`. The storefront does not load the Firebase JS SDK while analytics remains disabled. Do not enable Blaze or create App Hosting backends until the owner approves.

---

## 1. Environment Separation Matrix (no secret values)

| Variable | Local Development | Preview / Testing (Vercel) | Firebase Production (`tmcb-a3907`) |
|---|---|---|---|
| `APP_ENV` | `development` | `staging` | `production` (`apphosting.yaml`) |
| `PUBLIC_APP_URL` | `http://localhost:3000` | Vercel Preview URL | `https://www.tailormadecoloringbook.com` |
| `ALLOW_LIVE_STRIPE` | `false` | `false` | `"false"` initially → `"true"` only after sign-off |
| `MAX_PDF_UPLOAD_MB` | `60` | `60` | `60` (hard-capped server-side) |
| `DATABASE_URL` | empty (SQLite) | Neon staging URL | Separate Neon **prod** pooled URL (Secret) |
| `PRIVATE_STORAGE_PROVIDER` | `local` | `vercel_blob` | `s3` (`apphosting.yaml`) |
| `S3_BUCKET` | empty | unused | `tmcb-digital-store-production` |
| `S3_REGION` | `auto` | unused | `auto` |
| `S3_ENDPOINT` | empty | unused | `https://698174edfb518ad6d29ef84978141b1b.r2.cloudflarestorage.com` |
| `S3_FORCE_PATH_STYLE` | `true` | unused | `"true"` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | empty | unused | Scoped R2 bucket token (Secret Manager) |
| `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` | `sk_test_...` / `pk_test_...` | test keys only | Test keys for pre-launch; live keys only after sign-off (Secret Manager) |
| `STRIPE_WEBHOOK_SECRET` | CLI `whsec_...` | test endpoint `whsec_...` | Matching test or live endpoint secret (Secret Manager) |
| `STRIPE_PRODUCT_ID` / `STRIPE_PRICE_ID` | optional test IDs | optional test IDs | Leave empty until live; then set the owner-confirmed live pair |
| `EMAIL_PROVIDER` | `local` | `local` | `resend` |
| `RESEND_API_KEY` | local test key | unset | Live Resend key (Secret Manager) |
| `EMAIL_FROM` | `orders@tailormadecoloringbook.com` | default | `TailorMade Coloring Book <orders@tailormadecoloringbook.com>` |
| `SUPPORT_EMAIL` / `OWNER_NOTIFICATION_EMAIL` / `ADMIN_EMAIL` | `tailormadecoloringbook@gmail.com` | Gmail | `tailormadecoloringbook@gmail.com` |
| `ADMIN_PASSWORD_HASH` / `ADMIN_SESSION_SECRET` / `DOWNLOAD_TOKEN_SECRET` | local dev values | staging secrets | Fresh prod-only values (Secret Manager) |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | `tmcb-a3907` | `tmcb-a3907` | `tmcb-a3907` |

Build vs runtime: `APP_ENV=production` is available at **BUILD** so the production bundle can be compiled. Runtime-only secrets (`DATABASE_URL`, R2 keys, Stripe secrets, Resend, admin hashes) are injected only at **RUNTIME**. `next build` must succeed without those secrets. The running server still fail-closes if they are missing.

---

## 2. R2 CORS Policy (Required for Direct Browser Uploads)

Set on Cloudflare R2 → `tmcb-digital-store-production` → Settings → **CORS Policy** so admin direct presigned PUT uploads bypass Cloud Run's 32 MiB HTTP/1 request limit. Include both the canonical `www` origin and the apex origin:

```json
[
  {
    "AllowedOrigins": [
      "https://www.tailormadecoloringbook.com",
      "https://tailormadecoloringbook.com"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag", "Content-Length"],
    "MaxAgeSeconds": 600
  }
]
```

If a temporary App Hosting URL (`*.hosted.app`) is used for pre-launch testing, add that exact origin before testing browser uploads. Do not use a public `r2.dev` origin.

---

## 3. Guided 12-Step Activation Checklist

| # | Step & Official URL | Who | Costs $? | Reversible? | Approval? |
|---|---|---|---|---|---|
| 1 | Confirm isolated Firebase project **`tmcb-a3907`** ([console.firebase.google.com/project/tmcb-a3907](https://console.firebase.google.com/project/tmcb-a3907)) under `tailormadecoloringbook@gmail.com` | Owner | No | Yes | Done |
| 2 | Review & enable **Blaze** billing only when ready to deploy ([console.firebase.google.com/project/tmcb-a3907/overview](https://console.firebase.google.com/project/tmcb-a3907/overview)) | Owner | Usage-based | Yes (unlink) | **Yes** |
| 3 | Create Google Cloud **Budget Alert** (e.g. $5, $10, $20/mo) — alerts **notify only**, they do **not** hard-stop bills ([console.cloud.google.com/billing/budgets](https://console.cloud.google.com/billing/budgets)) | Owner | No | Yes | No |
| 4 | Create a **separate production Neon project** (`free_v3`, pooled URL) — never reuse staging ([console.neon.tech](https://console.neon.tech)) | Owner | $0 (Free tier) | Yes | **Yes** |
| 5 | In Cloudflare R2 **`tmcb-digital-store-production`**: **disable `r2.dev` public URL**, confirm bucket is private, and apply the CORS JSON above ([dash.cloudflare.com](https://dash.cloudflare.com)) | Owner | $0 (Free tier) | Yes | **Yes** |
| 6 | Create minimally scoped **R2 API Token** (`Object Read & Write`, restricted strictly to `tmcb-digital-store-production` only) | Owner | No | Yes (revoke) | No |
| 7 | Set the **10 Secret Manager secrets** in `tmcb-a3907` via `npx -y firebase-tools@latest apphosting:secrets:set <NAME> --project tmcb-a3907` (never paste into chat/Git); uncomment `secret:` blocks in `apphosting.yaml` | Owner | ~$0.24/mo for 4 versions >6 free (+ $0.03/10k ops) | Yes | **Yes** |
| 8 | Run production DB migrations: `DATABASE_URL="<prod-pooled-url>" npm run db:migrate` (runtime DDL disabled in prod) | Owner / Agent w/ approval | No | Forward-only | **Yes** |
| 9 | Create Firebase App Hosting backend connected to `tailortrends/coloringbook` (root directory `.` / repository root, branch `feature/digital-download-store` until merge, manual rollout initially) | Owner / Agent w/ approval | Usage-based | Yes | **Yes** |
| 10 | Deploy with `ALLOW_LIVE_STRIPE="false"` (checkout disabled or test-mode only) to the temporary `*.hosted.app` URL | Agent w/ approval | Usage-based | Yes | **Yes** |
| 11 | Verify `/admin` login, Products, Neon DB health, R2 direct presigned upload/download (synthetic PDF), Resend test email to owner Gmail, and unsigned webhook `400` | Owner + Agent | No | Yes | No |
| 12 | Only after step 11 passes: connect **`www.tailormadecoloringbook.com`** in App Hosting Custom Domains (keep existing Resend DNS records untouched), redirect apex `.com` and `.app` → `www.tailormadecoloringbook.com`, register live webhook `https://www.tailormadecoloringbook.com/api/webhooks/stripe` (leave Railway & Grok untouched), upload/activate the approved commercial PDF, then approve flipping `ALLOW_LIVE_STRIPE="true"` and setting the owner-confirmed live `STRIPE_PRODUCT_ID` / `STRIPE_PRICE_ID` | Owner + Agent w/ approval | Stripe fees on sales | Yes (Vercel rollback ready) | **Yes** |

---

## 4. Cost & Spend-Cap Accuracy

- **Cloud Run hard spending cap:** Standard Cloud Run does **not** have a native automatic hard dollar cap on bills. `maxInstances: 3` caps concurrent containers (limiting burst abuse), and Google Cloud **budget alerts** send notifications only. The only true hard stop is wiring a budget Pub/Sub alert to unlink billing (which takes the site offline immediately).
- **Emergency checkout kill switch:** Toggle `checkoutEnabled=false` in `/admin` Settings (instant, no redeploy) or set `ALLOW_LIVE_STRIPE="false"`.
- **Conservative monthly estimate (excluding Stripe `2.9% + $0.30`/sale):**
  - 10 Secret Manager active versions → 6 free + 4 billed × `$0.06` = **`$0.24/mo`** (+ `$0.03/10k` access ops after 10k free).
  - Artifact Registry build image storage → `0.5 GB` free + ~`0.5–1.5 GB` × `$0.10` = **`$0.05–$0.15/mo`** (prune old images periodically).
  - Cloud Run / App Hosting / Cloud Build → within free allowances at 0–500 sales/mo (note: **10 GiB/mo** App Hosting HTML/asset bandwidth free; R2 serves the PDF at **`$0 egress`**).
  - **Abuse/bot risk:** Repeated invalid requests or malicious scraping could increase Cloud Run invocations and App Hosting bandwidth; keep `maxInstances: 3` and monitor Billing Alerts closely.
  - **Total estimated baseline (0–500 sales/mo):** **`~$0.30–$1.00/mo`** (estimate, **not** a guaranteed cap).
