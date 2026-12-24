import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import { createDigitalAsset, listDigitalAssetsForProduct } from "@/lib/db/repository";
import { validatePdfBuffer } from "@/lib/pdf/validate";
import { getPrivateStorage } from "@/lib/storage/private-storage";

async function main() {
  const existing = await listDigitalAssetsForProduct(INITIAL_PRODUCT_ID);
  if (existing.length > 0 && !process.argv.includes("--force")) {
    console.log(
      `Product already has ${existing.length} digital asset(s). Latest: v${existing[0].version} (${existing[0].pageCount} pages, ${existing[0].sizeBytes} bytes, sha256=${existing[0].checksum.slice(0, 16)}...). Pass --force to generate another test asset.`
    );
    return;
  }

  const pdf = await PDFDocument.create();
  pdf.setTitle("Space Explorers: The Great Cosmic Adventure [TEST EDITION]");
  pdf.setAuthor("TailorMade Coloring Book / Tailor Trends LLC");
  pdf.setSubject("TEST-ONLY placeholder PDF — replace with final customer PDF before live launch");

  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);

  // US Letter portrait: 612 x 792 pt (8.5 x 11 in)
  const pageW = 612;
  const pageH = 792;

  const slides = [
    {
      file: "public/images/space-explorers/02_cover_upgraded.jpg",
      label: "Cover — TEST EDITION (NOT FOR LIVE SALE)",
    },
    {
      file: "public/images/space-explorers/inside_space_missions.jpg",
      label: "Preview Page 1 — Space Missions (TEST EDITION)",
    },
    {
      file: "public/images/space-explorers/inside_space_mazes.jpg",
      label: "Preview Page 2 — Spaceship Maze (TEST EDITION)",
    },
    {
      file: "public/images/space-explorers/inside_alien_worlds.jpg",
      label: "Preview Page 3 — Alien Worlds (TEST EDITION)",
    },
  ];

  for (const slide of slides) {
    const page = pdf.addPage([pageW, pageH]);
    const imgBytes = await fs.readFile(path.resolve(process.cwd(), slide.file));
    const embedded = await pdf.embedJpg(imgBytes);
    const maxW = pageW - 72;
    const maxH = pageH - 120;
    const scale = Math.min(maxW / embedded.width, maxH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2 + 12,
      width: drawW,
      height: drawH,
    });

    page.drawText(slide.label, {
      x: 36,
      y: 36,
      size: 11,
      font: fontBold,
      color: rgb(0.55, 0.12, 0.12),
    });
    page.drawText("Replace via /admin > Digital Assets with the verified final PDF before launch.", {
      x: 36,
      y: 22,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.35, 0.35, 0.4),
    });
  }

  const pdfBytes = Buffer.from(await pdf.save());
  const meta = await validatePdfBuffer(pdfBytes, "application/pdf");

  const storage = getPrivateStorage();
  const storageKey = storage.generateKey("space-explorers-test", "pdf");
  await storage.put(storageKey, pdfBytes);

  const asset = await createDigitalAsset({
    productId: INITIAL_PRODUCT_ID,
    originalFilename: "space-explorers-TEST-EDITION.pdf",
    storageProvider: storage.name,
    privateStorageKey: storageKey,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    checksum: meta.checksum,
    pageCount: meta.pageCount,
    pageWidthPt: meta.pageWidthPt,
    pageHeightPt: meta.pageHeightPt,
    orientation: meta.orientation,
    isTestEdition: true,
    setActive: true,
  });

  console.log("Generated TEST-ONLY private PDF asset:");
  console.log({
    id: asset.id,
    version: asset.version,
    storageProvider: asset.storageProvider,
    pageCount: asset.pageCount,
    dimensionsPt: `${asset.pageWidthPt} x ${asset.pageHeightPt}`,
    sizeBytes: asset.sizeBytes,
    checksum: asset.checksum,
    isTestEdition: asset.isTestEdition,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
