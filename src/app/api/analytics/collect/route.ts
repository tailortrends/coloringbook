import { NextResponse } from "next/server";
import { z } from "zod";
import { recordStorefrontAnalyticsEvent } from "@/lib/analytics-server";
import { hashIp } from "@/lib/crypto";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const collectSchema = z.object({
  eventType: z.string().min(1).max(40),
  path: z.string().min(1).max(300),
  referrerHost: z.string().max(120).optional().default(""),
  utmSource: z.string().max(80).optional().default(""),
  utmMedium: z.string().max(80).optional().default(""),
  utmCampaign: z.string().max(120).optional().default(""),
  visitorId: z.string().max(80).optional().default(""),
  sessionId: z.string().max(80).optional().default(""),
});

async function readBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return request.json();
  }
  const text = await request.text();
  if (!text) return {};
  return JSON.parse(text);
}

export async function POST(request: Request) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const rl = await checkRateLimit(`analytics:${hashIp(ip) || "local"}`, 80, 60_000);
    if (!rl.allowed) {
      return new NextResponse(null, { status: 204 });
    }

    const parsed = collectSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      return new NextResponse(null, { status: 204 });
    }

    await recordStorefrontAnalyticsEvent({
      ...parsed.data,
      userAgent: request.headers.get("user-agent"),
    });
  } catch {
    // Never fail the visitor experience because analytics storage is unavailable.
  }

  return new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}
