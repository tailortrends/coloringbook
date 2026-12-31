import fs from "node:fs/promises";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { signSessionValue, verifySignedSessionValue } from "@/lib/crypto";
import {
  FREE_SAMPLE_PDF_FILENAME,
  FREE_SAMPLE_TOKEN_TTL_MS,
} from "@/lib/edition-specs";

export const FREE_SAMPLE_SOURCE = "free_sample";
export const FREE_SAMPLE_ASSET_PATH = path.join(
  process.cwd(),
  "assets/samples",
  FREE_SAMPLE_PDF_FILENAME
);

export function createFreeSampleDownloadToken(leadId: string, now = Date.now()): string {
  const expiresAt = now + FREE_SAMPLE_TOKEN_TTL_MS;
  return signSessionValue(`${leadId}.${expiresAt}`, getEnv().DOWNLOAD_TOKEN_SECRET);
}

export function verifyFreeSampleDownloadToken(
  token: string,
  now = Date.now()
): { leadId: string; expiresAt: number } | null {
  const value = verifySignedSessionValue(token, getEnv().DOWNLOAD_TOKEN_SECRET);
  if (!value) return null;
  const splitAt = value.lastIndexOf(".");
  if (splitAt <= 0) return null;
  const leadId = value.slice(0, splitAt);
  const expiresAt = Number(value.slice(splitAt + 1));
  if (!leadId.startsWith("lead_") || !Number.isFinite(expiresAt) || expiresAt <= now) {
    return null;
  }
  return { leadId, expiresAt };
}

export async function readFreeSamplePdf(): Promise<Buffer> {
  return fs.readFile(FREE_SAMPLE_ASSET_PATH);
}
