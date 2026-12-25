# Firebase App Hosting Activation Checklist (`tmcb-ec772`)

Deployment package for **TailorMade Coloring Book** (Tailor Trends LLC):
- **Hosting:** Firebase App Hosting (`tmcb-ec772`, Node.js 22+, Next.js 15.5.31)
- **Database:** Separate production Neon PostgreSQL (`free_v3`, pooled connection)
- **Private Storage:** Cloudflare R2 bucket `tmcb-digital-store-production` (WNAM)
- **Email:** Resend (`tailormadecoloringbook.com` already verified; sender `orders@tailormadecoloringbook.com`, Reply-To `tailormadecoloringbook@gmail.com`)
- **Payments:** Stripe (`acct_1T0nolFSDs6svZdE`, flagship `prod_Vry5Mtvh3e3w4O` / `price_1UqE95FSDs6svZdEqIMs3AGl`, `$6.99 USD`)
- **Canonical URL:** `https://www.tailormadecoloringbook.com`
- **Fallback:** Keep Vercel project `coloringbook-gv5f` intact and on Option A hold (do not delete or upgrade).

> **CRITICAL R2 SECURITY ACTION BEFORE ANY UPLOAD:**
> In Cloudflare Dashboard → R2 → `tmcb-digital-store-production` → Settings → **Public Development URL (`r2.dev`)**, **disable** `https://pub-687f83103fed4164865e9b6c3349fb23.r2.dev`. Commercial PDFs must remain strictly private and served only via short-lived SigV4 presigned GET URLs.

> **Do NOT commit Firebase client SDK keys:** This app uses Next.js SSR, Neon PostgreSQL, Cloudflare R2, and scrypt admin auth—not Firestore or Firebase Client Auth. The `firebaseConfig` snippet does not need to be added to the codebase.

---

## 1. Environment Separation Matrix (no secret values)

| Variable | Local Development | Preview / Testing (Vercel) | Firebase Production (`tmcb-ec772`) |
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
| `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` | `sk_test_...` / `pk_test_...` | test keys only | Live keys only (Secret Manager) |
| `STRIPE_WEBHOOK_SECRET` | CLI `whsec_...` | test endpoint `whsec_...` | Live endpoint `whsec_...` (Secret Manager) |
| `STRIPE_PRODUCT_ID` / `STRIPE_PRICE_ID` | test IDs (deduplicated) | test IDs | `prod_Vry5Mtvh3e3w4O` / `price_1UqE95FSDs6svZdEqIMs3AGl` |
| `EMAIL_PROVIDER` | `local` | `local` | `resend` |
| `RESEND_API_KEY` | local test key | unset | Live Resend key (Secret Manager) |
| `EMAIL_FROM` | `orders@tailormadecoloringbook.com` | default | `TailorMade Coloring Book <orders@tailormadecoloringbook.com>` |
| `SUPPORT_EMAIL` / `OWNER_NOTIFICATION_EMAIL` / `ADMIN_EMAIL` | `tailormadecoloringbook@gmail.com` | Gmail | `tailormadecoloringbook@gmail.com` |
| `ADMIN_PASSWORD_HASH` / `ADMIN_SESSION_SECRET` / `DOWNLOAD_TOKEN_SECRET` | local dev values | staging secrets | Fresh prod-only values (Secret Manager) |

---

## 2. R2 CORS Policy (Required for Direct Browser Uploads)

Set on Cloudflare R2 → `tmcb-digital-store-production` → Settings → **CORS Policy** so admin direct presigned PUT uploads (`37.3 MiB` PDF) bypass Cloud Run's 32 MiB HTTP/1 request limit:

```json
[
  {
    "AllowedOrigins": [
      "https://www.tailormadecoloringbook.com"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag", "Content-Length"],
    "MaxAgeSeconds": 600
  }
]
```

---

## 3. Guided 12-Step Activation Checklist

| # | Step & Official URL | Who | Costs $? | Reversible? | Approval? |
|---|---|---|---|---|---|
| 1 | Confirm isolated Firebase project **`tmcb-ec772`** ([console.firebase.google.com/project/tmcb-ec772](https://console.firebase.google.com/project/tmcb-ec772)) | Owner | No | Yes | Done |
| 2 | Review & enable **Blaze** billing ([console.firebase.google.com/project/tmcb-ec772/overview?purchaseBillingPlan=metered](https://console.firebase.google.com/project/tmcb-ec772/overview?purchaseBillingPlan=metered)) | Owner | Usage-based | Yes (unlink) | **Yes** |
| 3 | Create Google Cloud **Budget Alert** (e.g. $5, $10, $20/mo) — note: alerts **notify only**, they do **not** hard-stop bills ([console.cloud.google.com/billing/budgets](https://console.cloud.google.com/billing/budgets)) | Owner | No | Yes | No |
| 4 | Create a **separate production Neon project** (`free_v3`, pooled URL) — never reuse staging ([console.neon.tech](https://console.neon.tech)) | Owner | $0 (Free tier) | Yes | **Yes** |
| 5 | In Cloudflare R2 **`tmcb-digital-store-production`**: **disable `r2.dev` public URL**, confirm bucket is private, and apply the CORS JSON above ([dash.cloudflare.com](https://dash.cloudflare.com)) | Owner | $0 (Free tier) | Yes | **Yes** |
| 6 | Create minimally scoped **R2 API Token** (`Object Read & Write`, restricted strictly to `tmcb-digital-store-production` only) | Owner | No | Yes (revoke) | No |
| 7 | Set the **10 Secret Manager secrets** in `tmcb-ec772` via `npx -y firebase-tools@latest apphosting:secrets:set <NAME> --project tmcb-ec772` (never paste into chat/Git); uncomment `secret:` blocks in `apphosting.yaml` | Owner | ~$0.24/mo for 4 versions >6 free (+ $0.03/10k ops) | Yes | **Yes** |
| 8 | Run production DB migrations: `DATABASE_URL="<prod-pooled-url>" npm run db:migrate` (applies `001`–`003`; runtime DDL disabled in prod) | Owner / Agent w/ approval | No | Forward-only | **Yes** |
| 9 | Create Firebase App Hosting backend connected to `tailortrends/coloringbook` (root dir `01-cosmic-adventure-tailor-trends`, manual rollout initially) | Owner / Agent w/ approval | Usage-based | Yes | **Yes** |
| 10 | Deploy with `ALLOW_LIVE_STRIPE="false"` (checkout disabled) to the temporary `*.hosted.app` URL | Agent w/ approval | Usage-based | Yes | **Yes** |
| 11 | Verify `/admin` login, Products, Neon DB health, R2 direct presigned upload/download (synthetic PDF), Resend test email to owner Gmail, and unsigned webhook `400` | Owner + Agent | No | Yes | No |
| 12 | Only after step 11 passes: connect **`www.tailormadecoloringbook.com`** in App Hosting Custom Domains (keep existing Resend DNS records untouched), redirect apex `.com` and `.app` → `www.tailormadecoloringbook.com`, register live webhook `https://www.tailormadecoloringbook.com/api/webhooks/stripe` (leave Railway & Grok untouched), upload/activate clean 44p PDF (`5ef82cd0...`), then approve flipping `ALLOW_LIVE_STRIPE="true"` | Owner + Agent w/ approval | Stripe fees on sales | Yes (Vercel rollback ready) | **Yes** |

---

## 4. Cost & Spend-Cap Accuracy

- **Cloud Run hard spending cap:** Standard Cloud Run does **not** have a native automatic hard dollar cap on bills. `maxInstances: 3` caps concurrent containers (limiting burst abuse), and Google Cloud **budget alerts** send notifications only. The only true hard stop is wiring a budget Pub/Sub alert to unlink billing (which takes the site offline immediately).
- **Emergency checkout kill switch:** Toggle `checkoutEnabled=false` in `/admin` Settings (instant, no redeploy) or set `ALLOW_LIVE_STRIPE="false"`.
- **Conservative monthly estimate (excluding Stripe `2.9% + $0.30`/sale):**
  - 10 Secret Manager active versions → 6 free + 4 billed × `$0.06` = **`$0.24/mo`** (+ `$0.03/10k` access ops after 10k free).
  - Artifact Registry build image storage → `0.5 GB` free + ~`0.5–1.5 GB` × `$0.10` = **`$0.05–$0.15/mo`** (prune old images periodically).
  - Cloud Run / App Hosting / Cloud Build → within free allowances at 0–500 sales/mo (note: **10 GiB/mo** App Hosting HTML/asset bandwidth free; R2 serves the 37.3 MiB PDF at **`$0 egress`**).
  - **Abuse/bot risk:** Repeated invalid requests or malicious scraping could increase Cloud Run invocations and App Hosting bandwidth; keep `maxInstances: 3` and monitor Billing Alerts closely.
  - **Total estimated baseline (0–500 sales/mo):** **`~$0.30–$1.00/mo`** (estimate, **not** a guaranteed cap).
