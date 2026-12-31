import { NextResponse } from "next/server";
import { getFreeSampleLeadById } from "@/lib/db/free-sample-leads";
import { FREE_SAMPLE_PDF_FILENAME } from "@/lib/edition-specs";
import { readFreeSamplePdf, verifyFreeSampleDownloadToken } from "@/lib/free-sample";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const verified = verifyFreeSampleDownloadToken(decodeURIComponent(token));
  if (!verified) {
    return NextResponse.json(
      { error: "This sample download link is invalid or has expired." },
      { status: 404, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

  const lead = await getFreeSampleLeadById(verified.leadId);
  if (!lead) {
    return NextResponse.json(
      { error: "This sample download link is invalid or has expired." },
      { status: 404, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

  try {
    const pdf = await readFreeSamplePdf();
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${FREE_SAMPLE_PDF_FILENAME}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "The free sample is temporarily unavailable. Please try again shortly." },
      { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }
}
