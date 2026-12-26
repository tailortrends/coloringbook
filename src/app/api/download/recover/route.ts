import { NextResponse } from "next/server";
import { z } from "zod";
import { hashIp } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import {
  findPaidOrdersByEmail,
  getActiveDigitalAssetForProduct,
  getProductById,
  getStoreSettings,
  issueEntitlementForOrder,
} from "@/lib/db/repository";
import { renderRecoveryEmail, sendTransactionalEmail } from "@/lib/email/mailer";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const recoverSchema = z.object({
  email: z.string().email().max(200),
});

const GENERIC_MESSAGE =
  "If a completed purchase matches that email address, we've sent a new secure download link. Please check your inbox and spam folder.";

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = await checkRateLimit(`recover:${hashIp(ip) || "local"}`, 5, 10 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many recovery requests. Please wait a few minutes before trying again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }

  const parsed = recoverSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const paidOrders = await findPaidOrdersByEmail(email);

  // Always return the same generic response to prevent email enumeration
  if (paidOrders.length > 0) {
    const order = paidOrders[0];
    const product = await getProductById(order.productId);
    const asset = await getActiveDigitalAssetForProduct(order.productId);
    if (product && asset) {
      const settings = await getStoreSettings();
      const env = getEnv();
      const issued = await issueEntitlementForOrder({
        orderId: order.id,
        digitalAssetId: asset.id,
        revokeExisting: true,
      });
      const downloadPageUrl = `${env.PUBLIC_APP_URL}/download/${issued.rawToken}`;
      const tpl = renderRecoveryEmail({
        productTitle: product.title,
        orderNumber: order.orderNumber,
        downloadPageUrl,
        supportEmail: settings.supportEmail,
        expiryDays: settings.downloadExpiryDays,
      });
      await sendTransactionalEmail({
        orderId: order.id,
        emailType: "download_recovery",
        to: email,
        ...tpl,
      });
    }
  }

  return NextResponse.json({ ok: true, message: GENERIC_MESSAGE });
}
