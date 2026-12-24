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
import { getEnv, getRuntimeEnvironmentLabel, isS3StorageConfigured } from "@/lib/env";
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
  const settings = getStoreSettings();
  const metrics = getDashboardMetrics(environment);
  const products = listProducts().map((p) => ({
    ...p,
    assets: listDigitalAssetsForProduct(p.id),
  }));
  const recentActivity = listRecentActivity(environment, 15);
  const health = await buildSystemHealthReport();

  return NextResponse.json(
    {
      environment,
      envLabel: getRuntimeEnvironmentLabel(settings.checkoutEnabled),
      appEnv: env.APP_ENV,
      isVercel: env.isVercel,
      stripeMode: env.stripeMode,
      emailProvider: env.EMAIL_PROVIDER,
      storageProvider: isS3StorageConfigured(env) ? "s3" : "local",
      storagePersistent: isS3StorageConfigured(env) || !env.isVercel,
      maxUploadMb: env.MAX_PDF_UPLOAD_MB,
      metrics,
      products,
      recentActivity,
      healthSummary: health.summary,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
