import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import {
  getActiveDigitalAssetForProduct,
  getOrderById,
  getProductById,
  getStoreSettings,
  issueEntitlementForOrder,
} from "@/lib/db/repository";
import { renderPurchaseEmail, sendTransactionalEmail } from "@/lib/email/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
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
  if (order.paymentStatus !== "paid") {
    return NextResponse.json(
      { error: "Cannot send a download email for an unpaid or revoked order." },
      { status: 400 }
    );
  }
  if (!order.customerEmail) {
    return NextResponse.json({ error: "Order has no customer email address." }, { status: 400 });
  }

  const asset = await getActiveDigitalAssetForProduct(order.productId);
  const product = await getProductById(order.productId);
  if (!asset || !product) {
    return NextResponse.json({ error: "Product digital asset is unavailable." }, { status: 503 });
  }

  const settings = await getStoreSettings();
  const env = getEnv();
  const { rawToken } = await issueEntitlementForOrder({
    orderId: order.id,
    digitalAssetId: asset.id,
    revokeExisting: true,
  });

  const tpl = renderPurchaseEmail({
    productTitle: product.title,
    orderNumber: order.orderNumber,
    downloadPageUrl: `${env.PUBLIC_APP_URL}/download/${rawToken}`,
    supportEmail: settings.supportEmail,
    expiryDays: settings.downloadExpiryDays,
    maxDownloads: settings.maxDownloads,
  });

  const delivery = await sendTransactionalEmail({
    orderId: order.id,
    emailType: "purchase_confirmation",
    to: order.customerEmail,
    ...tpl,
  });

  return NextResponse.json({ ok: true, delivery });
}
