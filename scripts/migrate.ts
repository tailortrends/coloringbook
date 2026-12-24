import { runMigrationsExplicitly, closeDbClientForTests } from "../src/lib/db/client";

async function main() {
  const result = await runMigrationsExplicitly();
  console.log(`Migrations applied cleanly on dialect: ${result.dialect}`);
  console.log(`Tables (${result.tables.length}): ${result.tables.join(", ")}`);
  await closeDbClientForTests();
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
