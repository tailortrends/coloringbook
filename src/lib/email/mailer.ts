import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { recordEmailDelivery } from "@/lib/db/repository";
import type { EmailDeliveryRecord } from "@/lib/types";

interface SendEmailInput {
  orderId: string | null;
  emailType: EmailDeliveryRecord["emailType"];
  to: string;
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function wrapEmailLayout(title: string, bodyHtml: string, supportEmail: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:24px;background:#090a22;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#f7f6ff;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#161742;border:1px solid #3c3a7a;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:24px 28px;background:#101132;border-bottom:1px solid #2b295e;">
        <span style="font-size:18px;font-weight:800;color:#ffdb57;">✦ TailorMade Coloring Book</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;line-height:1.6;color:#e7e4f8;">
        ${bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:18px 28px;background:#101132;border-top:1px solid #2b295e;font-size:12px;color:#9d96cb;">
        Tailor Trends LLC • Digital Download Storefront<br>
        Questions? Email <a href="mailto:${escapeHtml(supportEmail)}" style="color:#5ce1f6;">${escapeHtml(supportEmail)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderPurchaseEmail(params: {
  productTitle: string;
  orderNumber: string;
  downloadPageUrl: string;
  supportEmail: string;
  expiryDays: number;
  maxDownloads: number;
  refundPolicyUrl?: string;
}): { subject: string; html: string; text: string } {
  const subject = `Your ${params.productTitle} Is Ready!`;
  let derivedRefundUrl = params.refundPolicyUrl || "";
  if (!derivedRefundUrl) {
    try {
      derivedRefundUrl = `${new URL(params.downloadPageUrl).origin}/refunds`;
    } catch {
      derivedRefundUrl = "https://www.tailormadecoloringbook.com/refunds";
    }
  }
  const body = `
    <h1 style="margin:0 0 12px;font-size:24px;color:#ffdb57;">Thank you for your purchase!</h1>
    <p style="margin:0 0 16px;">Your digital edition of <strong>${escapeHtml(params.productTitle)}</strong> is ready to download.</p>
    <p style="margin:0 0 16px;font-size:14px;color:#c9c3ec;">Order number: <strong style="color:#ffffff;">${escapeHtml(params.orderNumber)}</strong></p>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(params.downloadPageUrl)}" style="display:inline-block;padding:13px 24px;border-radius:999px;background:#ffdb57;color:#171433;font-weight:800;text-decoration:none;">
        Access Your Download
      </a>
    </p>
    <p style="margin:0 0 10px;font-size:14px;"><strong>Important details:</strong></p>
    <ul style="margin:0 0 16px;padding-left:20px;font-size:14px;color:#c9c3ec;">
      <li>This is a digital PDF download with 40+ printable pages (44 pages total). No physical book will be shipped.</li>
      <li>Open the file in any standard PDF reader and print only the pages you want.</li>
      <li>Your link stays active for up to ${params.expiryDays} days (${params.maxDownloads} downloads).</li>
      <li>Sales are generally final after successful download. See our <a href="${escapeHtml(derivedRefundUrl)}" style="color:#5ce1f6;">Refund Policy</a>.</li>
    </ul>
    <p style="margin:0;font-size:13px;color:#9d96cb;">If this link expires or you lose this email, visit Download Recovery with your checkout email. Eligible completed purchases can receive a fresh secure access link.</p>
  `;
  const text = [
    "Thank you for your purchase!",
    "",
    `Your digital edition of ${params.productTitle} is ready.`,
    `Order number: ${params.orderNumber}`,
    `Download page: ${params.downloadPageUrl}`,
    "",
    "This is a digital PDF download with 40+ printable pages (44 pages total). No physical book will be shipped.",
    `Your link stays active for up to ${params.expiryDays} days (${params.maxDownloads} downloads).`,
    `Sales are generally final after successful download. Refund Policy: ${derivedRefundUrl}`,
    `Need help? Contact ${params.supportEmail}`,
  ].join("\n");

  return {
    subject,
    html: wrapEmailLayout(subject, body, params.supportEmail),
    text,
  };
}

export function renderRecoveryEmail(params: {
  productTitle: string;
  orderNumber: string;
  downloadPageUrl: string;
  supportEmail: string;
  expiryDays: number;
}): { subject: string; html: string; text: string } {
  const subject = "Your TailorMade Coloring Book Download Link";
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;color:#ffdb57;">Here is your new download link</h1>
    <p style="margin:0 0 14px;">We received a request to restore access for <strong>${escapeHtml(params.productTitle)}</strong>.</p>
    <p style="margin:0 0 16px;font-size:14px;color:#c9c3ec;">Order number: <strong style="color:#ffffff;">${escapeHtml(params.orderNumber)}</strong></p>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(params.downloadPageUrl)}" style="display:inline-block;padding:13px 24px;border-radius:999px;background:#ffdb57;color:#171433;font-weight:800;text-decoration:none;">
        Open Secure Download Page
      </a>
    </p>
    <p style="margin:0;font-size:13px;color:#9d96cb;">This new link replaces any previous link for this order and starts a new ${params.expiryDays}-day download window. If you didn't request this, you can safely ignore this email.</p>
  `;
  const text = [
    "Here is your new download link.",
    `Product: ${params.productTitle}`,
    `Order number: ${params.orderNumber}`,
    `Download page: ${params.downloadPageUrl}`,
    `This link stays active for ${params.expiryDays} days.`,
    `Support: ${params.supportEmail}`,
  ].join("\n");

  return {
    subject,
    html: wrapEmailLayout(subject, body, params.supportEmail),
    text,
  };
}

export function renderOwnerOrderEmail(params: {
  orderNumber: string;
  productTitle: string;
  amountFormatted: string;
  environment: "test" | "live";
  supportEmail: string;
}): { subject: string; html: string; text: string } {
  const prefix = params.environment === "test" ? "[TEST] " : "";
  const subject = `${prefix}New Order ${params.orderNumber} (${params.amountFormatted})`;
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;color:#5ce1f6;">${escapeHtml(prefix)}New digital order confirmed</h1>
    <p style="margin:0 0 8px;">Order: <strong>${escapeHtml(params.orderNumber)}</strong></p>
    <p style="margin:0 0 8px;">Product: ${escapeHtml(params.productTitle)}</p>
    <p style="margin:0 0 8px;">Total: <strong>${escapeHtml(params.amountFormatted)}</strong></p>
    <p style="margin:0;">Environment: <strong>${escapeHtml(params.environment.toUpperCase())}</strong></p>
  `;
  const text = `${prefix}New order ${params.orderNumber}\nProduct: ${params.productTitle}\nTotal: ${params.amountFormatted}\nEnvironment: ${params.environment}`;
  return {
    subject,
    html: wrapEmailLayout(subject, body, params.supportEmail),
    text,
  };
}

export function renderFreeSampleEmail(params: {
  downloadPageUrl: string;
  supportEmail: string;
}): { subject: string; html: string; text: string } {
  const subject = "Your free Space Explorers sample pages";
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;color:#ffdb57;">Your free sample is ready</h1>
    <p style="margin:0 0 16px;">Here are 3 printable Space Explorers pages you can color at home.</p>
    <p style="margin:24px 0;">
      <a href="${escapeHtml(params.downloadPageUrl)}" style="display:inline-block;padding:13px 24px;border-radius:999px;background:#ffdb57;color:#171433;font-weight:800;text-decoration:none;">
        Download the free sample
      </a>
    </p>
    <p style="margin:0;font-size:13px;color:#9d96cb;">This link stays active for 48 hours. If it expires, request the sample again from the website.</p>
  `;
  const text = [
    "Your free Space Explorers sample is ready.",
    `Download: ${params.downloadPageUrl}`,
    "This link stays active for 48 hours.",
    `Need help? Contact ${params.supportEmail}`,
  ].join("\n");
  return {
    subject,
    html: wrapEmailLayout(subject, body, params.supportEmail),
    text,
  };
}

export async function sendTransactionalEmail(input: SendEmailInput): Promise<EmailDeliveryRecord> {
  const env = getEnv();

  if (env.EMAIL_PROVIDER === "resend" && env.RESEND_API_KEY) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
          reply_to: env.SUPPORT_EMAIL,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "Unknown error");
        return await recordEmailDelivery({
          orderId: input.orderId,
          emailType: input.emailType,
          recipient: input.to,
          deliveryStatus: "failed",
          failureReason: `Resend HTTP ${response.status}: ${errBody.slice(0, 180)}`,
        });
      }

      const data = (await response.json()) as { id?: string };
      return await recordEmailDelivery({
        orderId: input.orderId,
        emailType: input.emailType,
        recipient: input.to,
        deliveryStatus: "accepted",
        providerMessageId: data.id || null,
      });
    } catch (err: unknown) {
      return await recordEmailDelivery({
        orderId: input.orderId,
        emailType: input.emailType,
        recipient: input.to,
        deliveryStatus: "failed",
        failureReason: err instanceof Error ? err.message.slice(0, 180) : "Email send failed",
      });
    }
  }

  // Local simulation mode (no external email sent, no charges incurred)
  try {
    const msgId = `local_${crypto.randomUUID()}`;
    if (!env.isVercel) {
      const outboxDir = path.resolve(process.cwd(), ".local-outbox");
      await fs.mkdir(outboxDir, { recursive: true });
      const base = `${new Date().toISOString().replace(/[:.]/g, "-")}_${input.emailType}_${msgId}`;
      await fs.writeFile(
        path.join(outboxDir, `${base}.json`),
        JSON.stringify(
          {
            id: msgId,
            emailType: input.emailType,
            to: input.to,
            subject: input.subject,
            createdAt: new Date().toISOString(),
            note: "Simulated local email delivery. Configure RESEND_API_KEY and EMAIL_PROVIDER=resend to send real emails.",
          },
          null,
          2
        ),
        { mode: 0o600 }
      );
      await fs.writeFile(path.join(outboxDir, `${base}.html`), input.html, { mode: 0o600 });
    }

    return await recordEmailDelivery({
      orderId: input.orderId,
      emailType: input.emailType,
      recipient: input.to,
      deliveryStatus: "simulated",
      providerMessageId: msgId,
    });
  } catch (err: unknown) {
    return await recordEmailDelivery({
      orderId: input.orderId,
      emailType: input.emailType,
      recipient: input.to,
      deliveryStatus: "failed",
      failureReason: err instanceof Error ? err.message.slice(0, 180) : "Local outbox write failed",
    });
  }
}
