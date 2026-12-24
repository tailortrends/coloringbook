import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  getProductById,
  listDigitalAssetsForProduct,
  recordAdminAuditLog,
  updateProduct,
} from "@/lib/db/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateProductSchema = z.object({
  title: z.string().min(2).max(160).optional(),
  subtitle: z.string().max(200).optional(),
  description: z.string().max(4000).optional(),
  priceCents: z.number().int().min(50).max(100_000).optional(),
  status: z.enum(["active", "inactive", "draft"]).optional(),
  coverImage: z.string().min(1).max(300).optional(),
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

  const updated = await updateProduct(id, parsed.data);
  if (!updated) {
    return NextResponse.json({ error: "Product not found." }, { status: 404 });
  }

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "product.update",
    targetType: "product",
    targetId: updated.id,
    outcome: "success",
    detail: `Updated fields: ${Object.keys(parsed.data).join(", ")}`,
  });

  return NextResponse.json({
    product: {
      ...updated,
      assets: await listDigitalAssetsForProduct(updated.id),
    },
  });
}
