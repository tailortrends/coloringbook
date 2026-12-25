import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import {
  acknowledgeOperationalAlert,
  getEmailDiagnostics,
  listEmailOutbox,
  listOperationalAlerts,
  recordAdminAuditLog,
  retryEmailOutboxItem,
} from "@/lib/db/repository";
import { drainEmailOutbox } from "@/lib/email/outbox";
import { getEnv, isPlaceholderValue } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postActionSchema = z
  .object({
    action: z.enum(["drain", "retry"]).default("drain"),
    outboxId: z.string().min(4).max(120).optional(),
  })
  .refine((v) => v.action !== "retry" || Boolean(v.outboxId), {
    message: "outboxId is required when action is retry.",
  });

const patchActionSchema = z.object({
  action: z.literal("acknowledge_alert"),
  alertId: z.string().min(4).max(120),
});

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const env = getEnv();
  const [diagnostics, outbox, alerts] = await Promise.all([
    getEmailDiagnostics(),
    listEmailOutbox(100),
    listOperationalAlerts(100),
  ]);
  const resendReady =
    env.EMAIL_PROVIDER === "resend" &&
    Boolean(env.RESEND_API_KEY) &&
    !isPlaceholderValue(env.RESEND_API_KEY);

  const outboxSummary = {
    pending: outbox.filter((item) => item.status === "pending").length,
    processing: outbox.filter((item) => item.status === "processing").length,
    sent: outbox.filter((item) => item.status === "sent").length,
    failed: outbox.filter((item) => item.status === "failed").length,
    permanentFailed: outbox.filter((item) => item.status === "permanent_failed").length,
  };
  const unacknowledgedAlertCount = alerts.filter((a) => !a.acknowledgedAt).length;

  return NextResponse.json(
    {
      provider: env.EMAIL_PROVIDER,
      emailFrom: env.EMAIL_FROM,
      supportEmail: env.SUPPORT_EMAIL,
      resendReady,
      outboxSummary,
      unacknowledgedAlertCount,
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

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }
  }

  const parsed = postActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid email operations request." },
      { status: 400 }
    );
  }

  if (parsed.data.action === "retry" && parsed.data.outboxId) {
    const retry = await retryEmailOutboxItem(parsed.data.outboxId);
    if (retry.outcome === "not_found") {
      return NextResponse.json({ error: "Outbox item not found." }, { status: 404 });
    }
    if (retry.outcome === "in_progress") {
      return NextResponse.json(
        { error: "This email is currently being processed by another worker." },
        { status: 409 }
      );
    }
    if (retry.outcome === "already_sent") {
      await recordAdminAuditLog({
        actorEmail: auth.email,
        action: "email_outbox.retry",
        targetType: "email_outbox",
        targetId: parsed.data.outboxId,
        outcome: "success",
        detail: "already_sent (no duplicate dispatched)",
      }).catch(() => {});
      return NextResponse.json(
        { ok: true, idempotent: true, outcome: "already_sent" },
        { headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }

    const drainResult = await drainEmailOutbox({ limit: 10 });
    await recordAdminAuditLog({
      actorEmail: auth.email,
      action: "email_outbox.retry",
      targetType: "email_outbox",
      targetId: parsed.data.outboxId,
      outcome: drainResult.permanentFailed > 0 ? "failure" : "success",
      detail: `requeued; drained sent=${drainResult.sent} retried=${drainResult.retried} permanentFailed=${drainResult.permanentFailed}`,
    }).catch(() => {});

    return NextResponse.json(
      { ok: true, outcome: "requeued", result: drainResult },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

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
    { ok: true, outcome: "drained", result },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = patchActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid alert acknowledgement request." },
      { status: 400 }
    );
  }

  const res = await acknowledgeOperationalAlert(parsed.data.alertId);
  if (!res.found) {
    return NextResponse.json({ error: "Operational alert not found." }, { status: 404 });
  }

  await recordAdminAuditLog({
    actorEmail: auth.email,
    action: "operational_alert.acknowledge",
    targetType: "operational_alert",
    targetId: parsed.data.alertId,
    outcome: "success",
    detail: res.alreadyAcknowledged ? "already_acknowledged" : "acknowledged",
  }).catch(() => {});

  return NextResponse.json(
    { ok: true, idempotent: res.alreadyAcknowledged, alert: res.alert },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
