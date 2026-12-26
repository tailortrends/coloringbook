import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getEnv, isValidScryptHash } from "@/lib/env";
import {
  generateSecureToken,
  hashToken,
  signSessionValue,
  verifyPassword,
  verifySignedSessionValue,
} from "@/lib/crypto";
import {
  createAdminSessionRecord,
  deleteAdminSessionByTokenHash,
  getAdminSessionByTokenHash,
} from "@/lib/db/repository";

export const ADMIN_COOKIE_NAME = "tmcb_admin_session";
const SESSION_TTL_HOURS = 12;

export function verifyAdminCredentials(email: string, password: string): boolean {
  const env = getEnv();
  if (!isValidScryptHash(env.ADMIN_PASSWORD_HASH)) return false;
  if (email.trim().toLowerCase() !== env.ADMIN_EMAIL.trim().toLowerCase()) return false;
  return verifyPassword(password, env.ADMIN_PASSWORD_HASH);
}

export function verifySameOrigin(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }

  const env = getEnv();
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const envOrigin = (() => {
    try {
      return new URL(env.PUBLIC_APP_URL).origin;
    } catch {
      return null;
    }
  })();
  const reqOrigin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return null;
    }
  })();
  const vercelOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null;
  const localOrigins =
    env.APP_ENV === "production" ? [] : ["http://localhost:3000", "http://127.0.0.1:3000"];

  const allowed = new Set(
    [envOrigin, reqOrigin, vercelOrigin, ...localOrigins].filter(
      (v): v is string => Boolean(v)
    )
  );

  // N-12: Explicit fail-closed CSRF check — reject "null" origin and originless/refererless mutations.
  if (origin) {
    if (origin.toLowerCase() === "null") return false;
    return allowed.has(origin);
  }
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

export async function createAdminSession(adminEmail: string): Promise<{
  cookieValue: string;
  expiresAt: Date;
}> {
  const env = getEnv();
  const rawToken = generateSecureToken(32);
  const tokenHash = hashToken(rawToken, env.ADMIN_SESSION_SECRET);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000);

  await createAdminSessionRecord({
    tokenHash,
    adminEmail,
    expiresAt: expiresAt.toISOString(),
  });

  const cookieValue = signSessionValue(rawToken, env.ADMIN_SESSION_SECRET);
  return { cookieValue, expiresAt };
}

export async function getAuthenticatedAdmin(): Promise<{ email: string } | null> {
  const cookieStore = await cookies();
  const signed = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  if (!signed) return null;
  return verifyAdminCookieValue(signed);
}

export async function verifyAdminCookieValue(signed: string): Promise<{ email: string } | null> {
  const env = getEnv();
  const rawToken = verifySignedSessionValue(signed, env.ADMIN_SESSION_SECRET);
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken, env.ADMIN_SESSION_SECRET);
  const session = await getAdminSessionByTokenHash(tokenHash);
  if (!session) return null;

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    await deleteAdminSessionByTokenHash(tokenHash);
    return null;
  }

  return { email: session.adminEmail };
}

export async function destroyAdminSession(): Promise<void> {
  const cookieStore = await cookies();
  const signed = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  if (!signed) return;
  const env = getEnv();
  const rawToken = verifySignedSessionValue(signed, env.ADMIN_SESSION_SECRET);
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken, env.ADMIN_SESSION_SECRET);
  await deleteAdminSessionByTokenHash(tokenHash);
}

export async function requireAdmin(
  request?: Request
): Promise<{ email: string } | NextResponse> {
  if (request && !verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Cross-origin request rejected (CSRF protection)." },
      { status: 403 }
    );
  }
  const admin = await getAuthenticatedAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  return admin;
}
