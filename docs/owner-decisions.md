# Owner Decision Register

Items requiring explicit business owner approval before live launch:

| # | Decision | Recommended Default | Tradeoff | Approval Required |
| --- | --- | --- | --- | --- |
| 1 | **Canonical domain** | `https://www.tailormadecoloringbook.com` (redirect apex `.com` and `.app` → `www`) | Clean SEO, single canonical origin; keeps `.app` free for future TMCB app | **Yes** |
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
| 13 | **Email sender domain** | Resend with `orders@tailormadecoloringbook.com` + SPF/DKIM/DMARC | Matches the application default sender; higher deliverability than personal Gmail | **Yes** |
| 14 | **Analytics / ad pixels** | None enabled by default; add privacy-friendly analytics later if desired | Avoids consent complexity and unnecessary tracking at launch | **Yes** |
| 15 | **Legal page publication** | Attorney review of `/privacy`, `/terms`, `/license`, `/refunds` before live sales | Pages are published for testing; governing law, business address, and tax treatment still need owner decisions | **Yes** |
| 17 | **Canonical live Stripe product/price** | Confirm either `prod_Vry5Mtvh3e3w4O` / `price_1UqE95FSDs6svZdEqIMs3AGl` or the later duplicate `prod_VrzBbDP0FbPnOR` / `price_1UqdEKFSDs6svZdEQD9FBeHE` | Two live Space Explorers products exist; checkout must use one pair only after live sign-off | **Yes** |
| 18 | **Firebase project** | Use `tmcb-a3907` under `tailormadecoloringbook@gmail.com` | Replaces the earlier `tmcb-ec772` project references | **Yes** |
| 16 | **Production deployment** | Deploy only after owner signs off on staging tests | Enforces safe launch gate | **Yes** |
