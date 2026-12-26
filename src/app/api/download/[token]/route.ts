import { NextResponse } from "next/server";
import { hashIp } from "@/lib/crypto";
import {
  reserveDownloadAtomically,
  rollbackDownloadReservation,
} from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import { isTestEditionBlockedForCustomers } from "@/lib/env";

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

  // F-05: Atomically validate + reserve download slot under row-level locks BEFORE
  // issuing any signed URL or reading file bytes, closing concurrent TOCTOU races.
  const reservation = await reserveDownloadAtomically({
    rawToken: token,
    ipHash,
    userAgent,
  });

  if (!reservation.ok) {
    const statusMap = {
      invalid: 404,
      unpaid: 403,
      revoked: 403,
      expired: 410,
      limit_reached: 429,
      missing_asset: 503,
    } as const;

    return NextResponse.json(
      { error: reservation.message, reason: reservation.reason },
      {
        status: statusMap[reservation.reason],
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      }
    );
  }

  if (isTestEditionBlockedForCustomers(reservation.asset.isTestEdition)) {
    await rollbackDownloadReservation(reservation.entitlement.id, reservation.eventId).catch(
      () => {}
    );
    return NextResponse.json(
      { error: "The downloadable file is temporarily unavailable. Please contact support." },
      { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

  const downloadFilename = reservation.asset.isTestEdition
    ? "Space-Explorers-TEST-EDITION.pdf"
    : "Space-Explorers-The-Great-Cosmic-Adventure.pdf";

  const storage = getPrivateStorage();

  // For persistent private object storage (S3/R2 or Vercel Private Blob), redirect to a
  // short-lived (120s) presigned GET URL so 35+ MB PDFs bypass Vercel's 4.5 MB response limit.
  // Never log the signed URL.
  if (storage.createPresignedGetUrl) {
    try {
      const signedUrl = await storage.createPresignedGetUrl(
        reservation.asset.privateStorageKey,
        downloadFilename,
        "attachment",
        120
      );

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
      await rollbackDownloadReservation(reservation.entitlement.id, reservation.eventId).catch(
        () => {}
      );
      return NextResponse.json(
        { error: "Unable to generate a secure download link right now. Please contact support." },
        { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }
  }

  let fileBuffer: Buffer;
  try {
    fileBuffer = await storage.getBuffer(reservation.asset.privateStorageKey);
  } catch {
    await rollbackDownloadReservation(reservation.entitlement.id, reservation.eventId).catch(
      () => {}
    );
    return NextResponse.json(
      { error: "Unable to read the digital file right now. Please contact support." },
      { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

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
