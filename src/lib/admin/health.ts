import fs from "node:fs";
import path from "node:path";
import {
  getEnv,
  isPlaceholderValue,
  isPostgresConfigured,
  isS3StorageConfigured,
  isValidScryptHash,
  isVercelBlobConfigured,
} from "@/lib/env";
import { pingDatabase } from "@/lib/db/client";
import {
  getActiveDigitalAssetForProduct,
  getProductBySlug,
  getStoreSettings,
} from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import type { HealthCheckItem } from "@/lib/types";

export async function buildSystemHealthReport(): Promise<{
  checks: HealthCheckItem[];
  summary: {
    localReady: boolean;
    sandboxReady: boolean;
    productReady: boolean;
    emailReady: boolean;
    productionReady: boolean;
    dbDialect: "postgres" | "sqlite";
    storageProvider: string;
    storagePersistent: boolean;
  };
}> {
  const env = getEnv();
  const checks: HealthCheckItem[] = [];

  // 1. Database reachability (distinguishing Persistent Postgres vs Local SQLite)
  const dbPing = await pingDatabase();
  checks.push({
    key: "database",
    label: dbPing.dialect === "postgres" ? "PostgreSQL Database (Persistent)" : "SQLite Database (Local Only)",
    category: "local",
    status: dbPing.ok ? (dbPing.isPersistent ? "connected" : "test_mode") : "unreachable",
    detail: !dbPing.ok
      ? `Database check failed: ${dbPing.error || "unreachable"}`
      : dbPing.dialect === "postgres"
        ? "Connected to managed PostgreSQL (persistent across serverless instances)."
        : env.isVercel
          ? "WARNING: Ephemeral /tmp SQLite on Vercel. Configure DATABASE_URL for persistence."
          : `Local SQLite reachable at ${env.SQLITE_DB_PATH} (development only).`,
  });

  // 2. Application environment & URL
  checks.push({
    key: "app_env",
    label: "Application Environment",
    category: "local",
    status: env.APP_ENV === "production" ? "configured" : "test_mode",
    detail: `APP_ENV=${env.APP_ENV} • PUBLIC_APP_URL=${env.PUBLIC_APP_URL}`,
  });

  // 3. Admin auth secrets
  const hasValidPw = isValidScryptHash(env.ADMIN_PASSWORD_HASH);
  checks.push({
    key: "admin_password_hash",
    label: "Admin Password Hash (scrypt)",
    category: "local",
    status: !env.ADMIN_PASSWORD_HASH
      ? "missing"
      : hasValidPw
        ? "configured"
        : "invalid",
    detail: hasValidPw
      ? "Valid scrypt password hash configured (value hidden)."
      : "Missing or non-scrypt format. Run `npm run admin:set-password` in your terminal.",
  });

  const sessionPlaceholder = isPlaceholderValue(env.ADMIN_SESSION_SECRET);
  checks.push({
    key: "admin_session_secret",
    label: "Admin Session Secret",
    category: "local",
    status: sessionPlaceholder
      ? "placeholder"
      : env.ADMIN_SESSION_SECRET.length >= 32
        ? "configured"
        : "missing",
    detail: sessionPlaceholder
      ? "Placeholder detected — rotate to a random 32+ byte secret."
      : "Configured (value hidden).",
  });

  const dlPlaceholder = isPlaceholderValue(env.DOWNLOAD_TOKEN_SECRET);
  checks.push({
    key: "download_token_secret",
    label: "Download Token Secret",
    category: "local",
    status: dlPlaceholder
      ? "placeholder"
      : env.DOWNLOAD_TOKEN_SECRET.length >= 32
        ? "configured"
        : "missing",
    detail: dlPlaceholder
      ? "Placeholder detected — rotate to a random 32+ byte secret."
      : "Configured (value hidden).",
  });

  // 4. Stripe Sandbox checks
  checks.push({
    key: "stripe_mode",
    label: "Stripe Mode & Server Key",
    category: "stripe_sandbox",
    status:
      env.stripeMode === "test"
        ? "test_mode"
        : env.stripeMode === "live"
          ? "configured"
          : "missing",
    detail:
      env.stripeMode === "test"
        ? "Test/Sandbox key configured (live keys blocked by guard)."
        : env.stripeMode === "live"
          ? "Live Stripe mode active."
          : "STRIPE_SECRET_KEY is missing or placeholder.",
  });

  const hasWhsec =
    Boolean(env.STRIPE_WEBHOOK_SECRET) && !isPlaceholderValue(env.STRIPE_WEBHOOK_SECRET);
  checks.push({
    key: "stripe_webhook_secret",
    label: "Stripe Webhook Secret",
    category: "stripe_sandbox",
    status: hasWhsec ? "configured" : "missing",
    detail: hasWhsec
      ? "Signing secret configured (value hidden). Redirect reconciliation also active."
      : "Missing webhook secret. Use `stripe listen` locally or add secret for webhook verification.",
  });

  // 5. Private storage & Active PDF
  const storage = getPrivateStorage();
  const s3Ready = isS3StorageConfigured(env);
  const blobReady = isVercelBlobConfigured(env);
  const product = dbPing.ok ? await getProductBySlug("space-explorers") : null;
  const activeAsset = product ? await getActiveDigitalAssetForProduct(product.id) : null;
  let assetExists = false;
  if (activeAsset) {
    assetExists = await storage.exists(activeAsset.privateStorageKey).catch(() => false);
  }

  checks.push({
    key: "private_storage",
    label: "Private File Storage",
    category: "digital_product",
    status: blobReady || s3Ready
      ? "configured"
      : env.isVercel
        ? "requires_owner_action"
        : assetExists || fs.existsSync(path.resolve(process.cwd(), env.PRIVATE_STORAGE_DIR))
          ? "connected"
          : "missing",
    detail: blobReady
      ? "Persistent Vercel Private Blob store configured (private access, direct client uploads enabled)."
      : s3Ready
        ? `Persistent S3/R2 bucket configured (${env.S3_BUCKET}). Direct browser uploads enabled.`
        : env.isVercel
          ? "Vercel serverless ephemeral /tmp storage active. Configure private object storage for durable uploads."
          : `Local private storage (${env.PRIVATE_STORAGE_DIR}, outside /public, max ${env.MAX_PDF_UPLOAD_MB} MB).`,
  });

  checks.push({
    key: "active_pdf",
    label: "Active Customer PDF",
    category: "digital_product",
    status: !activeAsset || !assetExists
      ? "missing"
      : activeAsset.isTestEdition
        ? "requires_owner_action"
        : "configured",
    detail: !activeAsset
      ? "No active digital asset attached to product."
      : !assetExists
        ? "Database references an asset file that is missing from private storage."
        : activeAsset.isTestEdition
          ? `TEST EDITION attached (${activeAsset.pageCount} pages, v${activeAsset.version}). Promote the approved commercial PDF before live launch.`
          : `Ready: v${activeAsset.version} (${activeAsset.pageCount} pages, SHA-256 verified).`,
  });

  // 6. Email readiness
  const resendConfigured =
    env.EMAIL_PROVIDER === "resend" &&
    Boolean(env.RESEND_API_KEY) &&
    !isPlaceholderValue(env.RESEND_API_KEY);
  checks.push({
    key: "email_provider",
    label: "Transactional Email Provider",
    category: "email",
    status: resendConfigured ? "configured" : "test_mode",
    detail: resendConfigured
      ? `Resend API configured (from ${env.EMAIL_FROM}).`
      : "Using local simulated delivery (no external emails sent). Configure RESEND_API_KEY and verify domain DNS for real inbox delivery.",
  });

  // 7. Production infrastructure readiness
  const pgConfigured = isPostgresConfigured(env);
  checks.push({
    key: "prod_db",
    label: "Managed Database (PostgreSQL)",
    category: "production_infra",
    status: pgConfigured && dbPing.ok ? "configured" : "requires_owner_action",
    detail: pgConfigured && dbPing.ok
      ? "PostgreSQL DATABASE_URL is connected and migrated."
      : "Provision managed PostgreSQL and set DATABASE_URL before live launch.",
  });

  checks.push({
    key: "prod_storage",
    label: "Persistent Private Object Storage",
    category: "production_infra",
    status: blobReady || s3Ready ? "configured" : "requires_owner_action",
    detail: blobReady
      ? "Vercel Private Blob configured (`access: private`)."
      : s3Ready
        ? `S3/R2 private storage configured (${env.S3_BUCKET}).`
        : "Configure Vercel Private Blob or private R2/S3 before live launch.",
  });

  checks.push({
    key: "email_dns",
    label: "Email Domain DNS (SPF/DKIM/DMARC)",
    category: "production_infra",
    status: "requires_owner_action",
    detail: "Verify SPF, DKIM, and DMARC records on tailormadecoloringbook.com before sending live emails.",
  });

  // 8. Legal & Owner Review
  const settings = dbPing.ok ? await getStoreSettings() : null;
  const legalRoutesExist = ["privacy", "terms", "license", "refunds"].every((r) =>
    fs.existsSync(path.resolve(process.cwd(), `src/app/${r}/page.tsx`))
  );
  checks.push({
    key: "legal_pages",
    label: "Legal & Policy Pages",
    category: "legal_owner",
    status: legalRoutesExist ? "requires_owner_action" : "missing",
    detail: legalRoutesExist
      ? "Legal pages exist (/privacy, /terms, /license, /refunds). Owner and attorney review is still recommended before live sales."
      : "One or more legal route files are missing.",
  });

  checks.push({
    key: "tax_review",
    label: "Sales Tax & Pricing Review",
    category: "legal_owner",
    status: "requires_owner_action",
    detail: `Current price: $${((product?.priceCents ?? 699) / 100).toFixed(2)} USD. Support: ${settings?.supportEmail || env.SUPPORT_EMAIL}. Confirm digital goods tax policy before live launch.`,
  });

  const prodReady =
    env.APP_ENV === "production" &&
    pgConfigured &&
    dbPing.ok &&
    (blobReady || s3Ready) &&
    hasValidPw &&
    !sessionPlaceholder &&
    !dlPlaceholder &&
    resendConfigured &&
    Boolean(activeAsset && assetExists && !activeAsset.isTestEdition) &&
    env.stripeMode === "live";

  return {
    checks,
    summary: {
      localReady: dbPing.ok && hasValidPw && !sessionPlaceholder && !dlPlaceholder,
      sandboxReady: env.stripeMode === "test" && dbPing.ok && assetExists,
      productReady: Boolean(activeAsset && assetExists && !activeAsset.isTestEdition),
      emailReady: resendConfigured,
      productionReady: prodReady,
      dbDialect: dbPing.dialect,
      storageProvider: storage.name,
      storagePersistent: storage.isPersistent,
    },
  };
}
