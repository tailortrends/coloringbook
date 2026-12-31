import crypto from "node:crypto";
import { getDbClient } from "@/lib/db/client";
import { FREE_SAMPLE_SOURCE } from "@/lib/free-sample";

export interface FreeSampleLeadRecord {
  id: string;
  email: string;
  marketingOptIn: boolean;
  source: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  referrerHost: string;
  createdAt: string;
  updatedAt: string;
  lastRequestedAt: string;
}

interface LeadRow {
  id: string;
  email: string;
  marketing_opt_in: number | boolean;
  source: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  referrer_host: string;
  created_at: string;
  updated_at: string;
  last_requested_at: string;
}

function mapLead(row: LeadRow): FreeSampleLeadRecord {
  return {
    id: row.id,
    email: row.email,
    marketingOptIn: Boolean(row.marketing_opt_in),
    source: row.source,
    utmSource: row.utm_source,
    utmMedium: row.utm_medium,
    utmCampaign: row.utm_campaign,
    referrerHost: row.referrer_host,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRequestedAt: row.last_requested_at,
  };
}

export async function upsertFreeSampleLead(input: {
  email: string;
  marketingOptIn: boolean;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  referrerHost?: string;
}): Promise<FreeSampleLeadRecord> {
  const db = await getDbClient();
  const email = input.email.trim().toLowerCase();
  const now = new Date().toISOString();
  const existing = await db.queryOne<LeadRow>(
    "SELECT * FROM free_sample_leads WHERE email = ?",
    [email]
  );

  if (existing) {
    const marketingOptIn = existing.marketing_opt_in || input.marketingOptIn ? 1 : 0;
    await db.execute(
      `UPDATE free_sample_leads
       SET marketing_opt_in = ?,
           utm_source = CASE WHEN ? <> '' THEN ? ELSE utm_source END,
           utm_medium = CASE WHEN ? <> '' THEN ? ELSE utm_medium END,
           utm_campaign = CASE WHEN ? <> '' THEN ? ELSE utm_campaign END,
           referrer_host = CASE WHEN ? <> '' THEN ? ELSE referrer_host END,
           updated_at = ?,
           last_requested_at = ?
       WHERE id = ?`,
      [
        marketingOptIn,
        input.utmSource || "",
        input.utmSource || "",
        input.utmMedium || "",
        input.utmMedium || "",
        input.utmCampaign || "",
        input.utmCampaign || "",
        input.referrerHost || "",
        input.referrerHost || "",
        now,
        now,
        existing.id,
      ]
    );
    const updated = await db.queryOne<LeadRow>("SELECT * FROM free_sample_leads WHERE id = ?", [
      existing.id,
    ]);
    return mapLead(updated!);
  }

  const id = `lead_${crypto.randomUUID()}`;
  await db.execute(
    `INSERT INTO free_sample_leads (
      id, email, marketing_opt_in, source, utm_source, utm_medium, utm_campaign,
      referrer_host, created_at, updated_at, last_requested_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      email,
      input.marketingOptIn ? 1 : 0,
      FREE_SAMPLE_SOURCE,
      input.utmSource || "",
      input.utmMedium || "",
      input.utmCampaign || "",
      input.referrerHost || "",
      now,
      now,
      now,
    ]
  );
  const created = await db.queryOne<LeadRow>("SELECT * FROM free_sample_leads WHERE id = ?", [id]);
  return mapLead(created!);
}

export async function getFreeSampleLeadById(id: string): Promise<FreeSampleLeadRecord | null> {
  const db = await getDbClient();
  const row = await db.queryOne<LeadRow>("SELECT * FROM free_sample_leads WHERE id = ?", [id]);
  return row ? mapLead(row) : null;
}

export async function listFreeSampleLeads(limit = 200): Promise<FreeSampleLeadRecord[]> {
  const db = await getDbClient();
  const rows = await db.queryAll<LeadRow>(
    "SELECT * FROM free_sample_leads ORDER BY created_at DESC LIMIT ?",
    [Math.min(Math.max(limit, 1), 1000)]
  );
  return rows.map(mapLead);
}

export function freeSampleLeadsToCsv(leads: FreeSampleLeadRecord[]): string {
  const header = [
    "email",
    "marketing_opt_in",
    "source",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "referrer_host",
    "created_at",
    "last_requested_at",
  ];
  const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const lines = [
    header.join(","),
    ...leads.map((lead) =>
      [
        lead.email,
        lead.marketingOptIn ? "true" : "false",
        lead.source,
        lead.utmSource,
        lead.utmMedium,
        lead.utmCampaign,
        lead.referrerHost,
        lead.createdAt,
        lead.lastRequestedAt,
      ]
        .map((value) => escape(String(value)))
        .join(",")
    ),
  ];
  return `${lines.join("\n")}\n`;
}
