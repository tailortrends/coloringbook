-- TailorMade Coloring Book Digital Storefront — Fencing, Payment Facts & Outbox Migration
-- Version: 003_fencing_and_outbox
-- Forward-only migration addressing:
--   N-2: Webhook worker lease fencing + permanent_failed classification
--   N-3: Upload-intent worker lease fencing + durable storage deletion queue
--   N-4: Durable Stripe payment/refund/dispute facts table (out-of-order protection)
--   N-8: Operational alerts for permanent payment mismatches & disputes
--   Outbox: Transactional email outbox with lease fencing and bounded retry backoff

-- Webhook events: unique fencing lease token + expiry + permanent_failed terminal status
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS lease_token TEXT;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS lease_expires_at TEXT;
ALTER TABLE webhook_events DROP CONSTRAINT IF EXISTS webhook_events_processing_status_check;
ALTER TABLE webhook_events ADD CONSTRAINT webhook_events_processing_status_check
  CHECK (processing_status IN ('processing', 'processed', 'ignored', 'failed', 'permanent_failed')) NOT VALID;
ALTER TABLE webhook_events VALIDATE CONSTRAINT webhook_events_processing_status_check;

-- Upload intents: unique fencing lease token + expiry (> function timeout)
ALTER TABLE upload_intents ADD COLUMN IF NOT EXISTS lease_token TEXT;
ALTER TABLE upload_intents ADD COLUMN IF NOT EXISTS lease_expires_at TEXT;

-- Durable Stripe payment facts (guards against out-of-order refund/dispute before fulfillment)
CREATE TABLE IF NOT EXISTS stripe_payment_events (
  event_id TEXT PRIMARY KEY,
  stripe_payment_intent_id TEXT NOT NULL,
  stripe_charge_id TEXT,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN (
    'full_refund',
    'partial_refund',
    'dispute_opened',
    'dispute_won',
    'dispute_lost',
    'dispute_closed'
  )),
  amount_cents INTEGER,
  currency TEXT,
  raw_status TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stripe_payment_events_pi
  ON stripe_payment_events(stripe_payment_intent_id);

-- Transactional email outbox with claim fencing and bounded exponential backoff
CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  order_id TEXT,
  email_type TEXT NOT NULL CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification')),
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'permanent_failed')),
  lease_token TEXT,
  lease_expires_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_email_outbox_due
  ON email_outbox(status, next_attempt_at);

-- Durable operational alerts (permanent webhook mismatches, partial refunds, dispute reviews)
CREATE TABLE IF NOT EXISTS operational_alerts (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'high', 'critical')),
  source_id TEXT,
  message TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  acknowledged_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_operational_alerts_created
  ON operational_alerts(created_at DESC);

-- Durable storage deletion queue (replaces unsafe inline check-then-delete)
CREATE TABLE IF NOT EXISTS storage_deletions (
  id TEXT PRIMARY KEY,
  storage_provider TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'skipped_registered', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_storage_deletions_status
  ON storage_deletions(status, created_at);
