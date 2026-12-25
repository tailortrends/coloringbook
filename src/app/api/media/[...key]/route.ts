import { NextResponse } from "next/server";
import { getPrivateStorage } from "@/lib/storage/private-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_EXTENSIONS: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

const SAFE_SEGMENT = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9]+)?$/;

/**
 * Strictly serves ONLY cover/preview images stored under the `media/` prefix.
 * Private PDFs (stored under `<productSlug>/...pdf`) can NEVER be retrieved here.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  const { key } = await context.params;
  if (!key || key.length < 2 || key.length > 4) {
    return new NextResponse("Not found", { status: 404 });
  }
  for (const seg of key) {
    if (!SAFE_SEGMENT.test(seg) || seg.includes("..")) {
      return new NextResponse("Not found", { status: 404 });
    }
  }

  const filename = key[key.length - 1];
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  const contentType = ALLOWED_EXTENSIONS[ext];
  if (!contentType) {
    return new NextResponse("Not found", { status: 404 });
  }

  const storageKey = `media/${key.join("/")}`;
  const storage = getPrivateStorage();

  try {
    const buffer = await storage.getBuffer(storageKey);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(buffer.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
