# Digital Store Audit Report — TailorMade Coloring Book

**Date:** 2026-12-24
**Repository:** `https://github.com/tailortrends/coloringbook.git`
**Local Directory:** `/Users/shyamtailor/Desktop/Projects/coloringbook/01-cosmic-adventure-tailor-trends`
**Base Commit:** `a922789` (`main`)
**Implementation Branch:** `feature/digital-download-store`

---

## 1. Executive Audit Summary

The existing site is a clean, visually appealing **static HTML/CSS/JS marketing landing page** designed solely to redirect visitors to an Amazon KDP product listing (`https://www.amazon.com/dp/B0HWPW788N`). It has **no backend, no database, no real authentication, no payment processing, no private file storage, no transactional email, and no customer-facing digital PDF**.

Converting it into a secure, direct-to-consumer digital storefront requires migrating to a full-stack framework (**Next.js App Router + TypeScript**) while preserving the established cosmic visual identity, book cover, character illustrations, and interior preview artwork.

---

## 2. Detailed Audit Findings

### 2.1 Frontend
| Area | Finding | Reuse / Change |
| --- | --- | --- |
| Framework | Pure static HTML5 (`index.html`), CSS3 (`styles.css`), vanilla JS (`main.js`, `config.js`) | Replace with Next.js App Router + TypeScript to support SSR, API routes, secure webhooks, auth, and streaming downloads. |
| Visual identity | Strong cosmic dark-indigo/violet theme with `Fredoka` + `Plus Jakarta Sans`, gold `#ffdb57`, cyan `#5ce1f6`, violet `#b388ff`, 3D book showcase, character cutouts | **Reuse and refine.** Port CSS tokens and layout into `src/app/globals.css`. |
| Navigation | Sticky header with `✦ Tailormade Coloring Book`, anchor links, `Buy on Amazon` CTA | Keep brand mark & style; update CTA to `Get the Digital Coloring Book — $6.99` and add clean navigation. |
| Amazon dependencies | Hardcoded `https://www.amazon.com/dp/B0HWPW788N` in `index.html`, `config.js`, `main.js`, `buildAmazonUrl()` UTM/Attribution forwarding, and copy like *"on Amazon today"* | **Remove completely** from customer journey. |
| Physical-book copy | Mentions *"Single-Sided Printing"*, *"prevent bleed-through"*, *"crayon- & colored-pencil-friendly paper"*, *"Ages 4+"*, *"80+ coloring book pages"* | **Update carefully** for digital PDF delivery. Do not state unverified final page counts or dimensions as guaranteed facts; pull verified specs dynamically from the uploaded digital asset. |
| Preview gallery | 3 low-res interior previews (`inside_space_missions.jpg`, `inside_space_mazes.jpg`, `inside_alien_worlds.jpg`) with keyboard-accessible lightbox | **Reuse** as controlled low-res previews; clearly label as preview pages. |
| Free sample modal | Opens a print popup using the preview images | Replace or remove in favor of honest preview lightbox + direct digital checkout disclosure. |
| SEO | Basic `<title>` and `<meta name="description">`; missing canonical URL, Open Graph, Twitter cards, JSON-LD, `sitemap.xml`, `robots.txt` | Add complete SEO metadata and `noindex` rules on private routes. |
| Accessibility | Good modal focus trapping, `inert`, `prefers-reduced-motion`; missing dedicated legal/support links, skip link, and structured checkout error states | Preserve strong modal a11y; add skip link, ARIA live announcements, and accessible forms. |

### 2.2 Backend, Payments, Auth, Storage & Email
| Area | Current State | Gap |
| --- | --- | --- |
| Backend / API | None | Need server-side API routes for products, checkout, webhooks, downloads, recovery, and admin. |
| Database | None | Need relational DB (`node:sqlite` locally/tests, adapter-ready for Postgres in production). |
| Payments | Amazon external link only | Need Stripe Checkout (test mode only) + signature-verified, idempotent webhooks. |
| Private storage | None — all images live under `public/` | Need private file storage outside `public/` with application-generated UUID keys, SHA-256 checksums, PDF validation, and authorized streaming. |
| Email | None | Need transactional email provider (Resend adapter + local outbox simulation when unconfigured). |
| Admin / Auth | Client-only `?admin=1` drawer storing JSON in `localStorage` | **Critical security gap** (no authentication, no persistence, no server control). Replace with real server-authenticated `/admin` dashboard using `scrypt` password hash and `HttpOnly` signed DB-backed session cookies. |

### 2.3 Infrastructure & DNS
- **GitHub:** `tailortrends/coloringbook` (`main` branch).
- **Pre-existing uncommitted changes on `main`:** `public/images/space-explorers/01_cover_original.jpg` and `space-explorers-images/01_cover_original.jpg` were deleted before this session started (left untouched on `main`).
- **Vercel:** Team `tailors-trends-projects` (Hobby plan). Active project `coloringbook-gv5f` (`https://coloringbook-gv5f.vercel.app`) plus multiple older/related projects (`coloringbook`, `tt-space-explorers-landing-pages`, `tailormade-coloring-book`).
- **Stripe CLI:** Configured sandbox profile `tmcb-staging` (`acct_1T9VK5FN7iNj7m67`, "TailorMade Coloring Book sandbox"). No live keys present in the repository.
- **Domains:**
  - `tailormadecoloringbook.com` → `A 216.198.79.1` (Vercel), Google Workspace MX (`smtp.google.com`), Google site verification TXT. **No SPF, DKIM, or DMARC records detected** (required before production email sending from custom domain).
  - `tailormadecoloringbook.app` → `A 216.198.79.1`, `www` CNAME to `vercel-dns-017.com`.
- **Toolchain:** Node `v22.23.0`, npm `10.9.8`, Python `3.14.6`, Vercel CLI `69.6.0`, Stripe CLI installed, `sqlite3` installed.

### 2.4 Product Assets Inspection
**Images found in `public/images/space-explorers/` (17 files):**
| File | Dimensions | Notes |
| --- | --- | --- |
| `02_cover_upgraded.jpg` | `1752 × 2336` | High-res front cover. Primary hero & OG image. |
| `03_lifestyle_desk_crayons.jpg` | `2336 × 1752` | High-res desk/crayon mockup. Label as illustrative representation. |
| `crew_nova.jpg`, `crew_beep.jpg`, `crew_zippy.jpg` | `291 × 432` | Character portraits. Adequate for small avatar frames. |
| `zippy_cutout.png`, `beep_cutout.png` | `194 × 247`, `219 × 256` | Transparent character cutouts for hero showcase. |
| `inside_space_missions.jpg`, `inside_alien_worlds.jpg` | `417 × 504` | Controlled low-res interior previews. Safe for public gallery. |
| `inside_space_mazes.jpg` | `572 × 740` | Controlled low-res maze preview. Safe for public gallery. |
| `04_aplus_*.jpg` – `08_aplus_*.jpg` | `970 × 600` | Legacy Amazon A+ banners (do not use where they imply Amazon branding or unverified counts). |
| `09_landing_page_mockup_v1.jpg`, `10_landing_page_mockup_v2.jpg` | `1752 × 2336` | Design mockups (not customer-facing). |

**Critical Missing Asset:**
- **No customer-facing PDF exists anywhere in `/Users/shyamtailor/Desktop/Projects/coloringbook`.**
- Action taken: Created a script (`scripts/generate-test-pdf.ts`) that builds a **clearly labeled TEST-ONLY 4-page sample PDF** in `./.private-storage/` (outside `public/`, gitignored) so the entire purchase → webhook → secure download → integrity verification pipeline can be tested end-to-end. **The owner MUST upload the final verified customer-facing PDF via `/admin` before launching live.**

**Rights / Verification Flags:**
- Verify ownership/commercial digital distribution rights for the cover artwork, interior illustrations, character art, and `03_lifestyle_desk_crayons.jpg` before live sales.
- `Fredoka` and `Plus Jakarta Sans` are loaded from Google Fonts (SIL Open Font License 1.1 — permits web usage).
- Notice on existing cover artwork: `02_cover_upgraded.jpg` displays *"AGES 4+ • JUMBO COLORING & ACTIVITY BOOK"* — verify whether the digital edition cover should be updated or kept consistent.

---

## 3. Security Concerns Identified
1. **No authentication on admin editor:** Anyone visiting `?admin=1` or clicking `Edit` in the footer opened the editor.
2. **Client-side payment logic:** Checkout relied on an external link modifiable in `localStorage`.
3. **Public asset folder confusion:** Previously `vercel.json` had to be added because `public/` existed at root; paid PDFs must NEVER be placed in `public/`.
4. **No CSP / security headers:** Static site had no `X-Frame-Options`, `X-Content-Type-Options`, or `Referrer-Policy`.
5. **Email spoofing risk:** No SPF/DKIM/DMARC records on `tailormadecoloringbook.com`.
6. **Duplicate image directories:** `space-explorers-images/` and `assets/` duplicate files in `public/images/space-explorers/` (kept untouched on this branch to avoid destructive deletion without owner approval).

---

## 4. Recommended Implementation Architecture
- **Framework:** Next.js App Router (TypeScript) — works seamlessly on the existing Vercel hosting, supports SSR + API routes + raw-body Stripe webhooks + streaming file downloads.
- **Database:** Node 22 built-in `node:sqlite` (`./.data/store.sqlite`) with parameterized repository layer designed for clean swap to Postgres (Neon/Supabase/Railway) in production.
- **Payments:** Official `stripe` SDK with hosted Stripe Checkout in **test mode only**, runtime live-key guard, and idempotent signature-verified webhooks.
- **Private Storage:** `PrivateStorageProvider` abstraction with `LocalPrivateStorage` (`./.private-storage/`) for local dev/tests and S3/R2-ready configuration notes for serverless production.
- **Email:** `ResendEmailProvider` when `RESEND_API_KEY` is configured + `LocalOutboxEmailProvider` (`./.local-outbox/`) for safe local testing without external charges.
- **Admin Auth:** `scrypt` hashed password + DB-backed HMAC-signed `HttpOnly` session cookies + rate limiting.

---

## 5. Potential Risks & Mitigations
| Risk | Mitigation |
| --- | --- |
| Vercel serverless filesystem is ephemeral (local SQLite & `./.private-storage/` do not persist across serverless invocations) | Clearly documented in architecture & launch checklist; use Postgres + private S3/R2/Vercel Blob private store before production launch. |
| Missing real customer PDF | Clearly labeled TEST-ONLY PDF generated for E2E testing; product UI displays verified metadata from the actual uploaded PDF only. |
| Accidental live Stripe charge | Hard runtime guard rejects `sk_live_` keys unless `APP_ENV=production` AND `ALLOW_LIVE_STRIPE=true`. |
| Unverified legal/refund terms | Draft legal pages clearly labeled *Draft Pending Owner & Legal Review*. |
| Legacy `index.html`, `styles.css`, `main.js`, `config.js` in repo | Preserved for reference or replaced cleanly by Next.js App Router; keep all modifications strictly on branch `feature/digital-download-store`. |
