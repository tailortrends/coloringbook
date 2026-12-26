import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { getStoreSettings, updateStoreSettings } from "@/lib/db/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const settingsSchema = z.object({
  businessName: z.string().min(1).max(120).optional(),
  legalEntity: z.string().min(1).max(120).optional(),
  supportEmail: z.string().email().max(160).optional(),
  storeStatus: z.enum(["open", "maintenance"]).optional(),
  checkoutEnabled: z.boolean().optional(),
  downloadExpiryDays: z.number().int().min(1).max(3650).optional(),
  maxDownloads: z.number().int().min(1).max(500).optional(),
  refundRevokesAccess: z.boolean().optional(),
  replacementAssetBehavior: z.enum(["original_version", "latest_version"]).optional(),
  announcementBanner: z.string().max(240).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ settings: await getStoreSettings() });
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const settings = await updateStoreSettings(parsed.data);
  return NextResponse.json({ settings });
}
