import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { listFreeSampleLeads } from "@/lib/db/free-sample-leads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const leads = await listFreeSampleLeads(500);
  return NextResponse.json(
    { leads, total: leads.length },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
