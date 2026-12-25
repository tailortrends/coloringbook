import { closeDbClientForTests, getDbClient } from "../src/lib/db/client";
import {
  enqueueStorageDeletion,
  isStorageKeyProtected,
  listPendingStorageDeletions,
  markStorageDeletionResult,
} from "../src/lib/db/repository";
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
  const nowIso = new Date().toISOString();
  const cutoffIso = new Date(Date.now() - GRACE_MINUTES * 60 * 1000).toISOString();

  const candidateIntents = await db.queryAll<{
    id: string;
    storage_provider: string;
    storage_key: string;
    status: string;
    expires_at: string;
    updated_at: string;
  }>(
    `SELECT id, storage_provider, storage_key, status, expires_at, updated_at
     FROM upload_intents
     WHERE (
       (status = 'pending' AND expires_at < ?)
       OR (status = 'failed' AND updated_at < ?)
       OR (status = 'processing' AND COALESCE(lease_expires_at, claimed_at, updated_at) < ?)
       OR (status = 'expired' AND updated_at < ?)
     )`,
    [cutoffIso, cutoffIso, cutoffIso, cutoffIso]
  );

  let eligible = 0;
  let skippedProtected = 0;
  let deleted = 0;
  let errors = 0;

  for (const intent of candidateIntents) {
    if (await isStorageKeyProtected(intent.storage_key)) {
      skippedProtected += 1;
      continue;
    }
    eligible += 1;
    if (!execute) {
      console.log(`[DRY-RUN] Would expire & enqueue deletion: intent=${intent.id} status=${intent.status} key=${intent.storage_key}`);
      continue;
    }
    try {
      await enqueueStorageDeletion({
        storageProvider: intent.storage_provider,
        storageKey: intent.storage_key,
        reason: `orphan_intent:${intent.id}:${intent.status}`,
      });
      await db.execute(
        `UPDATE upload_intents
         SET status = 'expired',
             lease_token = NULL,
             lease_expires_at = NULL,
             failure_reason = COALESCE(failure_reason, 'orphan_cleaned'),
             updated_at = ?
         WHERE id = ? AND status != 'completed'`,
        [nowIso, intent.id]
      );
    } catch (err: unknown) {
      errors += 1;
      console.warn(`[ERROR] enqueue intent=${intent.id}:`, err instanceof Error ? err.message : err);
    }
  }

  // Process durable storage_deletions queue with live protection check before every delete
  const pendingDeletes = await listPendingStorageDeletions(100);
  for (const item of pendingDeletes) {
    if (await isStorageKeyProtected(item.storageKey)) {
      skippedProtected += 1;
      if (execute) {
        await markStorageDeletionResult({ id: item.id, status: "skipped_registered" });
      }
      continue;
    }
    if (!execute) {
      console.log(`[DRY-RUN] Would execute queued deletion: id=${item.id} key=${item.storageKey}`);
      continue;
    }
    try {
      await storage.delete(item.storageKey);
      await markStorageDeletionResult({ id: item.id, status: "completed" });
      deleted += 1;
      console.log(`[DELETED] id=${item.id} key=${item.storageKey}`);
    } catch (err: unknown) {
      errors += 1;
      await markStorageDeletionResult({
        id: item.id,
        status: "failed",
        error: err instanceof Error ? err.message : "Delete failed",
      }).catch(() => {});
      console.warn(`[ERROR] delete id=${item.id}:`, err instanceof Error ? err.message : err);
    }
  }

  console.log(
    JSON.stringify({
      mode: execute ? "execute" : "dry-run",
      appEnv: env.APP_ENV,
      graceMinutes: GRACE_MINUTES,
      scanned: candidateIntents.length,
      queuedPendingDeletes: pendingDeletes.length,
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
