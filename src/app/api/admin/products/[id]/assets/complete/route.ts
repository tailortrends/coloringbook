import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  claimUploadIntentForProcessing,
  createDigitalAsset,
  enqueueStorageDeletion,
  getDigitalAssetByStorageKey,
  getProductById,
  isStorageKeyProtected,
  markStorageDeletionResult,
  markUploadIntentFailed,
  recordAdminAuditLog,
  UploadLeaseLostError,
} from "@/lib/db/repository";
import {
  getMaxPdfSizeBytes,
  PdfValidationError,
  readAndVerifyPdfStream,
  validatePdfBuffer,
} from "@/lib/pdf/validate";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import { isTestEditionBlockedForCustomers } from "@/lib/env";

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

  if (parsed.data.activateNow && isTestEditionBlockedForCustomers(parsed.data.isTestEdition)) {
    return NextResponse.json(
      {
        error: "A TEST EDITION PDF cannot be activated for production customer fulfillment.",
        code: "TEST_EDITION_BLOCKED",
        diagnosticId: diagId,
      },
      { status: 409 }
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

  const { intent, leaseToken } = claim;
  if (!intent.storageKey.startsWith(`${product.slug}/`)) {
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: INVALID_KEY`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Invalid storage key prefix for this product.", code: "INVALID_KEY", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const storage = getPrivateStorage();
  const maxBytes = getMaxPdfSizeBytes();

  // Durable deletion helper (N-3): only enqueue/delete AFTER this worker still owns the lease,
  // and always re-check that no digital_assets row or active upload intent protects the key.
  const enqueueAndAttemptDelete = async (key: string, reason: string) => {
    const del = await enqueueStorageDeletion({
      storageProvider: storage.name,
      storageKey: key,
      reason,
    });
    const protectedKey = await isStorageKeyProtected(key).catch(() => true);
    if (protectedKey) {
      await markStorageDeletionResult({ id: del.id, status: "skipped_registered" }).catch(() => {});
      return;
    }
    try {
      await storage.delete(key);
      await markStorageDeletionResult({ id: del.id, status: "completed" });
    } catch (err) {
      await markStorageDeletionResult({
        id: del.id,
        status: "failed",
        error: err instanceof Error ? err.message : "Delete failed",
      }).catch(() => {});
    }
  };

  const headMeta = await storage.headObject(intent.storageKey);
  if (!headMeta.exists) {
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: OBJECT_MISSING`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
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

  // N-5: Fail closed if storage HEAD does not return a verifiable byte size.
  if (headMeta.sizeBytes === null || !Number.isFinite(headMeta.sizeBytes)) {
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: SIZE_UNVERIFIABLE`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
    }
    await enqueueAndAttemptDelete(intent.storageKey, `${diagId}: SIZE_UNVERIFIABLE`);
    return NextResponse.json(
      {
        error: "Could not verify the uploaded object size in private storage. Please retry.",
        code: "SIZE_UNVERIFIABLE",
        diagnosticId: diagId,
      },
      { status: 400 }
    );
  }

  if (headMeta.sizeBytes > maxBytes) {
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: FILE_TOO_LARGE`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
    }
    await enqueueAndAttemptDelete(intent.storageKey, `${diagId}: FILE_TOO_LARGE`);
    return NextResponse.json(
      {
        error: `Uploaded file (${(headMeta.sizeBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the hard ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        code: "FILE_TOO_LARGE",
        diagnosticId: diagId,
      },
      { status: 413 }
    );
  }

  if (headMeta.sizeBytes !== intent.expectedSizeBytes) {
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: SIZE_MISMATCH`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
    }
    await enqueueAndAttemptDelete(intent.storageKey, `${diagId}: SIZE_MISMATCH`);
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
          "Uploaded file size did not match expected size. The incomplete object was queued for removal and your active book was not changed.",
        code: "SIZE_MISMATCH",
        diagnosticId: diagId,
      },
      { status: 400 }
    );
  }

  let buf: Buffer;
  let precomputedChecksum: string | null = null;
  try {
    if (storage.getStream) {
      const stream = await storage.getStream(intent.storageKey);
      if (!stream) throw new Error("Empty object stream");
      const streamed = await readAndVerifyPdfStream(stream, maxBytes);
      precomputedChecksum = streamed.checksum;
      buf = Buffer.concat(streamed.chunks.map((c) => Buffer.from(c)));
    } else {
      buf = await storage.getBuffer(intent.storageKey);
    }
  } catch (err: unknown) {
    if (err instanceof PdfValidationError) {
      const failed = await markUploadIntentFailed(intent.id, `${diagId}: ${err.code}`, leaseToken);
      if (!failed.updated) {
        return NextResponse.json(
          { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
          { status: 409 }
        );
      }
      await enqueueAndAttemptDelete(intent.storageKey, `${diagId}: ${err.code}`);
      return NextResponse.json(
        { error: err.message, code: err.code, diagnosticId: diagId },
        { status: err.code === "FILE_TOO_LARGE" ? 413 : 400 }
      );
    }
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: STORAGE_READ_FAILED`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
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
    if (precomputedChecksum && precomputedChecksum !== meta.checksum) {
      throw new PdfValidationError("Stream checksum mismatch during validation.", "CORRUPT_PDF");
    }
  } catch (err: unknown) {
    const code = err instanceof PdfValidationError ? err.code : "INVALID_PDF";
    const msg =
      err instanceof PdfValidationError
        ? `${err.message} The invalid object was queued for removal and your active book was not changed.`
        : "The uploaded file is not a valid PDF. Your active book was not changed.";
    const failed = await markUploadIntentFailed(intent.id, `${diagId}: ${code}`, leaseToken);
    if (!failed.updated) {
      return NextResponse.json(
        { error: "Upload lease lost to another worker.", code: "LEASE_LOST", diagnosticId: diagId },
        { status: 409 }
      );
    }
    await enqueueAndAttemptDelete(intent.storageKey, `${diagId}: ${code}`);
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
      uploadIntentLeaseToken: leaseToken,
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
    if (err instanceof UploadLeaseLostError) {
      return NextResponse.json(
        {
          error: "Upload processing lease was lost to another worker. Your object was not deleted.",
          code: "LEASE_LOST",
          diagnosticId: diagId,
        },
        { status: 409 }
      );
    }
    const existing = await getDigitalAssetByStorageKey(intent.storageKey);
    if (existing) {
      return NextResponse.json(
        { asset: existing, activated: false, idempotentReplay: true, diagnosticId: diagId },
        { status: 200, headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }
    await markUploadIntentFailed(intent.id, `${diagId}: DB_COMMIT_FAILED`, leaseToken);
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
