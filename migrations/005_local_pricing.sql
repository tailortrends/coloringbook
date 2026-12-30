-- TailorMade Coloring Book Digital Storefront — country recorded at checkout
-- Version: 005_local_pricing
-- Stores the server-detected buyer country used to choose the approved local price.
-- Expected charge currency and amount remain on orders.currency / amount_subtotal.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_country TEXT;
