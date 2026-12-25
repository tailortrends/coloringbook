import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import {
  getEmailDiagnostics,
  listEmailOutbox,
  listOperationalAlerts,
  recordAdminAuditLog,
} from "@/lib/db/repository";
import { drainEmailOutbox } from "@/lib/email/outbox";
import { getEnv, isPlaceholderValue } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const env = getEnv();
  const [diagnostics, outbox, alerts] = await Promise.all([
    getEmailDiagnostics(),
    listEmailOutbox(50),
    listOperationalAlerts(50),
  ]);
  const resendReady =
    env.EMAIL_PROVIDER === "resend" &&
    Boolean(env.RESEND_API_KEY) &&
    !isPlaceholderValue(env.RESEND_API_KEY);

  return NextResponse.json(
    {
      provider: env.EMAIL_PROVIDER,
      emailFrom: env.EMAIL_FROM,
      supportEmail: env.SUPPORT_EMAIL,
      resendReady,
      outbox,
      alerts,
      ...diagnostics,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const result = await drainEmailOutbox({ limit: 10 });
  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "email_outbox.drain",
    targetType: "email_outbox",
    targetId: null,
    outcome: result.permanentFailed > 0 ? "failure" : "success",
    detail: `claimed=${result.claimed} sent=${result.sent} retried=${result.retried} permanentFailed=${result.permanentFailed}`,
  }).catch(() => {});

  return NextResponse.json(
    { ok: true, result },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
