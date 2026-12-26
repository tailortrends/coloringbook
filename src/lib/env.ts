import { z } from "zod";

export const HARD_MAX_PDF_UPLOAD_MB = 60;

const envSchema = z.object({
  APP_ENV: z.enum(["development", "staging", "production", "test"]).default("development"),
  PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  ALLOW_LIVE_STRIPE: z.enum(["true", "false"]).default("false"),
  STRIPE_SECRET_KEY: z.string().default(""),
  STRIPE_PUBLISHABLE_KEY: z.string().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().default(""),
  STRIPE_PRODUCT_ID: z.string().default(""),
  STRIPE_PRICE_ID: z.string().default(""),
  DATABASE_URL: z.string().default(""),
  SQLITE_DB_PATH: z.string().default(".data/store.sqlite"),
  PRIVATE_STORAGE_PROVIDER: z.enum(["local", "s3", "vercel_blob"]).default("local"),
  PRIVATE_STORAGE_DIR: z.string().default(".private-storage"),
  S3_BUCKET: z.string().default(""),
  S3_REGION: z.string().default("auto"),
  S3_ENDPOINT: z.string().default(""),
  S3_ACCESS_KEY_ID: z.string().default(""),
  S3_SECRET_ACCESS_KEY: z.string().default(""),
  S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).default("true"),
  BLOB_READ_WRITE_TOKEN: z.string().default(""),
  MAX_PDF_UPLOAD_MB: z.coerce
    .number()
    .int()
    .min(1)
    .transform((n) => Math.min(n, HARD_MAX_PDF_UPLOAD_MB))
    .default(HARD_MAX_PDF_UPLOAD_MB),
  EMAIL_PROVIDER: z.enum(["local", "resend"]).default("local"),
  RESEND_API_KEY: z.string().default(""),
  EMAIL_FROM: z.string().default("TailorMade Coloring Book <orders@tailormadecoloringbook.com>"),
  SUPPORT_EMAIL: z.string().email().default("tailormadecoloringbook@gmail.com"),
  OWNER_NOTIFICATION_EMAIL: z.string().default("tailormadecoloringbook@gmail.com"),
  DOWNLOAD_TOKEN_SECRET: z.string().default("dev-only-download-secret-change-in-production"),
  ADMIN_SESSION_SECRET: z.string().default("dev-only-admin-session-secret-change-in-production"),
  ADMIN_EMAIL: z.string().email().default("tailormadecoloringbook@gmail.com"),
  ADMIN_PASSWORD_HASH: z.string().default(""),
  ANALYTICS_ENABLED: z.enum(["true", "false"]).default("false"),
});

export type AppEnv = z.infer<typeof envSchema> & {
  stripeMode: "test" | "live" | "unconfigured";
  isVercel: boolean;
  vercelEnv: string | null;
};

export class LiveStripeGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveStripeGuardError";
  }
}

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

export function isNextBuildPhase(): boolean {
  const phase = process.env.NEXT_PHASE || "";
  return phase === "phase-production-build" || phase === "phase-export";
}

export function getBuildSafePublicAppUrl(): string {
  const inferred =
    process.env.PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
  return inferred.replace(/\/+$/, "");
}

export function isBuildSafeStagingOrPreview(): boolean {
  const vercelEnv = process.env.VERCEL_ENV || null;
  const appEnv =
    process.env.APP_ENV ||
    (vercelEnv === "production"
      ? "production"
      : vercelEnv === "preview"
        ? "staging"
        : process.env.NODE_ENV === "test"
          ? "test"
          : "development");
  return appEnv !== "production" || vercelEnv === "preview";
}

export function isPublicR2DevHost(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    return host === "r2.dev" || host.endsWith(".r2.dev");
  } catch {
    return false;
  }
}

export function isPlaceholderValue(value: string): boolean {
  const v = (value || "").trim().toLowerCase();
  if (!v) return false;
  return (
    v.includes("replace-with") ||
    v.includes("replace_me") ||
    v.includes("dev-only-") ||
    v.includes("changeme") ||
    v === "placeholder"
  );
}

export function isValidScryptHash(value: string): boolean {
  const v = (value || "").trim();
  if (!v.startsWith("scrypt:")) return false;
  const parts = v.split(":");
  if (parts.length !== 3) return false;
  const [, salt, derived] = parts;
  return (
    /^[a-f0-9]+$/i.test(salt) &&
    salt.length >= 16 &&
    /^[a-f0-9]+$/i.test(derived) &&
    derived.length >= 64
  );
}

export function getEnv(): AppEnv {
  const isVercel = process.env.VERCEL === "1";
  const vercelEnv = process.env.VERCEL_ENV || null;
  const inferredUrl =
    process.env.PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

  const parsed = envSchema.safeParse({
    APP_ENV:
      process.env.APP_ENV ||
      (vercelEnv === "production"
        ? "production"
        : vercelEnv === "preview"
          ? "staging"
          : process.env.NODE_ENV === "test"
            ? "test"
            : "development"),
    PUBLIC_APP_URL: inferredUrl,
    ALLOW_LIVE_STRIPE: process.env.ALLOW_LIVE_STRIPE || "false",
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "",
    STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY || "",
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "",
    STRIPE_PRODUCT_ID: process.env.STRIPE_PRODUCT_ID || "",
    STRIPE_PRICE_ID: process.env.STRIPE_PRICE_ID || "",
    DATABASE_URL: process.env.DATABASE_URL || "",
    SQLITE_DB_PATH: process.env.SQLITE_DB_PATH || ".data/store.sqlite",
    PRIVATE_STORAGE_PROVIDER: process.env.PRIVATE_STORAGE_PROVIDER || "local",
    PRIVATE_STORAGE_DIR: process.env.PRIVATE_STORAGE_DIR || ".private-storage",
    S3_BUCKET: process.env.S3_BUCKET || "",
    S3_REGION: process.env.S3_REGION || "auto",
    S3_ENDPOINT: process.env.S3_ENDPOINT || "",
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID || "",
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY || "",
    S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE || "true",
    BLOB_READ_WRITE_TOKEN: process.env.BLOB_READ_WRITE_TOKEN || "",
    MAX_PDF_UPLOAD_MB: process.env.MAX_PDF_UPLOAD_MB || "60",
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER || (process.env.RESEND_API_KEY ? "resend" : "local"),
    RESEND_API_KEY: process.env.RESEND_API_KEY || "",
    EMAIL_FROM: process.env.EMAIL_FROM || "TailorMade Coloring Book <orders@tailormadecoloringbook.com>",
    SUPPORT_EMAIL: process.env.SUPPORT_EMAIL || "tailormadecoloringbook@gmail.com",
    OWNER_NOTIFICATION_EMAIL: process.env.OWNER_NOTIFICATION_EMAIL || "tailormadecoloringbook@gmail.com",
    DOWNLOAD_TOKEN_SECRET:
      process.env.DOWNLOAD_TOKEN_SECRET || "dev-only-download-secret-change-in-production",
    ADMIN_SESSION_SECRET:
      process.env.ADMIN_SESSION_SECRET || "dev-only-admin-session-secret-change-in-production",
    ADMIN_EMAIL: process.env.ADMIN_EMAIL || "tailormadecoloringbook@gmail.com",
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH || "",
    ANALYTICS_ENABLED: process.env.ANALYTICS_ENABLED || "false",
  });

  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }

  const data = parsed.data;
  const trimmedKey = data.STRIPE_SECRET_KEY.trim();
  const trimmedPubKey = data.STRIPE_PUBLISHABLE_KEY.trim();
  const isLiveKey = trimmedKey.startsWith("sk_live_") || trimmedKey.startsWith("rk_live_");
  const isTestKey = trimmedKey.startsWith("sk_test_") || trimmedKey.startsWith("rk_test_");
  const isLivePubKey = trimmedPubKey.startsWith("pk_live_");
  const isTestPubKey = trimmedPubKey.startsWith("pk_test_");
  const liveAllowed = data.APP_ENV === "production" && data.ALLOW_LIVE_STRIPE === "true";

  if ((isLiveKey || isLivePubKey) && !liveAllowed) {
    throw new LiveStripeGuardError(
      "Refusing to initialize Stripe with a LIVE key outside authorized production mode. Set APP_ENV=production and ALLOW_LIVE_STRIPE=true only when explicitly approved."
    );
  }

  if (liveAllowed && (isTestKey || isTestPubKey)) {
    throw new ConfigValidationError(
      "Refusing to run production with ALLOW_LIVE_STRIPE=true using TEST Stripe credentials."
    );
  }

  if (isLiveKey && isTestPubKey) {
    throw new ConfigValidationError(
      "Incompatible Stripe credentials: live secret key cannot be paired with a test publishable key."
    );
  }

  if (isTestKey && isLivePubKey) {
    throw new ConfigValidationError(
      "Incompatible Stripe credentials: test secret key cannot be paired with a live publishable key."
    );
  }

  const envObj: AppEnv = {
    ...data,
    PUBLIC_APP_URL: data.PUBLIC_APP_URL.replace(/\/+$/, ""),
    stripeMode: isLiveKey ? "live" : isTestKey ? "test" : "unconfigured",
    isVercel,
    vercelEnv,
  };

  // Build-time evaluation (including APP_ENV=production in apphosting.yaml) must not
  // require runtime-only secrets. Full fail-closed checks still run at server runtime.
  if (data.APP_ENV === "production" && !isNextBuildPhase()) {
    assertProductionRuntimeConfig(envObj);
  }

  return envObj;
}

export function assertProductionRuntimeConfig(env: AppEnv): void {
  if (isPlaceholderValue(env.DOWNLOAD_TOKEN_SECRET) || env.DOWNLOAD_TOKEN_SECRET.length < 32) {
    throw new ConfigValidationError(
      "DOWNLOAD_TOKEN_SECRET must be a strong non-placeholder secret (32+ chars) in production."
    );
  }
  if (isPlaceholderValue(env.ADMIN_SESSION_SECRET) || env.ADMIN_SESSION_SECRET.length < 32) {
    throw new ConfigValidationError(
      "ADMIN_SESSION_SECRET must be a strong non-placeholder secret (32+ chars) in production."
    );
  }
  if (!isPostgresConfigured(env)) {
    throw new ConfigValidationError(
      "DATABASE_URL (PostgreSQL) is required in production. SQLite fallback is disabled in production."
    );
  }
  if (env.PRIVATE_STORAGE_PROVIDER === "local") {
    throw new ConfigValidationError(
      "Persistent private object storage (s3 or vercel_blob) is required in production."
    );
  }
  if (env.PRIVATE_STORAGE_PROVIDER === "s3" && !isS3StorageConfigured(env)) {
    throw new ConfigValidationError(
      "PRIVATE_STORAGE_PROVIDER=s3 requires a private S3/R2 bucket, HTTPS endpoint, and valid access credentials. Refusing to fall back to local disk storage."
    );
  }
  if (env.PRIVATE_STORAGE_PROVIDER === "vercel_blob" && !isVercelBlobConfigured(env)) {
    throw new ConfigValidationError(
      "PRIVATE_STORAGE_PROVIDER=vercel_blob requires a valid BLOB_READ_WRITE_TOKEN. Refusing to fall back to local disk storage."
    );
  }
}

export function getPublicAppUrl(): string {
  if (isNextBuildPhase()) {
    return getBuildSafePublicAppUrl();
  }
  return getEnv().PUBLIC_APP_URL;
}

export function isPostgresConfigured(env?: AppEnv): boolean {
  const e = env || getEnv();
  const url = e.DATABASE_URL.trim().toLowerCase();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

export function isStagingOrPreview(env?: AppEnv): boolean {
  if (!env && isNextBuildPhase()) {
    return isBuildSafeStagingOrPreview();
  }
  const e = env || getEnv();
  return e.APP_ENV !== "production" || e.vercelEnv === "preview";
}

/** Production customer fulfillment, excluding Vercel preview deployments. */
export function isCustomerFacingProduction(env?: AppEnv): boolean {
  if (!env && isNextBuildPhase()) {
    return false;
  }
  const e = env || getEnv();
  return e.stripeMode === "live" || (e.APP_ENV === "production" && e.vercelEnv !== "preview");
}

export function isTestEditionBlockedForCustomers(
  isTestEdition: boolean,
  env?: AppEnv
): boolean {
  return Boolean(isTestEdition) && isCustomerFacingProduction(env);
}

export function getRuntimeEnvironmentLabel(checkoutEnabled = true): string {
  const env = getEnv();
  if (env.APP_ENV === "production") {
    if (!checkoutEnabled || env.stripeMode === "unconfigured") {
      return "PRODUCTION — CHECKOUT DISABLED";
    }
    return env.stripeMode === "live"
      ? "PRODUCTION — LIVE PAYMENTS ENABLED"
      : "PRODUCTION — TEST MODE";
  }
  if (env.APP_ENV === "staging" || env.vercelEnv === "preview") {
    return "PREVIEW / STAGING";
  }
  return "LOCAL DEVELOPMENT";
}

export function isS3StorageConfigured(env?: AppEnv): boolean {
  const e = env || getEnv();
  const endpoint = e.S3_ENDPOINT.trim();
  return Boolean(
    e.PRIVATE_STORAGE_PROVIDER === "s3" &&
      e.S3_BUCKET.trim() &&
      endpoint &&
      !isPublicR2DevHost(endpoint) &&
      e.S3_ACCESS_KEY_ID.trim() &&
      e.S3_SECRET_ACCESS_KEY.trim() &&
      !isPlaceholderValue(e.S3_ACCESS_KEY_ID) &&
      !isPlaceholderValue(e.S3_SECRET_ACCESS_KEY) &&
      !isPlaceholderValue(e.S3_BUCKET) &&
      !isPlaceholderValue(endpoint)
  );
}

export function isVercelBlobConfigured(env?: AppEnv): boolean {
  const e = env || getEnv();
  return Boolean(
    e.PRIVATE_STORAGE_PROVIDER === "vercel_blob" &&
      e.BLOB_READ_WRITE_TOKEN.trim() &&
      !isPlaceholderValue(e.BLOB_READ_WRITE_TOKEN)
  );
}
