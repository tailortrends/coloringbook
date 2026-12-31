import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { getEnv } from "@/lib/env";

let cachedDb: DatabaseSync | null = null;
let cachedDbPath: string | null = null;

export const INITIAL_PRODUCT_ID = "space-explorers-digital";
export const INITIAL_PRODUCT_SLUG = "space-explorers";

export const INITIAL_PREVIEW_IMAGES = [
  {
    src: "/images/space-explorers/inside_space_missions.jpg",
    label: "Blast Off! — Space Missions",
    title: "Blast Off! — Space Missions",
    caption: "Nova and Beep prepare for launch in this preview of a coloring page.",
    alt: "Coloring page preview showing Nova the astronaut and Beep the robot near a rocket",
    fit: "cover" as const,
    accent: "cyan" as const,
  },
  {
    src: "/images/space-explorers/inside_space_mazes.jpg",
    label: "Find Your Way — Spaceship Maze",
    title: "Find Your Way — Spaceship Maze",
    caption: "A preview of a maze activity from the book.",
    alt: "Spaceship engineering maze activity page preview",
    fit: "contain" as const,
    accent: "gold" as const,
  },
  {
    src: "/images/space-explorers/inside_alien_worlds.jpg",
    label: "Beyond the Stars — Alien Worlds",
    title: "Beyond the Stars — Alien Worlds",
    caption: "Nova, Beep, and Zippy explore a whimsical alien world in this preview.",
    alt: "Coloring page preview showing Nova, Beep, and Zippy on an alien world",
    fit: "cover" as const,
    accent: "violet" as const,
  },
];

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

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
      product_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      original_filename TEXT NOT NULL,
      storage_provider TEXT NOT NULL DEFAULT 'local',
      private_storage_key TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL DEFAULT 'application/pdf',
      size_bytes INTEGER NOT NULL,
      checksum TEXT NOT NULL,
      page_count INTEGER,
      page_width_pt REAL,
      page_height_pt REAL,
      orientation TEXT,
      is_test_edition INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'archived', 'failed')),
      uploaded_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      product_id TEXT NOT NULL,
      customer_email TEXT,
      amount_subtotal INTEGER NOT NULL,
      amount_tax INTEGER NOT NULL DEFAULT 0,
      amount_total INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'usd',
      buyer_country TEXT,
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
      updated_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(customer_email);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(payment_status);
    CREATE INDEX IF NOT EXISTS idx_orders_env ON orders(environment);

    CREATE TABLE IF NOT EXISTS download_entitlements (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      digital_asset_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
      source TEXT NOT NULL DEFAULT 'email',
      access_token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      maximum_downloads INTEGER NOT NULL DEFAULT 10,
      download_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      last_downloaded_at TEXT,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (digital_asset_id) REFERENCES digital_assets(id)
    );

    CREATE INDEX IF NOT EXISTS idx_entitlements_order ON download_entitlements(order_id);

    CREATE TABLE IF NOT EXISTS download_events (
      id TEXT PRIMARY KEY,
      entitlement_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      ip_hash TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (entitlement_id) REFERENCES download_entitlements(id) ON DELETE CASCADE,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      event_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'stripe',
      event_type TEXT NOT NULL,
      processing_status TEXT NOT NULL CHECK (processing_status IN ('processing', 'processed', 'ignored', 'failed', 'permanent_failed')),
      claimed_at TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 1,
      lease_token TEXT,
      lease_expires_at TEXT,
      processed_at TEXT NOT NULL,
      failure_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS email_deliveries (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      email_type TEXT NOT NULL CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification', 'free_sample')),
      recipient TEXT NOT NULL,
      delivery_status TEXT NOT NULL CHECK (delivery_status IN ('queued', 'accepted', 'simulated', 'failed')),
      provider_message_id TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 1,
      sent_at TEXT,
      failure_reason TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
    );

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

    CREATE TABLE IF NOT EXISTS upload_intents (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      storage_provider TEXT NOT NULL,
      storage_key TEXT NOT NULL UNIQUE,
      original_filename TEXT NOT NULL,
      expected_size_bytes INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'expired')),
      created_by_email TEXT NOT NULL,
      diagnostic_id TEXT NOT NULL,
      claimed_at TEXT,
      lease_token TEXT,
      lease_expires_at TEXT,
      failure_reason TEXT,
      asset_id TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_upload_intents_expires ON upload_intents(expires_at);

    CREATE TABLE IF NOT EXISTS rate_limits (
      bucket_key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);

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

    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      order_id TEXT,
      email_type TEXT NOT NULL CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification', 'free_sample')),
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
  `);

  upgradeLegacySqliteSchema(db);

  const now = new Date().toISOString();

  // Seed default store settings if missing
  const existingSettings = db
    .prepare("SELECT id FROM store_settings WHERE id = 'default'")
    .get();
  if (!existingSettings) {
    db.prepare(
      `INSERT INTO store_settings (
        id, business_name, legal_entity, support_email, store_status,
        checkout_enabled, download_expiry_days, max_downloads,
        refund_revokes_access, replacement_asset_behavior, announcement_banner, updated_at
      ) VALUES ('default', ?, ?, ?, 'open', 1, 30, 10, 1, 'original_version', '', ?)`
    ).run(
      "TailorMade Coloring Book",
      "Tailor Trends LLC",
      "tailormadecoloringbook@gmail.com",
      now
    );
  }

  // Seed initial product if missing
  const existingProduct = db
    .prepare("SELECT id FROM products WHERE id = ?")
    .get(INITIAL_PRODUCT_ID);
  if (!existingProduct) {
    db.prepare(
      `INSERT INTO products (
        id, slug, title, subtitle, description, price_cents, currency, status,
        product_type, delivery_type, cover_image, gallery_images_json, preview_images_json,
        digital_asset_id, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'usd', 'active', 'one_time', 'digital_download', ?, ?, ?, NULL, ?, ?, ?)`
    ).run(
      INITIAL_PRODUCT_ID,
      INITIAL_PRODUCT_SLUG,
      "Space Explorers: The Great Cosmic Adventure",
      "Digital Printable Coloring & Activity Book",
      "Blast off into a world of astronauts, friendly robots, imaginative planets, and creative space adventures. Download the printable PDF with 40+ printable pages (44 pages total) and print the pages you love at home.",
      699,
      "/images/space-explorers/02_cover_upgraded.jpg",
      JSON.stringify([
        "/images/space-explorers/02_cover_upgraded.jpg",
        "/images/space-explorers/03_lifestyle_desk_crayons.jpg",
        "/images/space-explorers/inside_space_missions.jpg",
        "/images/space-explorers/inside_space_mazes.jpg",
        "/images/space-explorers/inside_alien_worlds.jpg",
      ]),
      JSON.stringify(INITIAL_PREVIEW_IMAGES),
      JSON.stringify({
        ageRange: "Ages 4–6",
        characters: [
          {
            name: "Nova",
            role: "The Fearless Explorer",
            bio: "Nova leads every launch with courage, curiosity, and a sketchbook full of new worlds.",
            favoriteMission: "Discovering new worlds.",
            image: "/images/space-explorers/crew_nova.jpg",
            accent: "cyan",
          },
          {
            name: "Beep",
            role: "The Brilliant Little Robot",
            bio: "Beep turns tricky space puzzles into joyful discoveries and never leaves a maze unfinished.",
            favoriteMission: "Solving cosmic mazes.",
            image: "/images/space-explorers/crew_beep.jpg",
            accent: "gold",
          },
          {
            name: "Zippy",
            role: "The Playful Alien",
            bio: "Zippy brings giggles, surprise, and colorful mischief to every planet the crew visits.",
            favoriteMission: "Finding the fun in everything.",
            image: "/images/space-explorers/crew_zippy.jpg",
            accent: "violet",
          },
        ],
        printNote:
          "Print only the pages you want on standard home printer paper. Actual paper-size compatibility reflects the uploaded digital PDF edition.",
      }),
      now,
      now
    );
  }
}

export function upgradeLegacySqliteSchema(db: DatabaseSync): void {
  const tableColumns = (table: string): Set<string> => {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return new Set(rows.map((r) => r.name));
  };
  const tableSql = (table: string): string => {
    const row = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { sql?: string } | undefined;
    return row?.sql || "";
  };

  // 1. download_entitlements: add missing 'source' column from legacy 001 schema
  const entCols = tableColumns("download_entitlements");
  if (entCols.size > 0 && !entCols.has("source")) {
    db.exec("ALTER TABLE download_entitlements ADD COLUMN source TEXT NOT NULL DEFAULT 'email'");
  }
  if (entCols.size > 0) {
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_entitlements_order_source ON download_entitlements(order_id, source, status)"
    );
  }

  // 2. webhook_events: rebuild if CHECK constraint lacks 'processing' or 'permanent_failed', or add lease cols
  const whSql = tableSql("webhook_events");
  const whCols = tableColumns("webhook_events");
  if (
    whCols.size > 0 &&
    (!whSql.includes("'processing'") || !whSql.includes("'permanent_failed'"))
  ) {
    const hasClaimed = whCols.has("claimed_at");
    const hasAttempt = whCols.has("attempt_count");
    const hasLeaseToken = whCols.has("lease_token");
    const hasLeaseExp = whCols.has("lease_expires_at");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE webhook_events__new (
          event_id TEXT PRIMARY KEY,
          provider TEXT NOT NULL DEFAULT 'stripe',
          event_type TEXT NOT NULL,
          processing_status TEXT NOT NULL CHECK (processing_status IN ('processing', 'processed', 'ignored', 'failed', 'permanent_failed')),
          claimed_at TEXT,
          attempt_count INTEGER NOT NULL DEFAULT 1,
          lease_token TEXT,
          lease_expires_at TEXT,
          processed_at TEXT NOT NULL,
          failure_reason TEXT
        );
        INSERT INTO webhook_events__new (
          event_id, provider, event_type, processing_status, claimed_at,
          attempt_count, lease_token, lease_expires_at, processed_at, failure_reason
        )
        SELECT
          event_id, provider, event_type, processing_status,
          ${hasClaimed ? "claimed_at" : "NULL"},
          ${hasAttempt ? "attempt_count" : "1"},
          ${hasLeaseToken ? "lease_token" : "NULL"},
          ${hasLeaseExp ? "lease_expires_at" : "NULL"},
          processed_at, failure_reason
        FROM webhook_events;
        DROP TABLE webhook_events;
        ALTER TABLE webhook_events__new RENAME TO webhook_events;
      `);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    }
  } else if (whCols.size > 0) {
    if (!whCols.has("claimed_at")) db.exec("ALTER TABLE webhook_events ADD COLUMN claimed_at TEXT");
    if (!whCols.has("attempt_count")) db.exec("ALTER TABLE webhook_events ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 1");
    if (!whCols.has("lease_token")) db.exec("ALTER TABLE webhook_events ADD COLUMN lease_token TEXT");
    if (!whCols.has("lease_expires_at")) db.exec("ALTER TABLE webhook_events ADD COLUMN lease_expires_at TEXT");
  }

  // 3. upload_intents: rebuild if CHECK lacks 'processing', otherwise add missing columns
  const upSql = tableSql("upload_intents");
  const upCols = tableColumns("upload_intents");
  if (upCols.size > 0 && !upSql.includes("'processing'")) {
    const hasClaimed = upCols.has("claimed_at");
    const hasLeaseToken = upCols.has("lease_token");
    const hasLeaseExp = upCols.has("lease_expires_at");
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE upload_intents__new (
          id TEXT PRIMARY KEY,
          product_id TEXT NOT NULL,
          storage_provider TEXT NOT NULL,
          storage_key TEXT NOT NULL UNIQUE,
          original_filename TEXT NOT NULL,
          expected_size_bytes INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'expired')),
          created_by_email TEXT NOT NULL,
          diagnostic_id TEXT NOT NULL,
          claimed_at TEXT,
          lease_token TEXT,
          lease_expires_at TEXT,
          failure_reason TEXT,
          asset_id TEXT,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );
        INSERT INTO upload_intents__new (
          id, product_id, storage_provider, storage_key, original_filename,
          expected_size_bytes, status, created_by_email, diagnostic_id,
          claimed_at, lease_token, lease_expires_at, failure_reason, asset_id,
          expires_at, created_at, updated_at
        )
        SELECT
          id, product_id, storage_provider, storage_key, original_filename,
          expected_size_bytes, status, created_by_email, diagnostic_id,
          ${hasClaimed ? "claimed_at" : "NULL"},
          ${hasLeaseToken ? "lease_token" : "NULL"},
          ${hasLeaseExp ? "lease_expires_at" : "NULL"},
          failure_reason, asset_id, expires_at, created_at, updated_at
        FROM upload_intents;
        DROP TABLE upload_intents;
        ALTER TABLE upload_intents__new RENAME TO upload_intents;
        CREATE INDEX IF NOT EXISTS idx_upload_intents_expires ON upload_intents(expires_at);
      `);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  } else if (upCols.size > 0) {
    if (!upCols.has("claimed_at")) db.exec("ALTER TABLE upload_intents ADD COLUMN claimed_at TEXT");
    if (!upCols.has("lease_token")) db.exec("ALTER TABLE upload_intents ADD COLUMN lease_token TEXT");
    if (!upCols.has("lease_expires_at")) db.exec("ALTER TABLE upload_intents ADD COLUMN lease_expires_at TEXT");
  }

  const orderCols = tableColumns("orders");
  if (orderCols.size > 0 && !orderCols.has("buyer_country")) {
    db.exec("ALTER TABLE orders ADD COLUMN buyer_country TEXT");
  }

  const deliverySql = tableSql("email_deliveries");
  if (deliverySql && !deliverySql.includes("'free_sample'")) {
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE email_deliveries__new (
          id TEXT PRIMARY KEY,
          order_id TEXT,
          email_type TEXT NOT NULL CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification', 'free_sample')),
          recipient TEXT NOT NULL,
          delivery_status TEXT NOT NULL CHECK (delivery_status IN ('queued', 'accepted', 'simulated', 'failed')),
          provider_message_id TEXT,
          attempt_count INTEGER NOT NULL DEFAULT 1,
          sent_at TEXT,
          failure_reason TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
        );
        INSERT INTO email_deliveries__new
        SELECT id, order_id, email_type, recipient, delivery_status, provider_message_id, attempt_count, sent_at, failure_reason, created_at
        FROM email_deliveries;
        DROP TABLE email_deliveries;
        ALTER TABLE email_deliveries__new RENAME TO email_deliveries;
        CREATE INDEX IF NOT EXISTS idx_email_deliveries_order ON email_deliveries(order_id, created_at DESC);
      `);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }

  const outboxSql = tableSql("email_outbox");
  if (outboxSql && !outboxSql.includes("'free_sample'")) {
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE email_outbox__new (
          id TEXT PRIMARY KEY,
          idempotency_key TEXT NOT NULL UNIQUE,
          order_id TEXT,
          email_type TEXT NOT NULL CHECK (email_type IN ('purchase_confirmation', 'download_recovery', 'owner_notification', 'free_sample')),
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
        INSERT INTO email_outbox__new
        SELECT id, idempotency_key, order_id, email_type, recipient, subject, payload_json, status, lease_token, lease_expires_at, attempt_count, max_attempts, next_attempt_at, last_error, created_at, updated_at
        FROM email_outbox;
        DROP TABLE email_outbox;
        ALTER TABLE email_outbox__new RENAME TO email_outbox;
        CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON email_outbox(status, next_attempt_at);
      `);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
}

export function getDb(overridePath?: string): DatabaseSync {
  const env = getEnv();
  let rawPath = overridePath || env.SQLITE_DB_PATH;
  // On Vercel Serverless, /var/task is read-only — fall back to /tmp for Preview smoke tests
  if (!overridePath && env.isVercel && !path.isAbsolute(rawPath)) {
    rawPath = path.join("/tmp", "tmcb-preview.sqlite");
  }
  const targetPath = path.isAbsolute(rawPath)
    ? rawPath
    : path.resolve(process.cwd(), rawPath);

  if (cachedDb && cachedDbPath === targetPath) {
    return cachedDb;
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);
  initSchema(db);
  cachedDb = db;
  cachedDbPath = targetPath;
  return db;
}

export function closeDbForTests(): void {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // Ignore already-closed handle
    }
    cachedDb = null;
    cachedDbPath = null;
  }
}
