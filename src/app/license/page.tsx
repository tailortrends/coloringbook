import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Digital Download License (Draft)",
};

export default function LicensePage() {
  return (
    <LegalPageShell title="Digital Download License">
      <p>
        This draft license outlines proposed personal-use permissions and awaits owner approval prior to launch.
      </p>
      <h2>Permitted Use</h2>
      <ul>
        <li>Download and save your purchased PDF for personal or household use.</li>
        <li>Print individual or multiple pages as needed for your own family’s enjoyment.</li>
      </ul>
      <h2>Restricted Use</h2>
      <ul>
        <li>No reselling, sublicensing, or redistributing the digital file.</li>
        <li>No uploading to public file-sharing websites or stock marketplaces.</li>
        <li>No commercial reproduction without written permission from Tailor Trends LLC.</li>
      </ul>
    </LegalPageShell>
  );
}
