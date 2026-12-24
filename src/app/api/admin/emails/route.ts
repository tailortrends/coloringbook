import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { getEmailDiagnostics } from "@/lib/db/repository";
import { getEnv, isPlaceholderValue } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const env = getEnv();
  const diagnostics = await getEmailDiagnostics();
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
      ...diagnostics,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
