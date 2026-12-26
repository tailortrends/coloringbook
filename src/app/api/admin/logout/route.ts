import { NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, destroyAdminSession, verifySameOrigin } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Cross-origin request rejected (CSRF protection)." },
      { status: 403 }
    );
  }
  await destroyAdminSession();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: getEnv().APP_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
