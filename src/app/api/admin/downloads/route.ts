import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getDownloadDiagnostics } from "@/lib/db/repository";
import type { EnvironmentMode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const url = new URL(request.url);
  const envParam = url.searchParams.get("env");
  const environment: EnvironmentMode = envParam === "live" ? "live" : "test";
  return NextResponse.json(await getDownloadDiagnostics(environment), {
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
