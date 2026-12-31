"use client";

import {
  FREE_SAMPLE_DOWNLOAD_LABEL,
  FREE_SAMPLE_PAGE_COUNT,
  FREE_SAMPLE_PDF_FILENAME,
  FREE_SAMPLE_PDF_HREF,
} from "@/lib/edition-specs";
import { trackGaEvent } from "@/lib/analytics-client";

export function FreeSampleDownloadButton() {
  return (
    <a
      href={FREE_SAMPLE_PDF_HREF}
      download={FREE_SAMPLE_PDF_FILENAME}
      className="btn-gold btn-lg"
      onClick={() => {
        trackGaEvent("free_sample_download", {
          event_category: "storefront_cta",
          file_name: FREE_SAMPLE_PDF_FILENAME,
          pages: FREE_SAMPLE_PAGE_COUNT,
        });
      }}
    >
      {FREE_SAMPLE_DOWNLOAD_LABEL}
    </a>
  );
}
