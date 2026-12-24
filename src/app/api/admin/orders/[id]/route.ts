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
  const order = await getOrderById(id);
  if (!order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  const product = await getProductById(order.productId);
  const settings = await getStoreSettings();
  const allowedDownloads = await countAllowedDownloadsForOrder(order.id);
  const rawEntitlements = await listEntitlementsForOrder(order.id);
  const entitlements = await Promise.all(
    rawEntitlements.map(async (e) => {
      const asset = await getDigitalAssetById(e.digitalAssetId);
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
    })
  );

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
      downloadEvents: await listDownloadEventsForOrder(order.id),
      emailDeliveries: await listEmailDeliveriesForOrder(order.id),
      recentWebhookEvents: await listRecentWebhookEvents(10),
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
