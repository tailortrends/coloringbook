# Owner Decision Register

Items requiring explicit business owner approval before live launch:

| # | Decision | Recommended Default | Tradeoff | Approval Required |
| --- | --- | --- | --- | --- |
| 1 | **Canonical domain** | `tailormadecoloringbook.com` (redirect `.app` → `.com` later) | Clean SEO, single canonical origin; keeps `.app` free for future TMCB app | **Yes** |
| 2 | **Final customer PDF** | Export clean digital-edition PDF (no KDP spine/bleed) & upload via `/admin` | Blocks live launch until verified | **Yes** |
| 3 | **Live Stripe activation** | Keep Test Mode until E2E owner test passes | Prevents accidental real charges | **Yes** |
| 4 | **Sales tax collection** | Consult CPA; evaluate Stripe Tax before live launch | Stripe Tax charges per-transaction fee; skipping may carry compliance risk | **Yes** |
| 5 | **Refund policy** | Technical-issue/duplicate-charge resolution + owner review | Consumer digital refund rules vary by jurisdiction | **Yes** |
| 6 | **Digital download license** | Personal / household use only; no resale/redistribution | Clear standard independent publishing license | **Yes** |
| 7 | **Download link expiry** | `30` days (recoverable anytime via `/recover`) | Balances security with customer convenience | **Yes** |
| 8 | **Download attempt limit** | `10` downloads per link | Generous for reprints across devices while discouraging link sharing | **Yes** |
| 9 | **Asset replacement behavior** | Keep `original_version` for past buyers (switchable to `latest_version`) | Prevents surprise changes for prior customers | **Yes** |
| 10 | **Customer accounts** | Guest checkout + email recovery for v1 | Lower friction and faster launch; accounts can be added later | **Yes** |
| 11 | **Production database** | Managed Postgres (Neon / Supabase free tier to start) | Required for Vercel serverless persistence | **Yes** |
| 12 | **Production private storage** | Cloudflare R2 private bucket (low/zero egress cost) | Required for Vercel serverless private PDFs | **Yes** |
| 13 | **Email sender domain** | Resend with `noreply@tailormadecoloringbook.com` + SPF/DKIM/DMARC | Much higher deliverability than personal Gmail | **Yes** |
| 14 | **Analytics / ad pixels** | None enabled by default; add privacy-friendly analytics later if desired | Avoids consent complexity and unnecessary tracking at launch | **Yes** |
| 15 | **Legal page publication** | Review `/privacy`, `/terms`, `/license`, `/refunds` with attorney | Drafts are labeled pending review | **Yes** |
| 16 | **Production deployment** | Deploy only after owner signs off on staging tests | Enforces safe launch gate | **Yes** |
