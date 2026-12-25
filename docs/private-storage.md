# Private Digital File Storage

## Golden Rule
**Paid PDFs must NEVER be placed inside `public/`, committed to Git, or linked via public CDN URLs.**

## Current Local Implementation (`src/lib/storage/private-storage.ts`)
- Writes files to `.private-storage/` (mode `0600`, gitignored).
- Constructor explicitly throws a security error if `PRIVATE_STORAGE_DIR` points inside `public/`.
- Storage keys are **application-generated UUID paths** (`{slug}/{uuid}.pdf`) — customer or uploaded filenames are never used as paths.
- Regex + resolved-path prefix checks block path traversal (`..`, leading `/`).
- Every upload is validated (`src/lib/pdf/validate.ts`) for:
  - Non-empty file & max size `60 MB` (hard-capped by `HARD_MAX_PDF_UPLOAD_MB`)
  - `%PDF-` magic byte header
  - Successful parse via `pdf-lib` (unencrypted, `>= 1` page)
  - Exact `pageCount`, `pageWidthPt`, `pageHeightPt`, `orientation`
  - SHA-256 checksum

## Production Storage Upgrade Path
Before deploying to Vercel Serverless (ephemeral disk), implement `PrivateStorageProvider` backed by one of:
- **Cloudflare R2 private bucket** (recommended for low/zero egress fees)
- **Amazon S3 private bucket** (Block Public Access enabled)
- **Vercel Blob private store**

All credentials belong exclusively in server environment variables (`S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT`).

When `PRIVATE_STORAGE_PROVIDER=s3`, missing or invalid R2/S3 credentials, bucket, or endpoint cause an explicit configuration error. Production never falls back to local disk or a public `r2.dev` URL.

Required CORS origins for browser uploads: `https://www.tailormadecoloringbook.com` and `https://tailormadecoloringbook.com`.
