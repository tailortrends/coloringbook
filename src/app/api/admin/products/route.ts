import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  createProduct,
  listDigitalAssetsForProduct,
  listProducts,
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
  description: z.string().max(4000).optional(),
  priceCents: z.number().int().min(50).max(100_000),
  status: z.enum(["active", "inactive", "draft"]).optional(),
  coverImage: z.string().min(1).max(300),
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

  try {
    const product = await createProduct(parsed.data);
    return NextResponse.json({ product }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create product." },
      { status: 400 }
    );
  }
}
