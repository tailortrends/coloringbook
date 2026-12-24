import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import {
  countAllowedDownloadsForOrder,
  getActiveDigitalAssetForProduct,
  getOrderById,
  getOrderBySessionId,
  getProductById,
  getStoreSettings,
  issueEntitlementForOrder,
  listEmailDeliveriesForOrder,
} from "@/lib/db/repository";
import { reconcilePendingOrderFromStripe } from "@/lib/stripe/reconcile";
import { formatUsd } from "@/lib/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(request: Request) {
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

  // Authoritative server-side reconciliation against Stripe when order is still pending
  // (e.g., delayed webhook or local dev without active webhook forwarding)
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
        amountFormatted: formatUsd(order.amountTotal),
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

  // Order is PAID — issue a short-lived browser access token WITHOUT revoking the
  // customer's long-lived email entitlement, while enforcing the order-level download cap.
  const emails = await listEmailDeliveriesForOrder(order.id);
  const confirmationEmail = emails.find((e) => e.emailType === "purchase_confirmation");
  const asset = await getActiveDigitalAssetForProduct(order.productId);
  const allowedDownloads = await countAllowedDownloadsForOrder(order.id);
  const downloadsRemaining = Math.max(0, settings.maxDownloads - allowedDownloads);

  let downloadPageUrl: string | null = null;
  if (asset && asset.status === "ready" && downloadsRemaining > 0) {
    const browserAccess = await issueEntitlementForOrder({
      orderId: order.id,
      digitalAssetId: asset.id,
      revokeExisting: false,
      expiryMinutes: 120,
    });
    downloadPageUrl = `/download/${browserAccess.rawToken}`;
  }

  return NextResponse.json(
    {
      status: "paid",
      orderNumber: order.orderNumber,
      productTitle,
      amountFormatted: formatUsd(order.amountTotal),
      environment: order.environment,
      paidAt: order.paidAt,
      downloadPageUrl,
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
