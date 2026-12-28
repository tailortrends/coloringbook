import crypto from "node:crypto";
import { getDbClient } from "@/lib/db/client";
import {
  classifyTrafficSource,
  isAnalyticsEventType,
  isIgnoredAnalyticsPath,
  isLikelyBot,
  sanitizeAnalyticsPath,
  sanitizeAnalyticsToken,
  type AnalyticsEventType,
} from "@/lib/analytics";

export interface AnalyticsCollectInput {
  eventType: string;
  path: string;
  referrerHost?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  visitorId?: string;
  sessionId?: string;
  userAgent?: string | null;
}

export interface AnalyticsCountRow {
  label: string;
  count: number;
}

export interface AnalyticsActivityItem {
  id: string;
  eventType: AnalyticsEventType;
  path: string;
  sourceLabel: string;
  utmCampaign: string;
  createdAt: string;
}

export interface AdminAnalyticsSnapshot {
  liveVisitors: number;
  visitsToday: number;
  visitsLast7Days: number;
  visitsLast30Days: number;
  digitalCheckoutClicksToday: number;
  amazonClicksToday: number;
  digitalCheckoutClicksLast7Days: number;
  amazonClicksLast7Days: number;
  topSources: AnalyticsCountRow[];
  topCampaigns: AnalyticsCountRow[];
  recentActivity: AnalyticsActivityItem[];
  generatedAt: string;
}

function hashAnonymousId(value: string): string {
  return crypto.createHash("sha256").update(`tmcb-analytics:${value}`).digest("hex").slice(0, 32);
}

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function startOfUtcDayIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

export async function ensureAnalyticsSchema(): Promise<void> {
  const db = await getDbClient();
  await db.execute(`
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
    )
  `);
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_storefront_analytics_created ON storefront_analytics_events(created_at DESC)"
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_storefront_analytics_type_created ON storefront_analytics_events(event_type, created_at DESC)"
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_storefront_analytics_source_created ON storefront_analytics_events(source_label, created_at DESC)"
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_storefront_analytics_visitor_created ON storefront_analytics_events(visitor_hash, created_at DESC)"
  );
}

export async function recordStorefrontAnalyticsEvent(
  input: AnalyticsCollectInput
): Promise<{ recorded: boolean; reason?: string }> {
  if (!isAnalyticsEventType(input.eventType)) {
    return { recorded: false, reason: "invalid_event" };
  }
  if (isLikelyBot(input.userAgent)) {
    return { recorded: false, reason: "bot" };
  }

  const path = sanitizeAnalyticsPath(input.path);
  if (isIgnoredAnalyticsPath(path)) {
    return { recorded: false, reason: "ignored_path" };
  }

  const visitorId = sanitizeAnalyticsToken(input.visitorId, 80);
  const sessionId = sanitizeAnalyticsToken(input.sessionId, 80);
  if (visitorId.length < 8 || sessionId.length < 8) {
    return { recorded: false, reason: "missing_ids" };
  }

  await ensureAnalyticsSchema();
  const db = await getDbClient();
  const referrerHost = sanitizeAnalyticsToken(input.referrerHost, 120).toLowerCase();
  const utmSource = sanitizeAnalyticsToken(input.utmSource, 80);
  const utmMedium = sanitizeAnalyticsToken(input.utmMedium, 80);
  const utmCampaign = sanitizeAnalyticsToken(input.utmCampaign, 120);

  await db.execute(
    `INSERT INTO storefront_analytics_events (
      id, event_type, path, referrer_host, source_label,
      utm_source, utm_medium, utm_campaign, visitor_hash, session_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      input.eventType,
      path,
      referrerHost,
      classifyTrafficSource({ utmSource, referrerHost }),
      utmSource,
      utmMedium,
      utmCampaign,
      hashAnonymousId(visitorId),
      hashAnonymousId(sessionId),
      new Date().toISOString(),
    ]
  );

  return { recorded: true };
}

async function countDistinctVisitors(sinceIso: string): Promise<number> {
  const db = await getDbClient();
  const row = await db.queryOne<{ count: string | number }>(
    `SELECT COUNT(DISTINCT visitor_hash) AS count
     FROM storefront_analytics_events
     WHERE event_type = 'page_view' AND created_at >= ?`,
    [sinceIso]
  );
  return Number(row?.count ?? 0);
}

async function countEvents(eventType: AnalyticsEventType, sinceIso: string): Promise<number> {
  const db = await getDbClient();
  const row = await db.queryOne<{ count: string | number }>(
    `SELECT COUNT(*) AS count
     FROM storefront_analytics_events
     WHERE event_type = ? AND created_at >= ?`,
    [eventType, sinceIso]
  );
  return Number(row?.count ?? 0);
}

async function topGrouped(column: "source_label" | "utm_campaign", sinceIso: string): Promise<AnalyticsCountRow[]> {
  const db = await getDbClient();
  const emptyFilter = column === "utm_campaign" ? "AND utm_campaign <> ''" : "";
  const rows = await db.queryAll<{ label: string; count: string | number }>(
    `SELECT ${column} AS label, COUNT(*) AS count
     FROM storefront_analytics_events
     WHERE event_type = 'page_view' AND created_at >= ? ${emptyFilter}
     GROUP BY ${column}
     ORDER BY count DESC
     LIMIT 8`,
    [sinceIso]
  );
  return rows.map((row) => ({
    label: String(row.label || (column === "utm_campaign" ? "(none)" : "Direct")),
    count: Number(row.count ?? 0),
  }));
}

export async function getAdminAnalyticsSnapshot(): Promise<AdminAnalyticsSnapshot> {
  await ensureAnalyticsSchema();
  const db = await getDbClient();
  const today = startOfUtcDayIso();
  const last7 = isoDaysAgo(7);
  const last30 = isoDaysAgo(30);
  const liveSince = isoHoursAgo(0.5);

  const recentRows = await db.queryAll<Record<string, unknown>>(
    `SELECT id, event_type, path, source_label, utm_campaign, created_at
     FROM storefront_analytics_events
     ORDER BY created_at DESC
     LIMIT 25`
  );

  return {
    liveVisitors: await countDistinctVisitors(liveSince),
    visitsToday: await countEvents("page_view", today),
    visitsLast7Days: await countEvents("page_view", last7),
    visitsLast30Days: await countEvents("page_view", last30),
    digitalCheckoutClicksToday: await countEvents("digital_checkout_click", today),
    amazonClicksToday: await countEvents("amazon_paperback_click", today),
    digitalCheckoutClicksLast7Days: await countEvents("digital_checkout_click", last7),
    amazonClicksLast7Days: await countEvents("amazon_paperback_click", last7),
    topSources: await topGrouped("source_label", last7),
    topCampaigns: await topGrouped("utm_campaign", last7),
    recentActivity: recentRows.map((row) => ({
      id: String(row.id),
      eventType: String(row.event_type) as AnalyticsEventType,
      path: String(row.path),
      sourceLabel: String(row.source_label || "Direct"),
      utmCampaign: String(row.utm_campaign || ""),
      createdAt: String(row.created_at),
    })),
    generatedAt: new Date().toISOString(),
  };
}
