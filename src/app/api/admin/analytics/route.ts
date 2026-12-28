import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getAdminAnalyticsSnapshot } from "@/lib/analytics-server";
import { DEFAULT_GA_MEASUREMENT_ID, getGaMeasurementId, GA_ADMIN_URL } from "@/lib/analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const snapshot = await getAdminAnalyticsSnapshot();
  return NextResponse.json(
    {
      ...snapshot,
      gaMeasurementId: getGaMeasurementId() || DEFAULT_GA_MEASUREMENT_ID,
      gaAdminUrl: GA_ADMIN_URL,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
