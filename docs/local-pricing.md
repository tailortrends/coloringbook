# Country-based local pricing

Space Explorers digital PDF checkout uses an owner-approved price table keyed by the visitor’s country. The catalog price stays **USD 6.99**. Any country that is not listed, including Iran, keeps that USD default.

## Approach

- Detect country on the server from Netlify geo (`Netlify.context.geo`, `x-nf-geo`, then `x-nf-country`).
- Next.js middleware stamps `x-tmcb-geo-country` after stripping any client-supplied value.
- Ignore client body fields, `x-country`, and production query/cookie overrides.
- Create Checkout Sessions with server-side `price_data` for every non-USD charge. EUR is selected per country (France/Germany €6.49, Italy/Spain €5.99), so a single per-currency Price ID cannot express both tiers.
- Keep `STRIPE_PRICE_ID` only for the flagship USD $6.99 session.
- Leave Stripe Adaptive Pricing enabled for default USD sessions so visitors from unlisted countries (for example Canada or Australia) can still pay in their presentment currency.
- Disable Adaptive Pricing only on explicitly localized `price_data` sessions so an approved local amount is not converted again.
- Store the expected `currency`, `amount_subtotal`, and `buyer_country` on the order at session creation. Reconciliation fulfills only when the paid session matches that currency and merchandise amount exactly. Adaptive Pricing reports the customer’s presentment currency on `presentment_details`; the session `currency` and amounts stay in the integration currency (USD for default sessions).

No new Stripe Price objects are required. Do not run live Stripe writes for this change.

## Stripe amounts

| Country | Currency | Display | Stripe `unit_amount` |
| --- | --- | --- | --- |
| US / default | USD | $6.99 | 699 |
| GB | GBP | £5.49 | 549 |
| FR, DE | EUR | €6.49 | 649 |
| IT, ES | EUR | €5.99 | 599 |
| JP | JPY | ¥980 | 980 (zero-decimal) |
| KR | KRW | ₩8,900 | 8900 (zero-decimal) |
| VN | VND | ₫79,000 | 79000 (zero-decimal) |
| ID | IDR | Rp59,000 | 5900000 (Stripe treats IDR as two-decimal) |
| CO | COP | $14,900 | 1490000 (Stripe treats COP as two-decimal) |

All approved currencies are on Stripe’s US presentment list and sit above published minima. Charges in non-USD currencies still convert to the account settlement currency and must meet the USD $0.50 equivalent minimum.

Russia remains on the approved RUB price. Stripe lists RUB as a US presentment currency, but cards issued in Russia and sanctions controls can still cause those payments to fail.

## Verify

1. In local, test, or a Netlify Deploy Preview, open `/?pricing_country=JP` and confirm the storefront shows ¥980.
2. Repeat with `FR` (€6.49) and `IT` (€5.99).
3. Start checkout and confirm Stripe is in that currency and amount.
4. Open `/?pricing_country=CA` and confirm the storefront still shows $6.99, then start checkout and confirm Adaptive Pricing can present CAD.
5. Production ignores `pricing_country` and uses Netlify geo only.
6. After a paid localized session, confirm the order is `paid`/`fulfilled` and the download unlocks. A paid Adaptive Pricing USD session still fulfills from `currency=usd` and `amount_subtotal=699`, even when `presentment_details.presentment_currency` is `cad`.

Preview override cookie: `tmcb_pricing_country`. Production never honors it.
