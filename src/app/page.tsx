import { StorefrontView } from "@/components/StorefrontView";
import { INITIAL_PRODUCT_SLUG } from "@/lib/db/schema";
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

export default async function HomePage(context: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const product = await getProductBySlug(INITIAL_PRODUCT_SLUG);
  const settings = await getStoreSettings();
  const env = getEnv();
  const searchParams = await context.searchParams;
  const buyerCountry = await detectVisitorCountry({ searchParams });

  if (!product) {
    return (
      <main id="main-content" className="page-shell">
        <div className="container narrow card-surface">
          <h1>Storefront unavailable</h1>
          <p>The initial product has not been seeded yet.</p>
        </div>
      </main>
    );
  }

  const asset = toPublicAssetSummary(await getActiveDigitalAssetForProduct(product.id));
  const catalogProducts = (await listProducts()).filter(
    (p) => p.status === "active" && p.id !== product.id
  );
  const localPrice = resolveProductPrice(product, buyerCountry);
  return (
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
  );
}
