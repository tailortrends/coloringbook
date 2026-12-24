import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { buildSystemHealthReport } from "@/lib/admin/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const report = await buildSystemHealthReport();
  return NextResponse.json(report, {
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
