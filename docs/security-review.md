# Security Review Report

## Audit Checklist & Verified Test Results
| Security Question | Control Implemented | Tested? | Result |
| --- | --- | --- | --- |
| Can an unpaid customer download the PDF? | `validateDownloadToken` requires `order.paymentStatus === 'paid'` and active entitlement | Yes (unit + E2E) | **PASS** |
| Can a customer alter the price in the browser? | `POST /api/checkout/session` validates only `productId`; country comes from Netlify geo and the amount/currency come from the server price table | Yes (code + API schema) | **PASS** |
| Can a customer guess an asset URL? | PDFs live in `.private-storage/` outside `public/` under UUID keys; API hides `privateStorageKey` | Yes (E2E) | **PASS** |
| Can a customer use an expired/revoked/over-limit token? | Enforced server-side in `validateDownloadToken` | Yes (unit tests) | **PASS** |
| Can an invalid webhook mark an order paid? | `stripe.webhooks.constructEvent` rejects invalid signatures with `400` | Yes (E2E) | **PASS** |
| Can duplicate webhooks create duplicate fulfillment? | `webhook_events` primary key + entitlement existence check | Yes (unit + E2E) | **PASS** |
| Can an unauthenticated visitor access admin APIs? | `requireAdmin()` enforces DB-backed signed `HttpOnly` cookie session on every `/api/admin/*` route | Yes (E2E `401`) | **PASS** |
| Can a malformed or non-PDF upload overwrite files? | Magic header `%PDF-` + `pdf-lib` parse + UUID key + path-traversal guard | Yes (unit tests) | **PASS** |
| Are live Stripe keys blocked in non-production? | `LiveStripeGuardError` in `src/lib/env.ts` | Yes (unit test) | **PASS** |
| Can repeated recovery requests enumerate emails? | Rate limit (5 / 10 min) + identical generic 200 message | Yes (E2E) | **PASS** |
| Is clickjacking blocked? | `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` | Yes (verified in Chrome headless!) | **PASS** |
| Are secrets or tokens leaked in API/logs? | Tokens stored hashed (`scrypt`/salted SHA-256); no secrets in client components | Yes (E2E) | **PASS** |

## Unresolved / Pre-Production Items
1. **Production database & private storage:** Replace local SQLite and `.private-storage/` with managed Postgres + private S3/R2 before deploying on Vercel serverless.
2. **Distributed rate limiting:** Current rate limiter is in-memory (fine for single node / local dev). Add Upstash Redis / Vercel KV rate limiting for multi-instance production.
3. **CSRF hardening:** Admin APIs use `SameSite=Lax` cookies. Adding explicit `Origin` header check on mutating `/api/admin/*` requests is recommended before production.
4. **CSP refinement:** Remove `'unsafe-eval'` from `script-src` once verified compatible with production Next.js chunks.
5. **Email authentication:** Add SPF, DKIM, and DMARC DNS records for `tailormadecoloringbook.com` before enabling Resend.
6. **Dependency audit:** `npm audit` reported transitive advisories during install; review and patch before public launch (do not run blind `--force` upgrades without re-testing).
