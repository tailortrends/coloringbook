import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Digital Download License",
  description:
    "Personal-use license for TailorMade Coloring Book digital PDF downloads, operated by Tailor Trends LLC.",
};

export default function LicensePage() {
  return (
    <LegalPageShell title="Digital Download License">
      <p>
        This license applies to digital PDF files purchased from <strong>TailorMade Coloring Book</strong>,
        operated by <strong>Tailor Trends LLC</strong>.
      </p>

      <h2>Personal-use license</h2>
      <p>
        When you buy a digital coloring book, you receive a limited, non-exclusive, non-transferable
        license to download and use the PDF for personal, non-commercial use.
      </p>

      <h2>Permitted use</h2>
      <ul>
        <li>Download and save your purchased PDF for personal or household use.</li>
        <li>Print individual or multiple pages as needed for your own family’s enjoyment.</li>
        <li>Reprint favorite pages for personal use, subject to the download limits on your order.</li>
      </ul>

      <h2>Prohibited redistribution and resale</h2>
      <ul>
        <li>No reselling, sublicensing, or redistributing the digital file.</li>
        <li>No uploading the PDF to public file-sharing websites, marketplaces, or classroom portals.</li>
        <li>No sharing paid download links publicly.</li>
        <li>No commercial reproduction, including selling printed copies, without written permission from Tailor Trends LLC.</li>
      </ul>

      <h2>Paperback copies</h2>
      <p>
        This license covers the digital PDF only. Paperback books purchased on Amazon are physical products
        sold separately and are not a license to copy or redistribute the digital file.
      </p>

      <h2>Contact</h2>
      <p>
        License questions may be sent to{" "}
        <a href="mailto:tailormadecoloringbook@gmail.com" style={{ color: "var(--cyan)" }}>
          tailormadecoloringbook@gmail.com
        </a>
        .
      </p>
    </LegalPageShell>
  );
}
