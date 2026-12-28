-- TailorMade Coloring Book Digital Storefront — First-party campaign analytics
-- Version: 004_storefront_analytics
-- Stores anonymous page views and primary CTA clicks for the authenticated admin dashboard.
-- No emails, names, raw IPs, or other PII are stored.

CREATE TABLE IF NOT EXISTS storefront_analytics_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL CHECK (event_type IN ('page_view', 'digital_checkout_click', 'amazon_paperback_click')),
  path TEXT NOT NULL,
  referrer_host TEXT NOT NULL DEFAULT '',
  source_label TEXT NOT NULL DEFAULT 'Direct',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  visitor_hash TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_storefront_analytics_created
  ON storefront_analytics_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_storefront_analytics_type_created
  ON storefront_analytics_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_storefront_analytics_source_created
  ON storefront_analytics_events(source_label, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_storefront_analytics_visitor_created
  ON storefront_analytics_events(visitor_hash, created_at DESC);
