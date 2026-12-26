import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getOrderById, recordAdminAuditLog } from "@/lib/db/repository";
import { reconcilePendingOrderFromStripe } from "@/lib/stripe/reconcile";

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

  try {
    const result = await reconcilePendingOrderFromStripe(order);
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "order.reconcile",
      targetType: "order",
      targetId: order.id,
      outcome: result.outcome === "mismatch" ? "failure" : "success",
      detail: `${order.orderNumber}: ${result.outcome}`,
    });
    return NextResponse.json({
      ok: true,
      outcome: result.outcome,
      message: result.message,
      paymentStatus: result.order?.paymentStatus || order.paymentStatus,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Stripe reconciliation error";
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "order.reconcile",
      targetType: "order",
      targetId: order.id,
      outcome: "failure",
      detail: msg,
    });
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
