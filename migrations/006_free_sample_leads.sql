-- TailorMade Coloring Book Digital Storefront — free sample email leads
-- Version: 006_free_sample_leads
-- Stores unique lowercased emails collected before the free sample download.

CREATE TABLE IF NOT EXISTS free_sample_leads (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'free_sample',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  referrer_host TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_requested_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_free_sample_leads_created
  ON free_sample_leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_free_sample_leads_opt_in
  ON free_sample_leads(marketing_opt_in, created_at DESC);

ALTER TABLE email_deliveries DROP CONSTRAINT IF EXISTS email_deliveries_email_type_check;
ALTER TABLE email_deliveries
  ADD CONSTRAINT email_deliveries_email_type_check
  CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification', 'free_sample'));

ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_email_type_check;
ALTER TABLE email_outbox
  ADD CONSTRAINT email_outbox_email_type_check
  CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification', 'free_sample'));
