import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  createDigitalAsset,
  getProductById,
  recordAdminAuditLog,
} from "@/lib/db/repository";
import {
  PdfValidationError,
  sanitizeOriginalFilename,
  validatePdfBuffer,
} from "@/lib/pdf/validate";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const completeSchema = z.object({
  storageKey: z.string().min(5).max(200),
  originalFilename: z.string().min(1).max(200),
  isTestEdition: z.boolean().default(true),
  activateNow: z.boolean().default(false),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const diagId = `diag_${crypto.randomBytes(6).toString("hex")}`;
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const product = getProductById(id);
  if (!product) {
    return NextResponse.json(
      { error: "Product not found.", code: "PRODUCT_NOT_FOUND", diagnosticId: diagId },
      { status: 404 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body.", code: "INVALID_JSON", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const parsed = completeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid upload completion payload.", code: "INVALID_METADATA", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const storage = getPrivateStorage();
  if (!parsed.data.storageKey.startsWith(`${product.slug}/`)) {
    return NextResponse.json(
      { error: "Invalid storage key prefix for this product.", code: "INVALID_KEY", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const exists = await storage.exists(parsed.data.storageKey);
  if (!exists) {
    return NextResponse.json(
      {
        error: "The uploaded object could not be found in private storage. Please retry the upload.",
        code: "OBJECT_MISSING",
        diagnosticId: diagId,
      },
      { status: 404 }
    );
  }

  let buf: Buffer;
  try {
    buf = await storage.getBuffer(parsed.data.storageKey);
  } catch {
    return NextResponse.json(
      {
        error: "Could not read the uploaded object for verification.",
        code: "STORAGE_READ_FAILED",
        diagnosticId: diagId,
      },
      { status: 500 }
    );
  }

  let meta;
  try {
    meta = await validatePdfBuffer(buf, "application/pdf");
  } catch (err: unknown) {
    // Delete invalid uploaded object immediately so private storage stays clean
    await storage.delete(parsed.data.storageKey).catch(() => {});
    const code = err instanceof PdfValidationError ? err.code : "INVALID_PDF";
    const msg =
      err instanceof PdfValidationError
        ? `${err.message} The invalid object was removed and your active book was not changed.`
        : "The uploaded file is not a valid PDF. Your active book was not changed.";
    recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload_complete",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: ${code}`,
    });
    return NextResponse.json({ error: msg, code, diagnosticId: diagId }, { status: 400 });
  }

  const asset = createDigitalAsset({
    productId: product.id,
    originalFilename: sanitizeOriginalFilename(parsed.data.originalFilename),
    storageProvider: storage.name,
    privateStorageKey: parsed.data.storageKey,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    checksum: meta.checksum,
    pageCount: meta.pageCount,
    pageWidthPt: meta.pageWidthPt,
    pageHeightPt: meta.pageHeightPt,
    orientation: meta.orientation,
    isTestEdition: parsed.data.isTestEdition,
    setActive: parsed.data.activateNow,
  });

  recordAdminAuditLog({
    actorEmail: auth.email,
    action: "asset.upload_complete",
    targetType: "digital_asset",
    targetId: asset.id,
    outcome: "success",
    detail: `${diagId}: v${asset.version} (${asset.pageCount}p, ${asset.sizeBytes}B)`,
  });

  return NextResponse.json(
    { asset, activated: parsed.data.activateNow, diagnosticId: diagId },
    { status: 201, headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
