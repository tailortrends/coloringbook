import { closeDbClientForTests, getDbClient } from "../src/lib/db/client";
import { getEnv } from "../src/lib/env";
import { getPrivateStorage } from "../src/lib/storage/private-storage";

const GRACE_MINUTES = 60;

async function main() {
  const env = getEnv();
  if (env.APP_ENV === "production") {
    console.error("REFUSING to run orphan cleanup against APP_ENV=production.");
    process.exit(1);
  }

  const execute = process.argv.includes("--execute");
  const db = await getDbClient();
  const storage = getPrivateStorage();
  const cutoffIso = new Date(Date.now() - GRACE_MINUTES * 60 * 1000).toISOString();

  const registeredRows = await db.queryAll<{ private_storage_key: string }>(
    "SELECT private_storage_key FROM digital_assets"
  );
  const protectedKeys = new Set(registeredRows.map((r) => r.private_storage_key));

  const candidateIntents = await db.queryAll<{
    id: string;
    storage_key: string;
    status: string;
    expires_at: string;
    updated_at: string;
  }>(
    `SELECT id, storage_key, status, expires_at, updated_at
     FROM upload_intents
     WHERE (
       (status = 'pending' AND expires_at < ?)
       OR (status = 'failed' AND updated_at < ?)
       OR (status = 'processing' AND COALESCE(claimed_at, updated_at) < ?)
       OR (status = 'expired' AND updated_at < ?)
     )`,
    [cutoffIso, cutoffIso, cutoffIso, cutoffIso]
  );

  let eligible = 0;
  let skippedProtected = 0;
  let deleted = 0;
  let errors = 0;

  for (const intent of candidateIntents) {
    if (protectedKeys.has(intent.storage_key)) {
      skippedProtected += 1;
      continue;
    }
    eligible += 1;
    if (!execute) {
      console.log(`[DRY-RUN] Would expire & delete orphan: intent=${intent.id} status=${intent.status} key=${intent.storage_key}`);
      continue;
    }
    try {
      await storage.delete(intent.storage_key);
      await db.execute(
        "UPDATE upload_intents SET status = 'expired', failure_reason = COALESCE(failure_reason, 'orphan_cleaned'), updated_at = ? WHERE id = ? AND status != 'completed'",
        [new Date().toISOString(), intent.id]
      );
      deleted += 1;
      console.log(`[DELETED] intent=${intent.id} key=${intent.storage_key}`);
    } catch (err: unknown) {
      errors += 1;
      console.warn(`[ERROR] intent=${intent.id}:`, err instanceof Error ? err.message : err);
    }
  }

  console.log(
    JSON.stringify({
      mode: execute ? "execute" : "dry-run",
      appEnv: env.APP_ENV,
      graceMinutes: GRACE_MINUTES,
      scanned: candidateIntents.length,
      eligible,
      skippedProtected,
      deleted,
      errors,
    })
  );

  await closeDbClientForTests();
}

main().catch((err) => {
  console.error("Cleanup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
