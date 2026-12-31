import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";
import { getFreeSampleLeadById } from "@/lib/db/free-sample-leads";
import { verifyFreeSampleDownloadToken } from "@/lib/free-sample";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Free Sample Download",
  robots: { index: false, follow: false },
};

export default async function FreeSampleDownloadPage(context: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await context.params;
  const verified = verifyFreeSampleDownloadToken(decodeURIComponent(token));
  const lead = verified ? await getFreeSampleLeadById(verified.leadId) : null;
  const downloadHref = `/api/sample/download/${encodeURIComponent(token)}`;

  return (
    <LegalPageShell title="Your free sample pages">
      {lead ? (
        <>
          <p>
            Your 3-page Space Explorers sample is ready. Download the printable PDF, then print the
            pages you want at home.
          </p>
          <p>
            <a href={downloadHref} className="btn-gold btn-lg">
              Download free sample (3 pages, PDF)
            </a>
          </p>
        </>
      ) : (
        <p>
          This sample download link is invalid or has expired. Return to the{" "}
          <Link href="/#free-sample" style={{ color: "var(--cyan)" }}>
            free sample form
          </Link>{" "}
          to request a new link.
        </p>
      )}
    </LegalPageShell>
  );
}
