import { NextResponse } from "next/server";
import { z } from "zod";
import { hashIp } from "@/lib/crypto";
import { getEnv, isValidScryptHash } from "@/lib/env";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordAdminAuditLog } from "@/lib/db/repository";
import {
  ADMIN_COOKIE_NAME,
  createAdminSession,
  verifyAdminCredentials,
  verifySameOrigin,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Cross-origin sign-in request rejected." },
      { status: 403 }
    );
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = await checkRateLimit(`admin_login:${hashIp(ip) || "local"}`, 10, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait 15 minutes and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const env = getEnv();
  if (!env.ADMIN_PASSWORD_HASH || !isValidScryptHash(env.ADMIN_PASSWORD_HASH)) {
    return NextResponse.json(
      {
        error:
          "Admin password hash is missing or malformed (must be scrypt format). Run `npm run admin:set-password` in your terminal, then restart the server.",
        code: "admin_password_invalid",
      },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid email and password are required." }, { status: 400 });
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  if (!verifyAdminCredentials(normalizedEmail, parsed.data.password)) {
    await recordAdminAuditLog({
      actorEmail: normalizedEmail,
      action: "admin.login",
      targetType: "session",
      outcome: "failure",
      detail: "Invalid credentials",
    });
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }

  const { cookieValue, expiresAt } = await createAdminSession(normalizedEmail);
  await recordAdminAuditLog({
    actorEmail: normalizedEmail,
    action: "admin.login",
    targetType: "session",
    outcome: "success",
  });

  const response = NextResponse.json({ ok: true, email: normalizedEmail });
  response.cookies.set(ADMIN_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.APP_ENV === "production" || env.isVercel,
    path: "/",
    expires: expiresAt,
  });

  return response;
}
