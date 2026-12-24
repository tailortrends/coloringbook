import { NextResponse } from "next/server";
import { hashIp } from "@/lib/crypto";
import { incrementDownloadCount, recordDownloadEvent } from "@/lib/db/repository";
import { validateDownloadToken } from "@/lib/download/service";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const ipHash = hashIp(ip);
  const userAgent = request.headers.get("user-agent");

  const validation = await validateDownloadToken(token, {
    logDenied: true,
    ipHash,
    userAgent,
  });

  if (!validation.ok) {
    const statusMap = {
      invalid: 404,
      unpaid: 403,
      revoked: 403,
      expired: 410,
      limit_reached: 429,
      missing_asset: 503,
    } as const;

    return NextResponse.json(
      { error: validation.message, reason: validation.reason },
      {
        status: statusMap[validation.reason],
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      }
    );
  }

  const downloadFilename = validation.asset.isTestEdition
    ? "Space-Explorers-TEST-EDITION.pdf"
    : "Space-Explorers-The-Great-Cosmic-Adventure.pdf";

  const storage = getPrivateStorage();

  // For persistent private object storage (S3/R2 or Vercel Private Blob), redirect to a
  // short-lived (120s) presigned GET URL so 35+ MB PDFs bypass Vercel's 4.5 MB response limit.
  // Never log the signed URL.
  if (storage.createPresignedGetUrl) {
    try {
      const signedUrl = await storage.createPresignedGetUrl(
        validation.asset.privateStorageKey,
        downloadFilename,
        "attachment",
        120
      );
      await incrementDownloadCount(validation.entitlement.id);
      await recordDownloadEvent({
        entitlementId: validation.entitlement.id,
        orderId: validation.order.id,
        outcome: "allowed",
        ipHash,
        userAgent,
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
      await recordDownloadEvent({
        entitlementId: validation.entitlement.id,
        orderId: validation.order.id,
        outcome: "denied_missing_asset",
        ipHash,
        userAgent,
      });
      return NextResponse.json(
        { error: "Unable to generate a secure download link right now. Please contact support." },
        { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }
  }

  let fileBuffer: Buffer;
  try {
    fileBuffer = await storage.getBuffer(validation.asset.privateStorageKey);
  } catch {
    await recordDownloadEvent({
      entitlementId: validation.entitlement.id,
      orderId: validation.order.id,
      outcome: "denied_missing_asset",
      ipHash,
      userAgent,
    });
    return NextResponse.json(
      { error: "Unable to read the digital file right now. Please contact support." },
      { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

  await incrementDownloadCount(validation.entitlement.id);
  await recordDownloadEvent({
    entitlementId: validation.entitlement.id,
    orderId: validation.order.id,
    outcome: "allowed",
    ipHash,
    userAgent,
  });

  return new NextResponse(new Uint8Array(fileBuffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${downloadFilename}"`,
      "Content-Length": String(fileBuffer.byteLength),
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
