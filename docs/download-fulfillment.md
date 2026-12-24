# Download Fulfillment & Recovery Design

## Secure Entitlement Flow
1. When Stripe confirms payment via verified webhook, the backend calls `issueEntitlementForOrder()`.
2. A **32-byte cryptographically random token** is generated.
3. Only the **salted SHA-256 hash** (`hashToken(rawToken, DOWNLOAD_TOKEN_SECRET)`) is stored in `download_entitlements.access_token_hash`.
4. The plaintext token is sent ONLY in the customer's secure download URL (`/download/:token`) via email or immediate post-checkout session rotation.
5. Visiting `/api/download/:token` validates:
   - Token hash exists
   - Order `payment_status === 'paid'`
   - Entitlement `status === 'active'`
   - Not expired (`expires_at > now`)
   - Within download cap (`download_count < maximum_downloads`)
   - Storage object exists
6. Streams the file with:
   - `Content-Type: application/pdf`
   - `Content-Disposition: attachment`
   - `Cache-Control: private, no-store, max-age=0`
   - `X-Content-Type-Options: nosniff`
   - `X-Robots-Tag: noindex, nofollow`
7. Logs allowed/denied attempts in `download_events` using truncated IP hash (no raw IP or plaintext token stored).

## Configurable Policy Defaults (Pending Owner Approval)
- **Expiry:** `30` days
- **Max Downloads:** `10` downloads per link
- **Refunds:** Automatically revoke active download links (`true`)
- **Asset Replacement Behavior:** Existing orders keep their `original_version` (configurable to `latest_version` in `/admin` > Settings)

## Recovery Flow (`/recover`)
- Rate-limited to 5 requests per 10 minutes per IP hash.
- **Always returns the same generic HTTP 200 message** to prevent email enumeration.
- Only when a `paid` order exists for that email does it revoke old links, issue a fresh token, and dispatch a recovery email.
