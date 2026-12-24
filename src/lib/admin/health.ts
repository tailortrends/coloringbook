import fs from "node:fs";
import path from "node:path";
import { getEnv, isPlaceholderValue, isS3StorageConfigured, isValidScryptHash } from "@/lib/env";
import { getDb } from "@/lib/db/schema";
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
  };
}> {
  const env = getEnv();
  const checks: HealthCheckItem[] = [];

  // 1. Database reachability
  let dbOk = false;
  try {
    const row = getDb().prepare("SELECT 1 AS ok").get() as { ok: number };
    dbOk = row?.ok === 1;
  } catch {
    dbOk = false;
  }
  checks.push({
    key: "database",
    label: "SQLite Database",
    category: "local",
    status: dbOk ? "connected" : "unreachable",
    detail: dbOk
      ? `Reachable at ${env.SQLITE_DB_PATH}`
      : "Database query failed.",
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
  const product = getProductBySlug("space-explorers");
  const activeAsset = product ? getActiveDigitalAssetForProduct(product.id) : null;
  let assetExists = false;
  if (activeAsset) {
    assetExists = await storage.exists(activeAsset.privateStorageKey).catch(() => false);
  }

  checks.push({
    key: "private_storage",
    label: "Private File Storage",
    category: "digital_product",
    status: s3Ready
      ? "configured"
      : env.isVercel
        ? "requires_owner_action"
        : assetExists || fs.existsSync(path.resolve(process.cwd(), env.PRIVATE_STORAGE_DIR))
          ? "connected"
          : "missing",
    detail: s3Ready
      ? `Persistent S3/R2 bucket configured (${env.S3_BUCKET}). Direct browser uploads enabled.`
      : env.isVercel
        ? "Vercel serverless ephemeral /tmp storage active. Configure S3/R2 for durable uploads (>4.5 MB)."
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
          ? `TEST EDITION attached (${activeAsset.pageCount} pages, v${activeAsset.version}). Upload the final customer PDF before live launch.`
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
      : "Using local .local-outbox/ simulation. Configure RESEND_API_KEY for real inbox delivery.",
  });

  // 7. Production infrastructure blockers
  checks.push({
    key: "prod_db",
    label: "Production Managed Database (Postgres)",
    category: "production_infra",
    status: process.env.DATABASE_URL ? "configured" : "requires_owner_action",
    detail: process.env.DATABASE_URL
      ? "DATABASE_URL is set."
      : "Local SQLite does not persist on Vercel Serverless. Provision Postgres before live launch.",
  });

  checks.push({
    key: "prod_storage",
    label: "Production Private Object Storage (R2/S3)",
    category: "production_infra",
    status: s3Ready ? "configured" : "requires_owner_action",
    detail: s3Ready
      ? `S3/R2 private storage configured (${env.S3_BUCKET}).`
      : "Local .private-storage/ is ephemeral on serverless hosting. Configure private R2/S3 before live launch.",
  });

  checks.push({
    key: "email_dns",
    label: "Email Domain DNS (SPF/DKIM/DMARC)",
    category: "production_infra",
    status: "requires_owner_action",
    detail: "Verify SPF, DKIM, and DMARC records on tailormadecoloringbook.com before sending live emails.",
  });

  // 8. Legal & Owner Review
  const settings = getStoreSettings();
  const legalRoutesExist = ["privacy", "terms", "license", "refunds"].every((r) =>
    fs.existsSync(path.resolve(process.cwd(), `src/app/${r}/page.tsx`))
  );
  checks.push({
    key: "legal_pages",
    label: "Legal & Policy Pages",
    category: "legal_owner",
    status: legalRoutesExist ? "requires_owner_action" : "missing",
    detail: legalRoutesExist
      ? "Draft pages exist (/privacy, /terms, /license, /refunds) — pending owner & legal approval."
      : "One or more legal route files are missing.",
  });

  checks.push({
    key: "tax_review",
    label: "Sales Tax & Pricing Review",
    category: "legal_owner",
    status: "requires_owner_action",
    detail: `Current price: $${((product?.priceCents ?? 699) / 100).toFixed(2)} USD. Support: ${settings.supportEmail}. Confirm digital goods tax policy before live launch.`,
  });

  return {
    checks,
    summary: {
      localReady: dbOk && hasValidPw && !sessionPlaceholder && !dlPlaceholder,
      sandboxReady: env.stripeMode === "test" && dbOk && assetExists,
      productReady: Boolean(activeAsset && assetExists && !activeAsset.isTestEdition),
      emailReady: resendConfigured,
      productionReady: false,
    },
  };
}
