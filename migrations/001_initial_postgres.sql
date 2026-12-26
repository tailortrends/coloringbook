-- TailorMade Coloring Book Digital Storefront — Initial PostgreSQL Migration
-- Version: 001_initial_postgres

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 50),
  currency TEXT NOT NULL DEFAULT 'usd',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'draft')),
  product_type TEXT NOT NULL DEFAULT 'one_time',
  delivery_type TEXT NOT NULL DEFAULT 'digital_download',
  cover_image TEXT NOT NULL,
  gallery_images_json TEXT NOT NULL DEFAULT '[]',
  preview_images_json TEXT NOT NULL DEFAULT '[]',
  digital_asset_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS digital_assets (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  original_filename TEXT NOT NULL,
  storage_provider TEXT NOT NULL DEFAULT 's3',
  private_storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  size_bytes BIGINT NOT NULL,
  checksum TEXT NOT NULL,
  page_count INTEGER,
  page_width_pt DOUBLE PRECISION,
  page_height_pt DOUBLE PRECISION,
  orientation TEXT,
  is_test_edition INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'archived', 'failed')),
  uploaded_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_digital_assets_product ON digital_assets(product_id, version DESC);

CREATE TABLE IF NOT EXISTS upload_intents (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  storage_provider TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  expected_size_bytes BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed', 'expired')),
  created_by_email TEXT NOT NULL,
  diagnostic_id TEXT NOT NULL,
  failure_reason TEXT,
  asset_id TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_upload_intents_expires ON upload_intents(expires_at);
CREATE INDEX IF NOT EXISTS idx_upload_intents_product ON upload_intents(product_id, status);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL REFERENCES products(id),
  customer_email TEXT,
  amount_subtotal INTEGER NOT NULL,
  amount_tax INTEGER NOT NULL DEFAULT 0,
  amount_total INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  payment_provider TEXT NOT NULL DEFAULT 'stripe',
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'payment_failed', 'expired', 'refunded', 'disputed')),
  fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled'
    CHECK (fulfillment_status IN ('unfulfilled', 'fulfilled', 'revoked')),
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  environment TEXT NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  created_at TEXT NOT NULL,
  paid_at TEXT,
  refunded_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(customer_email);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_env ON orders(environment);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);

CREATE TABLE IF NOT EXISTS download_entitlements (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  digital_asset_id TEXT NOT NULL REFERENCES digital_assets(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
  access_token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  maximum_downloads INTEGER NOT NULL DEFAULT 10,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_downloaded_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_entitlements_order ON download_entitlements(order_id);

CREATE TABLE IF NOT EXISTS download_events (
  id TEXT PRIMARY KEY,
  entitlement_id TEXT NOT NULL REFERENCES download_entitlements(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL,
  ip_hash TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_download_events_order ON download_events(order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'stripe',
  event_type TEXT NOT NULL,
  processing_status TEXT NOT NULL CHECK (processing_status IN ('processed', 'ignored', 'failed')),
  processed_at TEXT NOT NULL,
  failure_reason TEXT
);

CREATE TABLE IF NOT EXISTS email_deliveries (
  id TEXT PRIMARY KEY,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  email_type TEXT NOT NULL CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification')),
  recipient TEXT NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('queued', 'accepted', 'simulated', 'failed')),
  provider_message_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  sent_at TEXT,
  failure_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_deliveries_order ON email_deliveries(order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS store_settings (
  id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  legal_entity TEXT NOT NULL,
  support_email TEXT NOT NULL,
  store_status TEXT NOT NULL DEFAULT 'open' CHECK (store_status IN ('open', 'maintenance')),
  checkout_enabled INTEGER NOT NULL DEFAULT 1,
  download_expiry_days INTEGER NOT NULL DEFAULT 30,
  max_downloads INTEGER NOT NULL DEFAULT 10,
  refund_revokes_access INTEGER NOT NULL DEFAULT 1,
  replacement_asset_behavior TEXT NOT NULL DEFAULT 'original_version'
    CHECK (replacement_asset_behavior IN ('original_version', 'latest_version')),
  announcement_banner TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  admin_email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  outcome TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);
