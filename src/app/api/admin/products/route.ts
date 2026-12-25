import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  createProduct,
  listDigitalAssetsForProduct,
  listProducts,
  recordAdminAuditLog,
} from "@/lib/db/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createProductSchema = z.object({
  slug: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase letters, numbers, and hyphens."),
  title: z.string().min(2).max(160),
  subtitle: z.string().max(200).optional(),
  shortDescription: z.string().max(500).optional(),
  description: z.string().max(4000).optional(),
  category: z.string().max(80).optional(),
  ageRange: z.string().max(60).optional(),
  priceCents: z.number().int().min(50).max(100_000),
  coverImage: z.string().max(300).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const rawProducts = await listProducts();
  const products = await Promise.all(
    rawProducts.map(async (p) => ({
      ...p,
      assets: await listDigitalAssetsForProduct(p.id),
    }))
  );
  return NextResponse.json({ products });
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const metadata: Record<string, unknown> = {};
  if (parsed.data.category?.trim()) metadata.category = parsed.data.category.trim();
  if (parsed.data.ageRange?.trim()) metadata.ageRange = parsed.data.ageRange.trim();
  if (parsed.data.shortDescription?.trim()) {
    metadata.shortDescription = parsed.data.shortDescription.trim();
  }

  try {
    // New products always start as 'draft' so they cannot be purchased until cover + PDF + metadata pass publishing checks.
    const product = await createProduct({
      slug: parsed.data.slug,
      title: parsed.data.title.trim(),
      subtitle: parsed.data.subtitle?.trim() || "",
      description: parsed.data.description?.trim() || "",
      priceCents: parsed.data.priceCents,
      status: "draft",
      coverImage: parsed.data.coverImage?.trim() || "",
      metadata,
    });

    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "product.create",
      targetType: "product",
      targetId: product.id,
      outcome: "success",
      detail: `Created draft "${product.title}" (${product.slug}, ${product.priceCents}c)`,
    }).catch(() => {});

    return NextResponse.json({ product: { ...product, assets: [] } }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create product." },
      { status: 400 }
    );
  }
}
