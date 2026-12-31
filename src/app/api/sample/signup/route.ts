import { NextResponse } from "next/server";
import { z } from "zod";
import { hashIp } from "@/lib/crypto";
import { upsertFreeSampleLead } from "@/lib/db/free-sample-leads";
import { getStoreSettings } from "@/lib/db/repository";
import { renderFreeSampleEmail, sendTransactionalEmail } from "@/lib/email/mailer";
import { getPublicAppUrl } from "@/lib/env";
import { createFreeSampleDownloadToken } from "@/lib/free-sample";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signupSchema = z.object({
  email: z.string().trim().email().max(200),
  marketingOptIn: z.boolean().optional().default(false),
  companyWebsite: z.string().max(200).optional().default(""),
  utmSource: z.string().max(80).optional().default(""),
  utmMedium: z.string().max(80).optional().default(""),
  utmCampaign: z.string().max(80).optional().default(""),
  referrerHost: z.string().max(120).optional().default(""),
});

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const ipLimit = await checkRateLimit(`sample-signup:${hashIp(ip) || "local"}`, 5, 10 * 60_000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: "Too many sample requests. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }

  if (parsed.data.companyWebsite.trim()) {
    return NextResponse.json({ error: "Unable to process this request." }, { status: 400 });
  }

  const email = parsed.data.email.toLowerCase();
  const lead = await upsertFreeSampleLead({
    email,
    marketingOptIn: Boolean(parsed.data.marketingOptIn),
    utmSource: parsed.data.utmSource,
    utmMedium: parsed.data.utmMedium,
    utmCampaign: parsed.data.utmCampaign,
    referrerHost: parsed.data.referrerHost,
  });

  const token = createFreeSampleDownloadToken(lead.id);
  const downloadPath = `/api/sample/download/${encodeURIComponent(token)}`;
  const samplePageUrl = `${getPublicAppUrl()}/sample/${encodeURIComponent(token)}`;

  // Re-reveal immediately on every valid submit. Re-send email at most 3 times per hour
  // so repeat requests stay within the free Resend tier.
  const emailLimit = await checkRateLimit(`sample-email:${email}`, 3, 60 * 60_000);
  if (emailLimit.allowed) {
    const settings = await getStoreSettings();
    const rendered = renderFreeSampleEmail({
      downloadPageUrl: samplePageUrl,
      supportEmail: settings.supportEmail,
    });
    await sendTransactionalEmail({
      orderId: null,
      emailType: "free_sample",
      to: lead.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  }

  return NextResponse.json({
    ok: true,
    downloadUrl: downloadPath,
    message: emailLimit.allowed
      ? "Your free sample is ready. We also emailed you a download link."
      : "Your free sample is ready. Check your inbox for the earlier download email.",
  });
}
