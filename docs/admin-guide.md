# Admin Guide — TailorMade Coloring Book

## 1. Setting Up Your Admin Password
Generate a `scrypt` password hash locally (never store plaintext passwords in files):
```bash
npm run admin:hash-password -- "YourStrongPassword10+Chars"
```
Put the printed `scrypt:...` string into `.env.local` as `ADMIN_PASSWORD_HASH`, and set `ADMIN_EMAIL`.

## 2. Signing In
Visit `/admin` and sign in with your configured email and password. Sessions use DB-backed `HttpOnly` signed cookies lasting 12 hours.

## 3. Managing Products
- Go to **Products** tab.
- Edit **Title**, **Subtitle**, **Description**, **Price (USD)**, **Status** (`active` / `inactive` / `draft`), and **Cover Image Path**.
- Click **Save Product**. Changes immediately update `/`, `/products/space-explorers`, and `/api/checkout/session` (authoritative backend price).
- Click **Preview Public Page** to inspect changes live.

## 4. Uploading or Replacing a Digital PDF
- Go to **Digital Assets** tab.
- Select your verified customer-facing PDF.
- Uncheck **Label this upload as a TEST EDITION placeholder** when uploading the final approved book.
- Click **Upload & Set Active**.
- The server validates `%PDF-` header, size, page count, dimensions, and SHA-256 checksum, stores the PDF privately outside `public/`, creates a new version (`v2`, `v3`, ...), and keeps previous versions archived so existing customers are not broken.

## 5. Viewing & Managing Orders
- Use the top **Test Orders / Live Orders** dropdown to strictly separate test and production data.
- Go to **Orders**, search by order number or customer email, filter by status, and click **Details**.
- **Resend Email:** Revokes previous active links, issues a fresh secure token, and dispatches the purchase email.
- **Reissue Access Link:** Revokes previous active links and displays a fresh one-time download URL for manual support follow-up.

## 6. Deactivating Storefront / Maintenance Mode
- Go to **Settings** tab.
- Set **Store Status** to `Maintenance Mode` or uncheck **Checkout enabled**.
- Save. `/api/checkout/session` immediately rejects new checkout requests with `503`.
