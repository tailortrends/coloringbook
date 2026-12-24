import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { listOrdersPaginated } from "@/lib/db/repository";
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

  const sortByRaw = url.searchParams.get("sortBy") || "created_at";
  const sortBy = (
    ["created_at", "amount_total", "order_number", "payment_status"].includes(sortByRaw)
      ? sortByRaw
      : "created_at"
  ) as "created_at" | "amount_total" | "order_number" | "payment_status";

  const result = await listOrdersPaginated({
    search: url.searchParams.get("search") || undefined,
    status: url.searchParams.get("status") || undefined,
    fulfillmentStatus: url.searchParams.get("fulfillmentStatus") || undefined,
    dateFrom: url.searchParams.get("dateFrom") || undefined,
    dateTo: url.searchParams.get("dateTo") || undefined,
    environment,
    sortBy,
    sortDir: url.searchParams.get("sortDir") === "asc" ? "asc" : "desc",
    page: Number(url.searchParams.get("page") || 1),
    pageSize: Number(url.searchParams.get("pageSize") || 20),
  });

  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
