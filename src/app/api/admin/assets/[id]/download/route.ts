import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getDigitalAssetById, recordAdminAuditLog } from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeFilename(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 120) || "coloring-book.pdf";
}

export async function GET(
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

  const url = new URL(request.url);
  const inline = url.searchParams.get("inline") === "1";
  const filename = safeFilename(asset.originalFilename);
  const storage = getPrivateStorage();

  // F-08: For inline admin preview on Vercel Private Blob, stream directly so the
  // browser receives Content-Disposition: inline + friendly filename without buffering.
  if (inline && storage.getStream) {
    try {
      const stream = await storage.getStream(asset.privateStorageKey);
      if (stream) {
        await recordAdminAuditLog({
          actorEmail: auth.email,
          action: "asset.preview",
          targetType: "digital_asset",
          targetId: asset.id,
          outcome: "success",
          detail: `v${asset.version} (inline, streamed)`,
        });
        return new NextResponse(stream, {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="${filename}"`,
            "Cache-Control": "private, no-store, max-age=0",
            "X-Content-Type-Options": "nosniff",
            "X-Robots-Tag": "noindex, nofollow",
          },
        });
      }
    } catch {
      return NextResponse.json({ error: "Asset file missing from private storage." }, { status: 404 });
    }
  }

  // Attachment download: redirect to short-lived (120s) presigned GET URL so large PDFs
  // bypass Vercel's 4.5 MB response limit and support HTTP 206 Range requests.
  if (storage.createPresignedGetUrl) {
    try {
      const signedUrl = await storage.createPresignedGetUrl(
        asset.privateStorageKey,
        filename,
        inline ? "inline" : "attachment",
        120
      );
      await recordAdminAuditLog({
        actorEmail: auth.email,
        action: "asset.preview",
        targetType: "digital_asset",
        targetId: asset.id,
        outcome: "success",
        detail: `v${asset.version} (${inline ? "inline" : "attachment"}, presigned)`,
      });
      return new NextResponse(null, {
        status: 302,
        headers: {
          Location: signedUrl,
          "Cache-Control": "private, no-store, max-age=0",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    } catch {
      return NextResponse.json({ error: "Asset file missing from private storage." }, { status: 404 });
    }
  }

  let buf: Buffer;
  try {
    buf = await storage.getBuffer(asset.privateStorageKey);
  } catch {
    return NextResponse.json({ error: "Asset file missing from private storage." }, { status: 404 });
  }

  await recordAdminAuditLog({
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
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Content-Length": String(buf.byteLength),
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
