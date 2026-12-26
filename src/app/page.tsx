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

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const product = await getProductBySlug(INITIAL_PRODUCT_SLUG);
  const settings = await getStoreSettings();
  const env = getEnv();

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
  return (
    <StorefrontView
      product={product}
      asset={asset}
      settings={settings}
      showTestBanner={env.stripeMode !== "live"}
      catalogProducts={catalogProducts}
      blockTestEdition={isCustomerFacingProduction(env)}
    />
  );
}
