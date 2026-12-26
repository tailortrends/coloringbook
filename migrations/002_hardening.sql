-- TailorMade Coloring Book Digital Storefront — Hardening Migration
-- Version: 002_hardening
-- Addresses F-02 (webhook claims/retries), F-04 (upload intent processing claims),
-- F-07 (browser entitlement source tracking), and F-10 (migration checksums).

ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT;

-- Webhook events: allow retryable 'processing' leases and attempt tracking
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS claimed_at TEXT;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE webhook_events DROP CONSTRAINT IF EXISTS webhook_events_processing_status_check;
ALTER TABLE webhook_events ADD CONSTRAINT webhook_events_processing_status_check
  CHECK (processing_status IN ('processing', 'processed', 'ignored', 'failed'));

-- Upload intents: allow atomic 'processing' claim before touching storage/validation
ALTER TABLE upload_intents ADD COLUMN IF NOT EXISTS claimed_at TEXT;
ALTER TABLE upload_intents DROP CONSTRAINT IF EXISTS upload_intents_status_check;
ALTER TABLE upload_intents ADD CONSTRAINT upload_intents_status_check
  CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'expired'));

-- Download entitlements: distinguish email/recovery tokens from bounded browser tokens
ALTER TABLE download_entitlements ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'email';
CREATE INDEX IF NOT EXISTS idx_entitlements_order_source ON download_entitlements(order_id, source, status);
