import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  claimUploadIntentForProcessing,
  createDigitalAsset,
  getDigitalAssetByStorageKey,
  getProductById,
  markUploadIntentFailed,
  recordAdminAuditLog,
} from "@/lib/db/repository";
import {
  PdfValidationError,
  validatePdfBuffer,
} from "@/lib/pdf/validate";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// F-04: intentId is MANDATORY for direct-upload completion.
const completeSchema = z.object({
  intentId: z.string().min(5).max(120),
  storageKey: z.string().min(5).max(260),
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
      {
        error: "Invalid upload completion payload. A valid intentId is required.",
        code: "INVALID_METADATA",
        diagnosticId: diagId,
      },
      { status: 400 }
    );
  }

  const claim = await claimUploadIntentForProcessing({
    intentId: parsed.data.intentId,
    productId: product.id,
    actorEmail: auth.email,
    storageKey: parsed.data.storageKey,
  });

  if (claim.outcome === "not_found") {
    return NextResponse.json(
      { error: "Upload intent not found.", code: "INTENT_NOT_FOUND", diagnosticId: diagId },
      { status: 404 }
    );
  }
  if (claim.outcome === "forbidden") {
    return NextResponse.json(
      { error: claim.reason, code: "INTENT_FORBIDDEN", diagnosticId: diagId },
      { status: 403 }
    );
  }
  if (claim.outcome === "expired") {
    return NextResponse.json(
      {
        error: "Upload intent expired. Please start the upload again.",
        code: "INTENT_EXPIRED",
        diagnosticId: diagId,
      },
      { status: 410 }
    );
  }
  if (claim.outcome === "in_progress") {
    return NextResponse.json(
      {
        error: "This upload is already being validated. Please wait a moment.",
        code: "INTENT_IN_PROGRESS",
        diagnosticId: diagId,
      },
      { status: 409 }
    );
  }
  if (claim.outcome === "already_completed") {
    // Idempotent replay after lost client response
    return NextResponse.json(
      {
        asset: claim.asset,
        activated: false,
        idempotentReplay: true,
        diagnosticId: diagId,
      },
      { status: 200, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

  const { intent } = claim;
  if (!intent.storageKey.startsWith(`${product.slug}/`)) {
    await markUploadIntentFailed(intent.id, `${diagId}: INVALID_KEY`);
    return NextResponse.json(
      { error: "Invalid storage key prefix for this product.", code: "INVALID_KEY", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const storage = getPrivateStorage();
  const safeDeleteIfUnregistered = async (key: string) => {
    const registered = await getDigitalAssetByStorageKey(key).catch(() => null);
    if (!registered) {
      await storage.delete(key).catch(() => {});
    }
  };

  const headMeta = await storage.headObject(intent.storageKey);
  if (!headMeta.exists) {
    await markUploadIntentFailed(intent.id, `${diagId}: OBJECT_MISSING`);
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
    headMeta.sizeBytes !== null &&
    headMeta.sizeBytes !== intent.expectedSizeBytes
  ) {
    await safeDeleteIfUnregistered(intent.storageKey);
    await markUploadIntentFailed(intent.id, `${diagId}: SIZE_MISMATCH`);
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload_complete",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: SIZE_MISMATCH (expected ${intent.expectedSizeBytes}, got ${headMeta.sizeBytes})`,
    });
    return NextResponse.json(
      {
        error:
          "Uploaded file size did not match expected size. The incomplete object was removed and your active book was not changed.",
        code: "SIZE_MISMATCH",
        diagnosticId: diagId,
      },
      { status: 400 }
    );
  }

  let buf: Buffer;
  try {
    buf = await storage.getBuffer(intent.storageKey);
  } catch {
    await markUploadIntentFailed(intent.id, `${diagId}: STORAGE_READ_FAILED`);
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
    await safeDeleteIfUnregistered(intent.storageKey);
    const code = err instanceof PdfValidationError ? err.code : "INVALID_PDF";
    const msg =
      err instanceof PdfValidationError
        ? `${err.message} The invalid object was removed and your active book was not changed.`
        : "The uploaded file is not a valid PDF. Your active book was not changed.";
    await markUploadIntentFailed(intent.id, `${diagId}: ${code}`);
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

  try {
    const asset = await createDigitalAsset({
      productId: product.id,
      originalFilename: intent.originalFilename,
      storageProvider: storage.name,
      privateStorageKey: intent.storageKey,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      checksum: meta.checksum,
      pageCount: meta.pageCount,
      pageWidthPt: meta.pageWidthPt,
      pageHeightPt: meta.pageHeightPt,
      orientation: meta.orientation,
      isTestEdition: parsed.data.isTestEdition,
      setActive: parsed.data.activateNow,
      uploadIntentId: intent.id,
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
  } catch (err: unknown) {
    // Handle rare race where another worker registered the exact key first
    const existing = await getDigitalAssetByStorageKey(intent.storageKey);
    if (existing) {
      return NextResponse.json(
        { asset: existing, activated: false, idempotentReplay: true, diagnosticId: diagId },
        { status: 200, headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }
    await markUploadIntentFailed(intent.id, `${diagId}: DB_COMMIT_FAILED`);
    return NextResponse.json(
      {
        error: err instanceof Error ? "Could not save validated asset metadata." : "Database error.",
        code: "DB_COMMIT_FAILED",
        diagnosticId: diagId,
      },
      { status: 500 }
    );
  }
}
