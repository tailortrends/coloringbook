import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  FREE_SAMPLE_DOWNLOAD_LABEL,
  FREE_SAMPLE_PAGE_COUNT,
  FREE_SAMPLE_PDF_FILENAME,
  FREE_SAMPLE_PDF_HREF,
} from "@/lib/edition-specs";
import nextConfig from "../next.config";

describe("Space Explorers free sample download", () => {
  it("ships a public 3-page printable sample PDF", async () => {
    const pdfPath = path.resolve(process.cwd(), "public/samples", FREE_SAMPLE_PDF_FILENAME);
    expect(fs.existsSync(pdfPath)).toBe(true);
    const buf = fs.readFileSync(pdfPath);
    expect(buf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(buf.byteLength).toBeGreaterThan(100_000);
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(FREE_SAMPLE_PAGE_COUNT);
    expect(FREE_SAMPLE_PDF_HREF).toBe("/samples/Space_Explorers_Free_Sample.pdf");
    expect(FREE_SAMPLE_DOWNLOAD_LABEL).toBe("Download free sample (3 pages, PDF)");
  });

  it("exposes the sample on the storefront with download, upsell, and GA4 tracking", () => {
    const storefront = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/StorefrontView.tsx"),
      "utf8"
    );
    const button = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/FreeSampleDownloadButton.tsx"),
      "utf8"
    );
    const header = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteHeader.tsx"), "utf8");
    const footer = fs.readFileSync(path.resolve(process.cwd(), "src/components/SiteFooter.tsx"), "utf8");

    expect(storefront).toContain("FREE SAMPLE PAGES");
    expect(storefront).toContain("FREE_SAMPLE_SECTION_ID");
    expect(storefront).toContain("FreeSampleDownloadButton");
    expect(storefront).toContain("Free sample pages ↓");
    expect(storefront).toContain("DIGITAL_PDF_TOTAL_PAGES");
    expect(storefront).toContain("AmazonPaperbackLink");
    expect(storefront).toContain("PurchaseButton");
    expect(storefront).not.toContain("These previews are smaller samples");
    expect(storefront).toContain("low-resolution previews");

    expect(button).toContain("FREE_SAMPLE_DOWNLOAD_LABEL");
    expect(button).toContain("FREE_SAMPLE_PDF_HREF");
    expect(button).toContain("download={FREE_SAMPLE_PDF_FILENAME}");
    expect(button).toContain('trackGaEvent("free_sample_download"');

    expect(header).toContain("/#free-sample");
    expect(header).toContain("Free Sample");
    expect(header).toContain("header-sample-link");
    expect(footer).toContain("/#free-sample");
  });

  it("serves the sample PDF as a downloadable public file", async () => {
    const groups = await nextConfig.headers!();
    const sampleGroup = groups.find((g) => g.source === "/samples/:path*");
    const disposition = sampleGroup?.headers.find((h) => h.key === "Content-Disposition")?.value || "";
    const contentType = sampleGroup?.headers.find((h) => h.key === "Content-Type")?.value || "";
    expect(contentType).toBe("application/pdf");
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("Space_Explorers_Free_Sample.pdf");

    const toml = fs.readFileSync(path.resolve(process.cwd(), "netlify.toml"), "utf8");
    expect(toml).toContain('for = "/samples/*"');
    expect(toml).toContain("Space_Explorers_Free_Sample.pdf");
  });
});
