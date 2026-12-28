import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import {
  getDb,
  INITIAL_PREVIEW_IMAGES,
  INITIAL_PRODUCT_ID,
  INITIAL_PRODUCT_SLUG,
  closeDbForTests,
} from "@/lib/db/schema";
import { getEnv, isPostgresConfigured } from "@/lib/env";

export type DbParam = string | number | boolean | null | undefined;

export interface DbClient {
  readonly dialect: "postgres" | "sqlite";
  readonly isPersistent: boolean;
  queryOne<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T | null>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T[]>;
  execute(sql: string, params?: DbParam[]): Promise<{ rowCount: number }>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
}

const MIGRATION_ADVISORY_LOCK_ID = 78421901;

export class MigrationChecksumMismatchError extends Error {
  constructor(
    public readonly version: string,
    public readonly expected: string,
    public readonly actual: string
  ) {
    super(
      `Migration checksum mismatch for ${version}: database has ${expected.slice(0, 12)}, disk has ${actual.slice(0, 12)}. Historical migrations are immutable.`
    );
    this.name = "MigrationChecksumMismatchError";
  }
}

export class PendingMigrationsError extends Error {
  constructor(public readonly missingVersions: string[]) {
    super(
      `Database is missing required migrations (${missingVersions.join(", ")}). Automatic runtime DDL is disabled; run "npm run db:migrate" as a release step.`
    );
    this.name = "PendingMigrationsError";
  }
}

/**
 * Deterministically converts SQLite-style `?` parameter placeholders to PostgreSQL `$1, $2, ...`
 * while ignoring `?` inside single-quoted SQL string literals.
 */
export function toPostgresPlaceholders(sql: string): string {
  let out = "";
  let inSingleQuote = false;
  let paramIdx = 1;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (ch === "?" && !inSingleQuote) {
      out += `$${paramIdx}`;
      paramIdx += 1;
      continue;
    }
    out += ch;
  }

  return out;
}

function normalizeParams(params?: DbParam[]): Array<string | number | null> {
  if (!params) return [];
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p;
  });
}

function loadMigrationFiles(): Array<{ version: string; sql: string; checksum: string }> {
  const dir = path.resolve(process.cwd(), "migrations");
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  return files.map((file) => {
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const checksum = crypto.createHash("sha256").update(sql, "utf8").digest("hex");
    return {
      version: file.replace(/\.sql$/, ""),
      sql,
      checksum,
    };
  });
}

let cachedPool: Pool | null = null;
let cachedPoolUrl: string | null = null;
let migrationPromise: Promise<void> | null = null;

export function verifyAppliedMigrationChecksums(
  migrations: Array<{ version: string; checksum: string }>,
  applied: Map<string, string | null>
): { missing: string[] } {
  const missing: string[] = [];
  for (const mig of migrations) {
    if (!applied.has(mig.version)) {
      missing.push(mig.version);
      continue;
    }
    const storedChecksum = applied.get(mig.version);
    if (storedChecksum && storedChecksum !== mig.checksum) {
      throw new MigrationChecksumMismatchError(mig.version, storedChecksum, mig.checksum);
    }
  }
  return { missing };
}

async function runPostgresMigrations(pool: Pool, forceCheck = false): Promise<void> {
  const migrations = loadMigrationFiles();
  // Apply pending forward-only migrations on first connection, including production,
  // so additive releases such as analytics tables do not take the storefront offline
  // while waiting for a manual `npm run db:migrate`. Set SKIP_RUNTIME_MIGRATIONS=true
  // to restore fail-closed pending-migration checks.
  const allowRuntimeDdl = forceCheck || process.env.SKIP_RUNTIME_MIGRATIONS !== "true";

  // Fast-path check verifies both presence AND checksums without acquiring DDL advisory locks
  if (!forceCheck) {
    try {
      const existing = await pool.query<{ version: string; checksum: string | null }>(
        "SELECT version, checksum FROM schema_migrations"
      );
      const applied = new Map(existing.rows.map((r) => [String(r.version), r.checksum]));
      const { missing } = verifyAppliedMigrationChecksums(migrations, applied);
      if (missing.length === 0) {
        return;
      }
      if (!allowRuntimeDdl) {
        throw new PendingMigrationsError(missing);
      }
    } catch (err) {
      if (err instanceof MigrationChecksumMismatchError || err instanceof PendingMigrationsError) {
        throw err;
      }
      if (!allowRuntimeDdl) {
        throw new PendingMigrationsError(migrations.map((m) => m.version));
      }
      // Table may not exist yet in dev/staging — proceed into locked migration path
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize concurrent cold-start / deploy migrations cleanly
    await client.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_ADVISORY_LOCK_ID]);

    // Ensure schema_migrations exists before reading applied versions
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `);
    await client.query(`ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT`);

    const existingRes = await client.query<{ version: string; checksum: string | null }>(
      "SELECT version, checksum FROM schema_migrations"
    );
    const existingMap = new Map(existingRes.rows.map((r) => [String(r.version), r.checksum]));
    verifyAppliedMigrationChecksums(migrations, existingMap);
    const now = new Date().toISOString();

    for (const mig of migrations) {
      if (existingMap.has(mig.version)) {
        const storedChecksum = existingMap.get(mig.version);
        if (!storedChecksum) {
          await client.query(
            "UPDATE schema_migrations SET checksum = $1 WHERE version = $2",
            [mig.checksum, mig.version]
          );
        }
        continue;
      }

      await client.query(mig.sql);
      await client.query(
        `INSERT INTO schema_migrations (version, applied_at, checksum)
         VALUES ($1, $2, $3)
         ON CONFLICT (version) DO UPDATE SET checksum = EXCLUDED.checksum`,
        [mig.version, now, mig.checksum]
      );
    }

    await client.query(
      `INSERT INTO store_settings (
        id, business_name, legal_entity, support_email, store_status,
        checkout_enabled, download_expiry_days, max_downloads,
        refund_revokes_access, replacement_asset_behavior, announcement_banner, updated_at
      ) VALUES ('default', $1, $2, $3, 'open', 1, 30, 10, 1, 'original_version', '', $4)
      ON CONFLICT (id) DO NOTHING`,
      [
        "TailorMade Coloring Book",
        "Tailor Trends LLC",
        "tailormadecoloringbook@gmail.com",
        now,
      ]
    );

    await client.query(
      `INSERT INTO products (
        id, slug, title, subtitle, description, price_cents, currency, status,
        product_type, delivery_type, cover_image, gallery_images_json, preview_images_json,
        digital_asset_id, metadata_json, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, 699, 'usd', 'active', 'one_time', 'digital_download', $6, $7, $8, NULL, $9, $10, $10)
      ON CONFLICT (id) DO NOTHING`,
      [
        INITIAL_PRODUCT_ID,
        INITIAL_PRODUCT_SLUG,
        "Space Explorers: The Great Cosmic Adventure",
        "Digital Printable Coloring & Activity Book",
        "Blast off into a world of astronauts, friendly robots, imaginative planets, and creative space adventures. Download the printable PDF with 40+ printable pages (44 pages total) and print the pages you love at home.",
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
      ]
    );

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function ensurePostgresPool(connectionString?: string): Promise<Pool> {
  const env = getEnv();
  const url = (connectionString || env.DATABASE_URL).trim();
  if (!url) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (!cachedPool || cachedPoolUrl !== url) {
    const isLocal = url.includes("localhost") || url.includes("127.0.0.1");
    cachedPool = new Pool({
      connectionString: url,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 15_000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
    cachedPoolUrl = url;
    migrationPromise = null;
  }

  if (!migrationPromise) {
    migrationPromise = runPostgresMigrations(cachedPool, false).catch((err) => {
      migrationPromise = null;
      throw err;
    });
  }
  await migrationPromise;
  return cachedPool;
}

class PostgresClientWrapper implements DbClient {
  public readonly dialect = "postgres" as const;
  public readonly isPersistent = true;

  constructor(private readonly runner: Pool | PoolClient) {}

  async queryOne<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T | null> {
    const res = await this.runner.query(toPostgresPlaceholders(sql), normalizeParams(params));
    return (res.rows[0] as T) ?? null;
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T[]> {
    const res = await this.runner.query(toPostgresPlaceholders(sql), normalizeParams(params));
    return res.rows as T[];
  }

  async execute(sql: string, params?: DbParam[]): Promise<{ rowCount: number }> {
    const res = await this.runner.query(toPostgresPlaceholders(sql), normalizeParams(params));
    return { rowCount: res.rowCount ?? 0 };
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    if (this.runner instanceof Pool) {
      const client = await this.runner.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(new PostgresClientWrapper(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }
    return fn(this);
  }
}

class SqliteClientWrapper implements DbClient {
  public readonly dialect = "sqlite" as const;
  public readonly isPersistent: boolean;
  private readonly overridePath?: string;

  constructor(overridePath?: string) {
    this.overridePath = overridePath;
    this.isPersistent = !getEnv().isVercel;
  }

  private handle() {
    return getDb(this.overridePath);
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T | null> {
    const row = this.handle().prepare(sql).get(...normalizeParams(params)) as T | undefined;
    return row ?? null;
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T[]> {
    return this.handle().prepare(sql).all(...normalizeParams(params)) as T[];
  }

  async execute(sql: string, params?: DbParam[]): Promise<{ rowCount: number }> {
    const info = this.handle().prepare(sql).run(...normalizeParams(params));
    return { rowCount: Number(info.changes ?? 0) };
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const db = this.handle();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await fn(this);
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }
}

export async function getDbClient(overrideSqlitePath?: string): Promise<DbClient> {
  if (overrideSqlitePath) {
    return new SqliteClientWrapper(overrideSqlitePath);
  }
  const env = getEnv();
  if (isPostgresConfigured(env)) {
    const pool = await ensurePostgresPool(env.DATABASE_URL);
    return new PostgresClientWrapper(pool);
  }
  if (env.APP_ENV === "production") {
    throw new Error("PostgreSQL DATABASE_URL is required in production.");
  }
  return new SqliteClientWrapper();
}

export async function pingDatabase(): Promise<{
  ok: boolean;
  dialect: "postgres" | "sqlite";
  isPersistent: boolean;
  error?: string;
}> {
  try {
    const db = await getDbClient();
    await db.queryOne("SELECT 1 AS ok");
    return { ok: true, dialect: db.dialect, isPersistent: db.isPersistent };
  } catch (err: unknown) {
    return {
      ok: false,
      dialect: isPostgresConfigured() ? "postgres" : "sqlite",
      isPersistent: isPostgresConfigured(),
      error: err instanceof Error ? err.message : "Database ping failed",
    };
  }
}

export async function runMigrationsExplicitly(): Promise<{
  dialect: "postgres" | "sqlite";
  tables: string[];
  migrations?: Array<{ version: string; checksum: string | null }>;
}> {
  const env = getEnv();
  if (isPostgresConfigured(env)) {
    const pool = await ensurePostgresPool(env.DATABASE_URL);
    await runPostgresMigrations(pool, true);
    const res = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    );
    const migRes = await pool.query<{ version: string; checksum: string | null }>(
      "SELECT version, checksum FROM schema_migrations ORDER BY version ASC"
    );
    return {
      dialect: "postgres",
      tables: res.rows.map((r) => String(r.table_name)),
      migrations: migRes.rows,
    };
  }
  const sqlite = getDb();
  const rows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;
  return {
    dialect: "sqlite",
    tables: rows.map((r) => r.name),
  };
}

export async function closeDbClientForTests(): Promise<void> {
  if (cachedPool) {
    await cachedPool.end().catch(() => {});
    cachedPool = null;
    cachedPoolUrl = null;
    migrationPromise = null;
  }
  closeDbForTests();
}
