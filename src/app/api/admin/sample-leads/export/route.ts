import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { freeSampleLeadsToCsv, listFreeSampleLeads } from "@/lib/db/free-sample-leads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const leads = await listFreeSampleLeads(1000);
  return new NextResponse(freeSampleLeadsToCsv(leads), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="free-sample-leads.csv"',
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
