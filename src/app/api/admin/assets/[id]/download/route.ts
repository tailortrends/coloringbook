import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getDigitalAssetById, recordAdminAuditLog } from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const asset = getDigitalAssetById(id);
  if (!asset) {
    return NextResponse.json({ error: "Digital asset not found." }, { status: 404 });
  }

  const storage = getPrivateStorage();
  let buf: Buffer;
  try {
    buf = await storage.getBuffer(asset.privateStorageKey);
  } catch {
    return NextResponse.json({ error: "Asset file missing from private storage." }, { status: 404 });
  }

  const url = new URL(request.url);
  const inline = url.searchParams.get("inline") === "1";

  recordAdminAuditLog({
    actorEmail: auth.email,
    action: "asset.preview",
    targetType: "digital_asset",
    targetId: asset.id,
    outcome: "success",
    detail: `v${asset.version} (${inline ? "inline" : "attachment"})`,
  });

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${asset.originalFilename}"`,
      "Content-Length": String(buf.byteLength),
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
