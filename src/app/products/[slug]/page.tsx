import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StorefrontView } from "@/components/StorefrontView";
import {
  getActiveDigitalAssetForProduct,
  getProductBySlug,
  getStoreSettings,
  toPublicAssetSummary,
} from "@/lib/db/repository";
import { getEnv } from "@/lib/env";
import { formatUsd } from "@/lib/money";

export const dynamic = "force-dynamic";

export async function generateMetadata(context: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await context.params;
  const product = await getProductBySlug(slug);
  if (!product) return { title: "Product Not Found" };
  return {
    title: `${product.title} (${formatUsd(product.priceCents)})`,
    description: `${product.description} Digital PDF download. No physical product shipped.`,
    alternates: { canonical: `/products/${product.slug}` },
  };
}

export default async function ProductPage(context: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await context.params;
  const product = await getProductBySlug(slug);
  if (!product) notFound();

  const settings = await getStoreSettings();
  const env = getEnv();
  const asset = toPublicAssetSummary(await getActiveDigitalAssetForProduct(product.id));

  return (
    <StorefrontView
      product={product}
      asset={asset}
      settings={settings}
      showTestBanner={env.stripeMode !== "live"}
    />
  );
}
