import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  countAllowedDownloadsForOrder,
  getDigitalAssetById,
  getOrderById,
  getProductById,
  getStoreSettings,
  listDownloadEventsForOrder,
  listEmailDeliveriesForOrder,
  listEntitlementsForOrder,
  listRecentWebhookEvents,
  redactStripeId,
} from "@/lib/db/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const order = getOrderById(id);
  if (!order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  const product = getProductById(order.productId);
  const settings = getStoreSettings();
  const allowedDownloads = countAllowedDownloadsForOrder(order.id);
  const entitlements = listEntitlementsForOrder(order.id).map((e) => {
    const asset = getDigitalAssetById(e.digitalAssetId);
    return {
      id: e.id,
      digitalAssetId: e.digitalAssetId,
      status: e.status,
      expiresAt: e.expiresAt,
      maximumDownloads: e.maximumDownloads,
      downloadCount: e.downloadCount,
      createdAt: e.createdAt,
      revokedAt: e.revokedAt,
      lastDownloadedAt: e.lastDownloadedAt,
      assetVersion: asset?.version ?? null,
      assetFilename: asset?.originalFilename ?? null,
      assetIsTest: asset?.isTestEdition ?? false,
    };
  });

  return NextResponse.json(
    {
      order: {
        ...order,
        stripeCheckoutSessionId: null,
        stripePaymentIntentId: null,
        stripeCheckoutSessionRedacted: redactStripeId(order.stripeCheckoutSessionId),
        stripePaymentIntentRedacted: redactStripeId(order.stripePaymentIntentId),
      },
      productTitle: product?.title || order.productId,
      downloadsUsed: allowedDownloads,
      downloadsRemaining: Math.max(0, settings.maxDownloads - allowedDownloads),
      maxDownloads: settings.maxDownloads,
      entitlements,
      downloadEvents: listDownloadEventsForOrder(order.id),
      emailDeliveries: listEmailDeliveriesForOrder(order.id),
      recentWebhookEvents: listRecentWebhookEvents(10),
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
