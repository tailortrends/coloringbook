import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import {
  getActiveDigitalAssetForProduct,
  getOrderById,
  issueEntitlementForOrder,
} from "@/lib/db/repository";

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
      { error: "Cannot issue download access for an unpaid or revoked order." },
      { status: 400 }
    );
  }

  const asset = await getActiveDigitalAssetForProduct(order.productId);
  if (!asset) {
    return NextResponse.json({ error: "No active digital asset found for product." }, { status: 503 });
  }

  const { entitlement, rawToken } = await issueEntitlementForOrder({
    orderId: order.id,
    digitalAssetId: asset.id,
    revokeExisting: true,
  });

  const env = getEnv();
  return NextResponse.json({
    ok: true,
    entitlementId: entitlement.id,
    expiresAt: entitlement.expiresAt,
    downloadPageUrl: `${env.PUBLIC_APP_URL}/download/${rawToken}`,
  });
}
