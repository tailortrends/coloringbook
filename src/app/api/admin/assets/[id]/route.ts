import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  countEntitlementsReferencingAsset,
  deleteDigitalAssetRecord,
  getDigitalAssetById,
  getProductById,
  recordAdminAuditLog,
} from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const asset = await getDigitalAssetById(id);
  if (!asset) {
    return NextResponse.json({ error: "Digital asset not found." }, { status: 404 });
  }

  const product = await getProductById(asset.productId);
  if (product?.digitalAssetId === asset.id) {
    return NextResponse.json(
      { error: "Cannot delete the currently active digital asset. Activate another version first." },
      { status: 409 }
    );
  }

  const refs = await countEntitlementsReferencingAsset(asset.id);
  if (refs > 0) {
    return NextResponse.json(
      { error: `Cannot delete asset referenced by ${refs} existing customer entitlement(s).` },
      { status: 409 }
    );
  }

  const storage = getPrivateStorage();
  await storage.delete(asset.privateStorageKey);
  await deleteDigitalAssetRecord(asset.id);

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "asset.delete",
    targetType: "digital_asset",
    targetId: asset.id,
    outcome: "success",
    detail: `Deleted inactive v${asset.version} (${asset.originalFilename})`,
  });

  return NextResponse.json({ ok: true });
}
