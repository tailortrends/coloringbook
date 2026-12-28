import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import { getBuildSafePublicAppUrl, isBuildSafeStagingOrPreview } from "@/lib/env";
import { resolveProductImageUrl } from "@/lib/product-images";

const baseUrl = getBuildSafePublicAppUrl();

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: {
    default: "TailorMade Coloring Book — Space Explorers Digital Coloring Book",
    template: "%s | TailorMade Coloring Book",
  },
  description:
    "Printable coloring and activity book: Space Explorers: The Great Cosmic Adventure. Ages 4–6. $6.99 USD instant PDF download with 40+ printable pages (44 pages total), or buy the 84-page paperback on Amazon.",
  robots: isBuildSafeStagingOrPreview()
    ? { index: false, follow: false }
    : { index: true, follow: true },
  openGraph: {
    type: "website",
    siteName: "TailorMade Coloring Book",
    title: "Space Explorers: The Great Cosmic Adventure — Printable Digital Coloring Book",
    description:
      "Download the printable space coloring book PDF for $6.99 USD. Ages 4–6. 40+ printable pages (44 pages total). Print the pages you want at home.",
    images: [
      {
        url: resolveProductImageUrl("/images/space-explorers/02_cover_upgraded.jpg"),
        width: 800,
        height: 1067,
        alt: "Space Explorers: The Great Cosmic Adventure front cover",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Space Explorers — Printable Digital Coloring Book ($6.99)",
    description:
      "Digital PDF coloring and activity book by TailorMade Coloring Book. Ages 4–6. 40+ printable pages (44 pages total). Instant download after payment.",
    images: [resolveProductImageUrl("/images/space-explorers/02_cover_upgraded.jpg")],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fredoka:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
        />
      </head>
      <body className="theme-cosmic">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <div className="cosmic-bg" aria-hidden="true" />
        <Suspense fallback={null}>
          <SiteAnalytics />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
