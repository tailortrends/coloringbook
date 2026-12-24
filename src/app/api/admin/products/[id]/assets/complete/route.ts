import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  createDigitalAsset,
  getProductById,
  getUploadIntentById,
  markUploadIntentFailed,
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
  intentId: z.string().min(5).max(120).optional(),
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
  const product = await getProductById(id);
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

  // If intentId is provided, enforce exact intent ownership, key, expiry, and expected size
  let verifiedStorageKey = parsed.data.storageKey;
  let verifiedFilename = sanitizeOriginalFilename(parsed.data.originalFilename);
  let expectedSizeBytes: number | null = null;

  if (parsed.data.intentId) {
    const intent = await getUploadIntentById(parsed.data.intentId);
    if (!intent || intent.productId !== product.id) {
      return NextResponse.json(
        { error: "Upload intent not found for this product.", code: "INTENT_NOT_FOUND", diagnosticId: diagId },
        { status: 404 }
      );
    }
    if (intent.status !== "pending") {
      return NextResponse.json(
        { error: `Upload intent is no longer pending (status: ${intent.status}).`, code: "INTENT_CLOSED", diagnosticId: diagId },
        { status: 409 }
      );
    }
    if (new Date(intent.expiresAt).getTime() <= Date.now()) {
      await markUploadIntentFailed(intent.id, "expired");
      return NextResponse.json(
        { error: "Upload intent expired. Please start the upload again.", code: "INTENT_EXPIRED", diagnosticId: diagId },
        { status: 410 }
      );
    }
    if (intent.storageKey !== parsed.data.storageKey) {
      return NextResponse.json(
        { error: "Storage key does not match the issued upload intent.", code: "KEY_MISMATCH", diagnosticId: diagId },
        { status: 400 }
      );
    }
    verifiedStorageKey = intent.storageKey;
    verifiedFilename = intent.originalFilename;
    expectedSizeBytes = intent.expectedSizeBytes;
  }

  if (!verifiedStorageKey.startsWith(`${product.slug}/`)) {
    return NextResponse.json(
      { error: "Invalid storage key prefix for this product.", code: "INVALID_KEY", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const headMeta = await storage.headObject(verifiedStorageKey);
  if (!headMeta.exists) {
    if (parsed.data.intentId) {
      await markUploadIntentFailed(parsed.data.intentId, `${diagId}: OBJECT_MISSING`);
    }
    return NextResponse.json(
      {
        error: "The uploaded object could not be found in private storage. Please retry the upload.",
        code: "OBJECT_MISSING",
        diagnosticId: diagId,
      },
      { status: 404 }
    );
  }

  if (
    expectedSizeBytes !== null &&
    headMeta.sizeBytes !== null &&
    headMeta.sizeBytes !== expectedSizeBytes
  ) {
    await storage.delete(verifiedStorageKey).catch(() => {});
    if (parsed.data.intentId) {
      await markUploadIntentFailed(parsed.data.intentId, `${diagId}: SIZE_MISMATCH`);
    }
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload_complete",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: SIZE_MISMATCH (expected ${expectedSizeBytes}, got ${headMeta.sizeBytes})`,
    });
    return NextResponse.json(
      {
        error: "Uploaded file size did not match expected size. The incomplete object was removed and your active book was not changed.",
        code: "SIZE_MISMATCH",
        diagnosticId: diagId,
      },
      { status: 400 }
    );
  }

  let buf: Buffer;
  try {
    buf = await storage.getBuffer(verifiedStorageKey);
  } catch {
    if (parsed.data.intentId) {
      await markUploadIntentFailed(parsed.data.intentId, `${diagId}: STORAGE_READ_FAILED`);
    }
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
    await storage.delete(verifiedStorageKey).catch(() => {});
    const code = err instanceof PdfValidationError ? err.code : "INVALID_PDF";
    const msg =
      err instanceof PdfValidationError
        ? `${err.message} The invalid object was removed and your active book was not changed.`
        : "The uploaded file is not a valid PDF. Your active book was not changed.";
    if (parsed.data.intentId) {
      await markUploadIntentFailed(parsed.data.intentId, `${diagId}: ${code}`);
    }
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload_complete",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: ${code}`,
    });
    return NextResponse.json({ error: msg, code, diagnosticId: diagId }, { status: 400 });
  }

  const asset = await createDigitalAsset({
    productId: product.id,
    originalFilename: verifiedFilename,
    storageProvider: storage.name,
    privateStorageKey: verifiedStorageKey,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    checksum: meta.checksum,
    pageCount: meta.pageCount,
    pageWidthPt: meta.pageWidthPt,
    pageHeightPt: meta.pageHeightPt,
    orientation: meta.orientation,
    isTestEdition: parsed.data.isTestEdition,
    setActive: parsed.data.activateNow,
    uploadIntentId: parsed.data.intentId,
  });

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "asset.upload_complete",
    targetType: "digital_asset",
    targetId: asset.id,
    outcome: "success",
    detail: `${diagId}: v${asset.version} (${asset.pageCount}p, ${asset.sizeBytes}B, sha256:${asset.checksum.slice(0, 12)})`,
  });

  return NextResponse.json(
    { asset, activated: parsed.data.activateNow, diagnosticId: diagId },
    { status: 201, headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
