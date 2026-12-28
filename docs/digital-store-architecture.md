# Digital Store Architecture — TailorMade Coloring Book

## High-Level System Diagram

```mermaid
flowchart LR
  Customer["Customer Browser"] -->|"HTTPS"| NextApp["Next.js App Router"]
  NextApp -->|"Public metadata only"| DB["SQLite (local/test)<br/>Postgres-ready for prod"]
  NextApp -->|"POST /api/checkout/session<br/>(server price: 699 cents)"| Stripe["Stripe Checkout (Test Mode)"]
  Stripe -->|"Signed Webhook<br/>POST /api/webhooks/stripe"| NextApp
  NextApp -->|"Hashed token entitlement"| DB
  NextApp -->|"Purchase & Recovery Email"| Email["Resend / Local Outbox"]
  Customer -->|"GET /api/download/:token"| NextApp
  NextApp -->|"Validate entitlement & stream"| Storage["Private Storage<br/>(outside /public)"]
  Owner["Owner / Admin"] -->|"scrypt + HttpOnly Session"| AdminUI["/admin Dashboard"]
  AdminUI --> NextApp
```

## Components
- **Frontend:** Next.js 15 App Router, React 19, TypeScript, CSS custom properties (`src/app/globals.css`), Google Fonts (`Fredoka`, `Plus Jakarta Sans`).
- **Public product images:** Storefront artwork lives in `public/images/space-explorers/`. Set `NEXT_PUBLIC_IMAGE_BASE_URL` to serve those files from a public Cloudflare R2 bucket or `https://images.tailormadecoloringbook.com` instead of Netlify. See `docs/public-product-images.md`.
- **Central Product Source of Truth:** `products` table in DB serves `/`, `/products/space-explorers`, `/api/products/[slug]`, `/api/checkout/session`, and `/admin`.
- **Database:** Node 22 built-in `node:sqlite` (`src/lib/db/schema.ts`, `src/lib/db/repository.ts`) using parameterized queries. Tables: `products`, `digital_assets`, `orders`, `download_entitlements`, `download_events`, `webhook_events`, `email_deliveries`, `store_settings`, `admin_sessions`.
- **Payments:** Official `stripe` SDK with hosted Stripe Checkout and raw-body HMAC webhook signature verification. Strict live-key guard rejects `sk_live_` unless `APP_ENV=production` AND `ALLOW_LIVE_STRIPE=true`.
- **Private File Storage:** `PrivateStorageProvider` abstraction (`src/lib/storage/private-storage.ts`) with `LocalPrivateStorage` writing UUID-named files outside `public/`.
- **Email:** `src/lib/email/mailer.ts` supporting Resend API when configured or `.local-outbox/` simulation locally.
- **Auth:** `scrypt` password hashing, DB-backed sessions, HMAC-signed `HttpOnly; SameSite=Lax` cookies, sliding-window rate limiting.
- **TMCB Creation Platform Boundary:** Storefront consumes finalized approved PDFs uploaded through `/admin`. No generation endpoints, AI keys, or draft assets are exposed.

## Production Serverless Note
Vercel serverless functions have an ephemeral local filesystem. Before live launch, swap:
1. `node:sqlite` → managed Postgres (Neon, Supabase, or Railway Postgres)
2. `LocalPrivateStorage` → private Cloudflare R2 / S3 / private Vercel Blob bucket
3. `EMAIL_PROVIDER=local` → `EMAIL_PROVIDER=resend` with verified SPF/DKIM/DMARC DNS records
