import { NextResponse } from "next/server";
import { hashIp } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import {
  countAllowedDownloadsForOrder,
  getActiveDigitalAssetForProduct,
  getOrderById,
  getOrderBySessionId,
  getProductById,
  getStoreSettings,
  issueBrowserEntitlementBounded,
  listEmailDeliveriesForOrder,
} from "@/lib/db/repository";
import { checkRateLimit } from "@/lib/rate-limit";
import { reconcilePendingOrderFromStripe } from "@/lib/stripe/reconcile";
import { formatMoney } from "@/lib/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = await checkRateLimit(`checkout_status:${hashIp(ip) || "local"}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { status: "rate_limited", message: "Too many status checks. Please wait a moment." },
      { status: 429, headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const url = new URL(request.url);
  const sessionId = (url.searchParams.get("session_id") || "").trim();

  if (!sessionId || sessionId.length < 8 || sessionId.length > 200) {
    return NextResponse.json(
      { status: "invalid", message: "Missing or invalid checkout session ID." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let order = await getOrderBySessionId(sessionId);
  if (!order) {
    return NextResponse.json(
      {
        status: "not_found",
        message: "We could not find an order for this checkout session.",
      },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  let reconcileNote: string | null = null;
  if (order.paymentStatus === "pending") {
    try {
      const reconciled = await reconcilePendingOrderFromStripe(order);
      if (reconciled.outcome === "mismatch") {
        return NextResponse.json(
          {
            status: "failed",
            orderNumber: order.orderNumber,
            message:
              "Payment details could not be verified automatically. Please contact support with your order reference.",
          },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
      if (reconciled.order) {
        order = reconciled.order;
      } else {
        order = (await getOrderById(order.id)) || order;
      }
    } catch (err: unknown) {
      console.warn(
        "[checkout/status] Stripe reconciliation deferred:",
        err instanceof Error ? err.message : "unknown"
      );
      reconcileNote =
        "We're still waiting to confirm payment status with Stripe. Please click Check Status Again in a moment.";
    }
  }

  const env = getEnv();
  const product = await getProductById(order.productId);
  const settings = await getStoreSettings();
  const productTitle = product?.title || "Space Explorers: The Great Cosmic Adventure";

  if (order.paymentStatus === "pending") {
    return NextResponse.json(
      {
        status: "pending",
        orderNumber: order.orderNumber,
        productTitle,
        amountFormatted: formatMoney(order.amountTotal, order.currency),
        environment: order.environment,
        emailProvider: env.EMAIL_PROVIDER,
        supportEmail: settings.supportEmail,
        message:
          reconcileNote ||
          "We're confirming your payment. This usually takes a moment. Please keep this page open or use Check Status Again below.",
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  if (order.paymentStatus === "expired") {
    return NextResponse.json(
      {
        status: "expired",
        orderNumber: order.orderNumber,
        productTitle,
        environment: order.environment,
        supportEmail: settings.supportEmail,
        message:
          "This checkout session expired before payment was completed. No download has been unlocked.",
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  if (order.paymentStatus === "payment_failed") {
    return NextResponse.json(
      {
        status: "failed",
        orderNumber: order.orderNumber,
        productTitle,
        environment: order.environment,
        supportEmail: settings.supportEmail,
        message: "Payment was not completed. No download has been unlocked.",
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  if (order.paymentStatus === "refunded" || order.paymentStatus === "disputed") {
    return NextResponse.json(
      {
        status: order.paymentStatus,
        orderNumber: order.orderNumber,
        productTitle,
        environment: order.environment,
        supportEmail: settings.supportEmail,
        message:
          "This order is no longer eligible for download access. Contact support if you need help.",
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  // F-07: Order is PAID — issue bounded browser access ONLY within 24h of paid_at
  // and capped at 5 browser tokens per order (never touching email/recovery links).
  const emails = await listEmailDeliveriesForOrder(order.id);
  const confirmationEmail = emails.find((e) => e.emailType === "purchase_confirmation");
  const asset = await getActiveDigitalAssetForProduct(order.productId);
  const allowedDownloads = await countAllowedDownloadsForOrder(order.id);
  const downloadsRemaining = Math.max(0, settings.maxDownloads - allowedDownloads);

  let downloadPageUrl: string | null = null;
  let accessNote: string | null = null;
  if (asset && asset.status === "ready" && downloadsRemaining > 0) {
    const browserAccess = await issueBrowserEntitlementBounded({
      order,
      digitalAssetId: asset.id,
      maxAgeHours: 24,
      maxBrowserTokens: 5,
      expiryMinutes: 120,
    });
    if (browserAccess.ok) {
      downloadPageUrl = `/download/${browserAccess.rawToken}`;
    } else {
      accessNote =
        browserAccess.reason === "window_expired"
          ? "Direct browser access from this checkout link has expired. Use the download link in your email or visit Download Recovery."
          : "This checkout page has reached its temporary link limit. Use the link in your email or visit Download Recovery.";
    }
  }

  return NextResponse.json(
    {
      status: "paid",
      orderNumber: order.orderNumber,
      productTitle,
      amountFormatted: formatMoney(order.amountTotal, order.currency),
      environment: order.environment,
      paidAt: order.paidAt,
      downloadPageUrl,
      accessNote,
      downloadsRemaining,
      maxDownloads: settings.maxDownloads,
      emailProvider: env.EMAIL_PROVIDER,
      emailStatus: confirmationEmail?.deliveryStatus || "not_sent",
      supportEmail: settings.supportEmail,
      fileMetadata: asset
        ? {
            format: "PDF",
            sizeBytes: asset.sizeBytes,
            pageCount: asset.pageCount,
            isTestEdition: asset.isTestEdition,
          }
        : null,
    },
    { headers: NO_STORE_HEADERS }
  );
}
