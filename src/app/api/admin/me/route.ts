import { NextResponse } from "next/server";
import { getAuthenticatedAdmin } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await getAuthenticatedAdmin();
  if (!admin) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  const env = getEnv();
  return NextResponse.json({
    authenticated: true,
    email: admin.email,
    appEnv: env.APP_ENV,
    stripeMode: env.stripeMode,
    emailProvider: env.EMAIL_PROVIDER,
    storageProvider: env.PRIVATE_STORAGE_PROVIDER,
  });
}
