import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  getProductById,
  listDigitalAssetsForProduct,
  recordAdminAuditLog,
  updateProduct,
} from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import type { PreviewImageItem } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB max for cover / preview images

function detectImageType(buf: Buffer): { mimeType: string; ext: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: "image/png", ext: "png" };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: "webp" };
  }
  return null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const product = await getProductById(id);
  if (!product) {
    return NextResponse.json({ error: "Product not found." }, { status: 404 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid multipart form-data request." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  const role = formData.get("role") === "preview" ? "preview" : "cover";
  const label = String(formData.get("label") || "Preview").trim().slice(0, 60) || "Preview";
  const title = String(formData.get("title") || `${product.title} Preview`).trim().slice(0, 120);

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Please select an image file to upload." }, { status: 400 });
  }

  if (file.size === 0) {
    return NextResponse.json({ error: "The selected image file is empty." }, { status: 400 });
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: "Image must be 5 MB or smaller (PNG, JPG, or WebP)." },
      { status: 413 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const detected = detectImageType(buffer);
  if (!detected) {
    return NextResponse.json(
      { error: "Unsupported image format. Please upload a valid PNG, JPEG, or WebP image." },
      { status: 400 }
    );
  }

  const safeSlug = product.slug.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "book";
  const key = `media/${safeSlug}/${crypto.randomUUID()}.${detected.ext}`;
  const storage = getPrivateStorage();

  try {
    await storage.put(key, buffer, detected.mimeType);
  } catch {
    return NextResponse.json(
      { error: "Storage could not save the uploaded image. Please try again." },
      { status: 500 }
    );
  }

  const publicUrl = `/api/${key}`;
  let updated;
  if (role === "cover") {
    updated = await updateProduct(product.id, { coverImage: publicUrl });
  } else {
    const newPreview: PreviewImageItem = {
      src: publicUrl,
      label,
      title,
      caption: "Interior preview page.",
      alt: `${product.title} — ${label}`,
      fit: "contain",
      accent: "cyan",
    };
    updated = await updateProduct(product.id, {
      previewImages: [...product.previewImages, newPreview],
    });
  }

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "product.image_upload",
    targetType: "product",
    targetId: product.id,
    outcome: "success",
    detail: `role=${role} size=${buffer.length}B mime=${detected.mimeType}`,
  }).catch(() => {});

  return NextResponse.json(
    {
      url: publicUrl,
      mimeType: detected.mimeType,
      sizeBytes: buffer.length,
      product: updated
        ? { ...updated, assets: await listDigitalAssetsForProduct(updated.id) }
        : null,
    },
    { status: 201, headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
