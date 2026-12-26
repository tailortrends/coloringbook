import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  activateDigitalAsset,
  getDigitalAssetById,
  recordAdminAuditLog,
} from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import { isTestEditionBlockedForCustomers } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const existing = await getDigitalAssetById(id);
  if (!existing) {
    return NextResponse.json({ error: "Digital asset not found." }, { status: 404 });
  }

  if (isTestEditionBlockedForCustomers(existing.isTestEdition)) {
    return NextResponse.json(
      { error: "A TEST EDITION PDF cannot be activated for production customer fulfillment." },
      { status: 409 }
    );
  }

  const storage = getPrivateStorage();
  const exists = await storage.exists(existing.privateStorageKey);
  if (!exists) {
    return NextResponse.json(
      { error: "Cannot activate asset: file missing from private storage." },
      { status: 409 }
    );
  }

  const activated = await activateDigitalAsset(existing.productId, existing.id);
  if (!activated) {
    return NextResponse.json({ error: "Could not activate digital asset." }, { status: 400 });
  }

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "asset.activate",
    targetType: "digital_asset",
    targetId: activated.id,
    outcome: "success",
    detail: `Activated v${activated.version} (${activated.originalFilename})`,
  });

  return NextResponse.json({ ok: true, asset: activated });
}
