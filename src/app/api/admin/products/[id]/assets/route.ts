import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  createDigitalAsset,
  getProductById,
  recordAdminAuditLog,
} from "@/lib/db/repository";
import {
  getMaxPdfSizeBytes,
  PdfValidationError,
  sanitizeOriginalFilename,
  validatePdfBuffer,
} from "@/lib/pdf/validate";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import { isTestEditionBlockedForCustomers } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errJson(
  status: number,
  code: string,
  error: string,
  diagId: string
) {
  return NextResponse.json(
    {
      error,
      code,
      diagnosticId: diagId,
      activeAssetChanged: false,
      retryable: status >= 500 || status === 408 || status === 429,
    },
    { status, headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}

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
    return errJson(404, "PRODUCT_NOT_FOUND", "Product not found.", diagId);
  }

  // Quick pre-check on Content-Length before buffering huge payloads
  const cl = Number(request.headers.get("content-length") || "0");
  const maxBytes = getMaxPdfSizeBytes();
  if (cl > maxBytes + 5 * 1024 * 1024) {
    return errJson(
      413,
      "FILE_TOO_LARGE",
      `This upload exceeds the configured ${Math.round(maxBytes / (1024 * 1024))} MB limit. Your current active book was not changed.`,
      diagId
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: FORM_PARSE_FAILED`,
    });
    return errJson(
      400,
      "FORM_PARSE_FAILED",
      "The upload request could not be read (multipart/form-data required). Please retry.",
      diagId
    );
  }

  const file = formData.get("file");
  const isTestEdition = formData.get("isTestEdition") === "true";
  const activateNow = formData.get("activateNow") === "true";
  if (activateNow && isTestEditionBlockedForCustomers(isTestEdition)) {
    return errJson(
      409,
      "TEST_EDITION_BLOCKED",
      "A TEST EDITION PDF cannot be activated for production customer fulfillment.",
      diagId
    );
  }

  if (!(file instanceof File)) {
    return errJson(
      400,
      "MISSING_FILE",
      "No PDF file was included in the upload request. Please select a PDF and try again.",
      diagId
    );
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return errJson(
      400,
      "UPLOAD_INTERRUPTED",
      "The upload stream was interrupted before finishing. Your current active book was not changed.",
      diagId
    );
  }

  let meta;
  try {
    meta = await validatePdfBuffer(buffer, file.type);
  } catch (err: unknown) {
    const code = err instanceof PdfValidationError ? err.code : "INVALID_PDF";
    const message =
      err instanceof PdfValidationError
        ? `${err.message} Your current active book was not changed.`
        : "The PDF could not be parsed. Your current active book was not changed.";
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: ${code} (${buffer.length}B)`,
    });
    return errJson(400, code, message, diagId);
  }

  const storage = getPrivateStorage();
  const storageKey = storage.generateKey(product.slug, "pdf");

  try {
    await storage.put(storageKey, buffer, "application/pdf");
    const exists = await storage.exists(storageKey);
    if (!exists) throw new Error("Stored object verification returned false.");
  } catch {
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: STORAGE_WRITE_FAILED`,
    });
    return errJson(
      500,
      "STORAGE_WRITE_FAILED",
      "Private storage could not save the file. Your current active book was not changed.",
      diagId
    );
  }

  try {
    const asset = await createDigitalAsset({
      productId: product.id,
      originalFilename: sanitizeOriginalFilename(file.name),
      storageProvider: storage.name,
      privateStorageKey: storageKey,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      checksum: meta.checksum,
      pageCount: meta.pageCount,
      pageWidthPt: meta.pageWidthPt,
      pageHeightPt: meta.pageHeightPt,
      orientation: meta.orientation,
      isTestEdition,
      setActive: activateNow,
    });

    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload",
      targetType: "digital_asset",
      targetId: asset.id,
      outcome: "success",
      detail: `${diagId}: v${asset.version} (${asset.pageCount}p, ${asset.sizeBytes}B, ${activateNow ? "active" : "candidate"})`,
    });

    return NextResponse.json(
      { asset, activated: activateNow, diagnosticId: diagId },
      { status: 201, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  } catch {
    // Roll back written storage object so failed DB persistence leaves no orphans
    await storage.delete(storageKey).catch(() => {});
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "asset.upload",
      targetType: "product",
      targetId: product.id,
      outcome: "failure",
      detail: `${diagId}: DB_COMMIT_FAILED`,
    });
    return errJson(
      500,
      "DB_COMMIT_FAILED",
      "The PDF was validated, but saving its metadata failed. No orphan file was kept and your active book was not changed.",
      diagId
    );
  }
}
