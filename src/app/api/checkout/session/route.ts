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

  // Strictly validate only productId — ignore any client-supplied price or amount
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
  const order = await createPendingOrder({
    productId: product.id,
    amountSubtotal: product.priceCents,
    currency: product.currency,
    environment: environmentMode,
  });

  try {
    // Only reuse STRIPE_PRICE_ID for the original flagship product at its original $6.99 price.
    // Newly created or repriced books ALWAYS use authoritative server-side price_data.
    const useConfiguredPriceId =
      Boolean(env.STRIPE_PRICE_ID) &&
      product.id === INITIAL_PRODUCT_ID &&
      product.priceCents === 699;
    const lineItem = useConfiguredPriceId
      ? { price: env.STRIPE_PRICE_ID, quantity: 1 }
      : {
          price_data: {
            currency: product.currency.toLowerCase(),
            unit_amount: product.priceCents, // Authoritative server-side integer cents
            product_data: {
              name: product.title,
              description: "Digital PDF download with 40+ printable pages (44 pages total). No physical product will be shipped.",
            },
          },
          quantity: 1,
        };

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [lineItem],
      success_url: `${env.PUBLIC_APP_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.PUBLIC_APP_URL}/checkout/cancel`,
      customer_creation: "always",
      client_reference_id: order.id,
      metadata: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        productId: product.id,
        environment: environmentMode,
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
