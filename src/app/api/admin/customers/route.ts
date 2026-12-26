import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { listCustomers } from "@/lib/db/repository";
import type { EnvironmentMode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const url = new URL(request.url);
  const envParam = url.searchParams.get("env");
  const environment: EnvironmentMode | undefined =
    envParam === "test" || envParam === "live" ? envParam : undefined;

  const customers = await listCustomers({
    search: url.searchParams.get("search") || undefined,
    environment,
  });

  return NextResponse.json(
    { customers },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
