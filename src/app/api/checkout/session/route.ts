import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv, isTestEditionBlockedForCustomers, LiveStripeGuardError } from "@/lib/env";
import {
  attachStripeSessionToOrder,
  createPendingOrder,
  getActiveDigitalAssetForProduct,
  getProductById,
  getStoreSettings,
  updateOrderStatus,
} from "@/lib/db/repository";
import { getStripeClient } from "@/lib/stripe/client";
import { checkRateLimit } from "@/lib/rate-limit";
import { hashIp } from "@/lib/crypto";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import { detectCountryFromTrustedSources } from "@/lib/pricing/country";
import {
  FLAGSHIP_USD_UNIT_AMOUNT,
  productUsesLocalizedPricing,
  resolveProductPrice,
} from "@/lib/pricing/local-prices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkoutSchema = z.object({
  productId: z.string().min(1).max(120),
});

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = await checkRateLimit(`checkout:${hashIp(ip) || "local"}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many checkout requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  // Strictly validate only productId — ignore any client-supplied price, amount, currency, or country
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid productId is required." }, { status: 400 });
  }

  const settings = await getStoreSettings();
  if (settings.storeStatus === "maintenance" || !settings.checkoutEnabled) {
    return NextResponse.json(
      { error: "Checkout is temporarily unavailable. Please try again shortly." },
      { status: 503 }
    );
  }

  const product = await getProductById(parsed.data.productId);
  if (!product || product.status !== "active") {
    return NextResponse.json({ error: "This product is not currently available for purchase." }, { status: 404 });
  }

  const activeAsset = await getActiveDigitalAssetForProduct(product.id);
  if (!activeAsset || activeAsset.status !== "ready") {
    return NextResponse.json(
      { error: "The digital file for this product is not ready for fulfillment yet." },
      { status: 503 }
    );
  }

  let env;
  try {
    env = getEnv();
  } catch (err: unknown) {
    if (err instanceof LiveStripeGuardError) {
      return NextResponse.json({ error: "Live payment mode is locked." }, { status: 503 });
    }
    return NextResponse.json({ error: "Server configuration error." }, { status: 500 });
  }

  if (isTestEditionBlockedForCustomers(activeAsset.isTestEdition, env)) {
    return NextResponse.json(
      { error: "The digital file for this product is not ready for fulfillment yet." },
      { status: 503 }
    );
  }

  const stripe = getStripeClient();
  if (!stripe) {
    return NextResponse.json(
      {
        error:
          "Stripe test checkout is not configured yet. Add your Stripe sandbox STRIPE_SECRET_KEY (sk_test_...) in .env.local to test payments.",
        code: "stripe_unconfigured",
      },
      { status: 503 }
    );
  }

  const environmentMode = env.stripeMode === "live" ? "live" : "test";
  const buyerCountry = detectCountryFromTrustedSources({
    headers: request.headers,
    searchParams: new URL(request.url).searchParams,
  });
  const localPrice = resolveProductPrice(product, buyerCountry);
  const order = await createPendingOrder({
    productId: product.id,
    amountSubtotal: localPrice.unitAmount,
    currency: localPrice.currency,
    buyerCountry,
    environment: environmentMode,
  });

  try {
    // Only reuse STRIPE_PRICE_ID for the original flagship product at its original $6.99 USD price.
    // Localized charges always use authoritative server-side price_data so EUR tiers and
    // zero-decimal currencies cannot collapse into a single Price ID.
    const useConfiguredPriceId =
      Boolean(env.STRIPE_PRICE_ID) &&
      product.id === INITIAL_PRODUCT_ID &&
      product.priceCents === FLAGSHIP_USD_UNIT_AMOUNT &&
      localPrice.currency === "usd" &&
      localPrice.unitAmount === FLAGSHIP_USD_UNIT_AMOUNT &&
      productUsesLocalizedPricing(product);
    const lineItem = useConfiguredPriceId
      ? { price: env.STRIPE_PRICE_ID, quantity: 1 }
      : {
          price_data: {
            currency: localPrice.currency,
            unit_amount: localPrice.unitAmount,
            product_data: {
              name: product.title,
              description: "Digital PDF download with 40+ printable pages (44 pages total). No physical product will be shipped.",
            },
          },
          quantity: 1,
        };

    // Keep Adaptive Pricing on for default USD sessions so unlisted countries
    // (Canada, Australia, etc.) still see their local presentment currency.
    // Disable it only when we already priced the session in a local currency.
    const adaptivePricingEnabled = localPrice.currency === "usd";

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [lineItem],
      success_url: `${env.PUBLIC_APP_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.PUBLIC_APP_URL}/checkout/cancel`,
      customer_creation: "always",
      client_reference_id: order.id,
      adaptive_pricing: { enabled: adaptivePricingEnabled },
      metadata: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        productId: product.id,
        environment: environmentMode,
        buyerCountry,
        currency: localPrice.currency,
        unitAmount: String(localPrice.unitAmount),
      },
    });

    if (!session.url) {
      await updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
      return NextResponse.json(
        { error: "Unable to initiate Stripe Checkout URL." },
        { status: 502 }
      );
    }

    await attachStripeSessionToOrder(order.id, session.id);

    return NextResponse.json({
      checkoutUrl: session.url,
      sessionId: session.id,
      orderNumber: order.orderNumber,
      environment: environmentMode,
    });
  } catch (err: unknown) {
    console.error("[checkout/session] Failed to create Stripe Checkout session:", err instanceof Error ? err.message : "unknown");
    await updateOrderStatus(order.id, { paymentStatus: "payment_failed" });
    return NextResponse.json(
      { error: "Could not start checkout right now. Please try again." },
      { status: 502 }
    );
  }
}
