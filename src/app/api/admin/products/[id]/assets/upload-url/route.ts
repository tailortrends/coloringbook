import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { hashIp } from "@/lib/crypto";
import {
  cleanupExpiredUploadIntents,
  createUploadIntent,
  getProductById,
} from "@/lib/db/repository";
import { getEnv, HARD_MAX_PDF_UPLOAD_MB, isS3StorageConfigured, isVercelBlobConfigured } from "@/lib/env";
import { sanitizeOriginalFilename, toCustomerFriendlyBlobName } from "@/lib/pdf/validate";
import { checkRateLimit } from "@/lib/rate-limit";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uploadUrlSchema = z.object({
  filename: z.string().min(1).max(200),
  contentType: z.string().default("application/pdf"),
  sizeBytes: z.number().int().positive(),
});

const VERCEL_SAFE_PROXY_BYTES = 4 * 1024 * 1024; // 4 MB safety margin under Vercel 4.5 MB limit

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const diagId = `diag_${crypto.randomBytes(6).toString("hex")}`;
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = await checkRateLimit(`admin_upload_intent:${auth.email}:${hashIp(ip) || "local"}`, 20, 10 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: "Too many upload requests. Please wait a few minutes before trying again.",
        code: "RATE_LIMITED",
        diagnosticId: diagId,
      },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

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

  const parsed = uploadUrlSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid file metadata.", code: "INVALID_METADATA", diagnosticId: diagId },
      { status: 400 }
    );
  }

  const env = getEnv();
  const effectiveMaxMb = Math.min(env.MAX_PDF_UPLOAD_MB, HARD_MAX_PDF_UPLOAD_MB);
  const maxBytes = effectiveMaxMb * 1024 * 1024;
  if (parsed.data.sizeBytes > maxBytes) {
    return NextResponse.json(
      {
        error: `This PDF (${(parsed.data.sizeBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the hard ${effectiveMaxMb} MB upload limit. Your current active book was not changed.`,
        code: "FILE_TOO_LARGE",
        diagnosticId: diagId,
      },
      { status: 413 }
    );
  }

  const safeName = sanitizeOriginalFilename(parsed.data.filename);
  if (!safeName.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json(
      { error: "Only PDF files are accepted.", code: "INVALID_EXTENSION", diagnosticId: diagId },
      { status: 400 }
    );
  }

  // Opportunistically mark expired pending upload intents
  await cleanupExpiredUploadIntents().catch(() => {});

  if (
    (env.PRIVATE_STORAGE_PROVIDER === "s3" && !isS3StorageConfigured(env)) ||
    (env.PRIVATE_STORAGE_PROVIDER === "vercel_blob" && !isVercelBlobConfigured(env))
  ) {
    return NextResponse.json(
      {
        error:
          "Private object storage is selected but credentials or bucket configuration are incomplete. Uploads are blocked until storage is configured.",
        code: "STORAGE_NOT_CONFIGURED",
        diagnosticId: diagId,
        activeAssetChanged: false,
      },
      { status: 503 }
    );
  }

  // If persistent private storage (Vercel Private Blob or S3/R2) is configured,
  // issue a narrowly scoped short-lived presigned PUT URL so large PDFs upload directly.
  if (isVercelBlobConfigured(env) || isS3StorageConfigured(env)) {
    const storage = getPrivateStorage();
    const customerBlobName = toCustomerFriendlyBlobName(safeName, product.slug);
    const storageKey = storage.generateKey(product.slug, "pdf", customerBlobName);
    if (storage.createPresignedPutUrl) {
      const expiresIn = 600;
      const uploadUrl = await storage.createPresignedPutUrl(
        storageKey,
        "application/pdf",
        expiresIn,
        maxBytes
      );
      const intent = await createUploadIntent({
        productId: product.id,
        storageProvider: storage.name,
        storageKey,
        originalFilename: safeName,
        expectedSizeBytes: parsed.data.sizeBytes,
        createdByEmail: auth.email,
        diagnosticId: diagId,
        ttlMinutes: 15,
      });

      return NextResponse.json(
        {
          mode: "direct",
          provider: storage.name,
          intentId: intent.id,
          uploadUrl,
          storageKey,
          sanitizedFilename: safeName,
          expiresIn,
          diagnosticId: diagId,
        },
        { headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }
  }

  // On Vercel Serverless without persistent storage, reject >4 MB cleanly before hitting opaque 413
  if (env.isVercel && parsed.data.sizeBytes > VERCEL_SAFE_PROXY_BYTES) {
    return NextResponse.json(
      {
        error: `This file (${(parsed.data.sizeBytes / (1024 * 1024)).toFixed(1)} MB) exceeds Vercel's 4.5 MB serverless upload limit. Configure persistent private object storage (Vercel Private Blob or S3/R2) to enable direct uploads. Your current active book was not changed.`,
        code: "SERVERLESS_STORAGE_REQUIRED",
        diagnosticId: diagId,
        activeAssetChanged: false,
      },
      { status: 413 }
    );
  }

  return NextResponse.json(
    {
      mode: "proxy",
      provider: "local",
      sanitizedFilename: safeName,
      diagnosticId: diagId,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
