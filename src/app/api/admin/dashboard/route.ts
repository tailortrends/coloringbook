import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  getDashboardMetrics,
  getStoreSettings,
  listDigitalAssetsForProduct,
  listProducts,
  listRecentActivity,
} from "@/lib/db/repository";
import { buildSystemHealthReport } from "@/lib/admin/health";
import {
  getEnv,
  getRuntimeEnvironmentLabel,
  isPostgresConfigured,
  isS3StorageConfigured,
  isVercelBlobConfigured,
} from "@/lib/env";
import type { EnvironmentMode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const url = new URL(request.url);
  const envParam = url.searchParams.get("env");
  const environment: EnvironmentMode = envParam === "live" ? "live" : "test";
  const env = getEnv();
  const settings = await getStoreSettings();
  const metrics = await getDashboardMetrics(environment);
  const rawProducts = await listProducts();
  const products = await Promise.all(
    rawProducts.map(async (p) => ({
      ...p,
      assets: await listDigitalAssetsForProduct(p.id),
    }))
  );
  const recentActivity = await listRecentActivity(environment, 15);
  const health = await buildSystemHealthReport();
  const storageProvider = isVercelBlobConfigured(env)
    ? "vercel_blob"
    : isS3StorageConfigured(env)
      ? "s3"
      : "local";

  return NextResponse.json(
    {
      environment,
      envLabel: getRuntimeEnvironmentLabel(settings.checkoutEnabled),
      appEnv: env.APP_ENV,
      isVercel: env.isVercel,
      dbDialect: isPostgresConfigured(env) ? "postgres" : "sqlite",
      dbPersistent: isPostgresConfigured(env) || !env.isVercel,
      stripeMode: env.stripeMode,
      emailProvider: env.EMAIL_PROVIDER,
      storageProvider,
      storagePersistent: storageProvider !== "local" || !env.isVercel,
      maxUploadMb: env.MAX_PDF_UPLOAD_MB,
      metrics,
      products,
      recentActivity,
      healthSummary: health.summary,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
