import { NextResponse } from "next/server";
import {
  getActiveDigitalAssetForProduct,
  getProductBySlug,
  toPublicAssetSummary,
} from "@/lib/db/repository";
import { detectCountryFromTrustedSources } from "@/lib/pricing/country";
import { resolveProductPrice } from "@/lib/pricing/local-prices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const product = await getProductBySlug(slug);
  if (!product || product.status !== "active") {
    return NextResponse.json({ error: "Product not found." }, { status: 404 });
  }

  const activeAsset = await getActiveDigitalAssetForProduct(product.id);
  const buyerCountry = detectCountryFromTrustedSources({
    headers: request.headers,
    searchParams: new URL(request.url).searchParams,
  });
  const localPrice = resolveProductPrice(product, buyerCountry);
  return NextResponse.json({
    product: {
      id: product.id,
      slug: product.slug,
      title: product.title,
      subtitle: product.subtitle,
      description: product.description,
      priceCents: product.priceCents,
      currency: product.currency,
      localPrice: {
        country: buyerCountry,
        currency: localPrice.currency,
        unitAmount: localPrice.unitAmount,
        formatted: localPrice.formatted,
      },
      status: product.status,
      productType: product.productType,
      deliveryType: product.deliveryType,
      coverImage: product.coverImage,
      galleryImages: product.galleryImages,
      previewImages: product.previewImages,
      metadata: product.metadata,
      digitalAsset: toPublicAssetSummary(activeAsset),
    },
  });
}
