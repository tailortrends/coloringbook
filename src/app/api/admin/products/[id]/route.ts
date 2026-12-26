import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  getDigitalAssetById,
  getProductById,
  listDigitalAssetsForProduct,
  recordAdminAuditLog,
  updateProduct,
  validateProductPublishReadiness,
} from "@/lib/db/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const previewImageSchema = z.object({
  src: z.string().min(1).max(300),
  label: z.string().min(1).max(80),
  title: z.string().min(1).max(120),
  caption: z.string().max(400).default(""),
  alt: z.string().max(200).default("Preview page"),
  fit: z.enum(["cover", "contain"]).optional(),
  accent: z.enum(["cyan", "gold", "violet"]).optional(),
});

const updateProductSchema = z.object({
  slug: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase letters, numbers, and hyphens.")
    .optional(),
  title: z.string().min(2).max(160).optional(),
  subtitle: z.string().max(200).optional(),
  shortDescription: z.string().max(500).optional(),
  description: z.string().max(4000).optional(),
  category: z.string().max(80).optional(),
  ageRange: z.string().max(60).optional(),
  priceCents: z.number().int().min(50).max(100_000).optional(),
  status: z.enum(["active", "inactive", "draft"]).optional(),
  coverImage: z.string().max(300).optional(),
  galleryImages: z.array(z.string().min(1).max(300)).max(20).optional(),
  previewImages: z.array(previewImageSchema).max(20).optional(),
  digitalAssetId: z.string().nullable().optional(),
});

export async function GET(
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
  return NextResponse.json({
    product: {
      ...product,
      assets: await listDigitalAssetsForProduct(product.id),
    },
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const current = await getProductById(id);
  if (!current) {
    return NextResponse.json({ error: "Product not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { category, ageRange, shortDescription, slug, ...rest } = parsed.data;
  if (slug && slug !== current.slug && current.status !== "draft") {
    return NextResponse.json(
      { error: "Product slug can only be changed while the product is a draft." },
      { status: 400 }
    );
  }

  const nextMetadata: Record<string, unknown> = { ...current.metadata };
  if (category !== undefined) nextMetadata.category = category.trim();
  if (ageRange !== undefined) nextMetadata.ageRange = ageRange.trim();
  if (shortDescription !== undefined) nextMetadata.shortDescription = shortDescription.trim();

  const targetStatus = rest.status ?? current.status;
  const targetAssetId =
    rest.digitalAssetId !== undefined ? rest.digitalAssetId : current.digitalAssetId;

  // Enforce strict publishing gate before making any product publicly purchasable
  if (targetStatus === "active") {
    const activeAsset = targetAssetId ? await getDigitalAssetById(targetAssetId) : null;
    const readiness = validateProductPublishReadiness(
      {
        title: rest.title ?? current.title,
        description: rest.description ?? current.description,
        priceCents: rest.priceCents ?? current.priceCents,
        coverImage: rest.coverImage ?? current.coverImage,
      },
      activeAsset && activeAsset.productId === current.id ? activeAsset : null
    );
    if (!readiness.ok) {
      return NextResponse.json(
        {
          error: `Product cannot be published yet. Missing: ${readiness.missing.join(", ")}.`,
          code: "PUBLISH_REQUIREMENTS_MISSING",
          missing: readiness.missing,
        },
        { status: 422 }
      );
    }
  }

  let updated;
  try {
    updated = await updateProduct(id, {
      ...rest,
      ...(slug ? { slug } : {}),
      metadata: nextMetadata,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update product." },
      { status: 400 }
    );
  }
  if (!updated) {
    return NextResponse.json({ error: "Product not found." }, { status: 404 });
  }

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: targetStatus !== current.status ? `product.status_${targetStatus}` : "product.update",
    targetType: "product",
    targetId: updated.id,
    outcome: "success",
    detail: `Updated fields: ${Object.keys(parsed.data).join(", ")}`,
  }).catch(() => {});

  return NextResponse.json({
    product: {
      ...updated,
      assets: await listDigitalAssetsForProduct(updated.id),
    },
  });
}
