import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StorefrontView } from "@/components/StorefrontView";
import { getAuthenticatedAdmin } from "@/lib/auth/session";
import {
  getActiveDigitalAssetForProduct,
  getProductBySlug,
  getStoreSettings,
  listProducts,
  toPublicAssetSummary,
} from "@/lib/db/repository";
import { getEnv, isCustomerFacingProduction } from "@/lib/env";
import { detectVisitorCountry } from "@/lib/pricing/country";
import { resolveProductPrice } from "@/lib/pricing/local-prices";

export const dynamic = "force-dynamic";

export async function generateMetadata(context: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { slug } = await context.params;
  const searchParams = await context.searchParams;
  const product = await getProductBySlug(slug);
  if (!product || product.status !== "active") {
    return {
      title: "Product Preview",
      robots: { index: false, follow: false },
    };
  }
  const buyerCountry = await detectVisitorCountry({ searchParams });
  const localPrice = resolveProductPrice(product, buyerCountry);
  return {
    title: `${product.title} (${localPrice.formatted})`,
    description: `${product.description} Digital PDF download with 40+ printable pages (44 pages total). No physical product shipped.`,
    alternates: { canonical: `/products/${product.slug}` },
  };
}

export default async function ProductPage(context: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await context.params;
  const searchParams = await context.searchParams;
  const product = await getProductBySlug(slug);
  if (!product) notFound();

  let isAdminPreview = false;
  if (product.status !== "active") {
    const admin = await getAuthenticatedAdmin();
    if (!admin) notFound();
    isAdminPreview = true;
  }

  const settings = await getStoreSettings();
  const env = getEnv();
  const asset = toPublicAssetSummary(await getActiveDigitalAssetForProduct(product.id));
  const catalogProducts = (await listProducts()).filter(
    (p) => p.status === "active" && p.id !== product.id
  );
  const buyerCountry = await detectVisitorCountry({ searchParams });
  const localPrice = resolveProductPrice(product, buyerCountry);

  return (
    <>
      {isAdminPreview && (
        <div
          role="status"
          style={{
            background: "#3b2c0a",
            color: "#ffdb57",
            borderBottom: "1px solid #8a6b1d",
            padding: "0.65rem 1rem",
            textAlign: "center",
            fontSize: "0.88rem",
            fontWeight: 700,
          }}
        >
          ADMIN PREVIEW — Status: {product.status.toUpperCase()} (hidden from customers and not purchasable until published)
        </div>
      )}
      <StorefrontView
        product={product}
        asset={asset}
        settings={settings}
        showTestBanner={env.stripeMode !== "live"}
        catalogProducts={catalogProducts}
        blockTestEdition={isCustomerFacingProduction(env)}
        localPrice={localPrice}
        buyerCountry={buyerCountry}
      />
    </>
  );
}
