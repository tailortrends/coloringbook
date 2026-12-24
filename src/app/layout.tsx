import type { Metadata } from "next";
import { Fredoka, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { getPublicAppUrl, isStagingOrPreview } from "@/lib/env";

const fredoka = Fredoka({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-fredoka",
  display: "swap",
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

const baseUrl = getPublicAppUrl();

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: {
    default: "TailorMade Coloring Book — Space Explorers Digital Coloring Book",
    template: "%s | TailorMade Coloring Book",
  },
  description:
    "Printable digital PDF coloring and activity book: Space Explorers: The Great Cosmic Adventure. $6.99 USD instant digital download. No physical product shipped.",
  robots: isStagingOrPreview()
    ? { index: false, follow: false }
    : { index: true, follow: true },
  openGraph: {
    type: "website",
    siteName: "TailorMade Coloring Book",
    title: "Space Explorers: The Great Cosmic Adventure — Printable Digital Coloring Book",
    description:
      "Download your printable space coloring book PDF for $6.99 USD. Print the pages you want at home.",
    images: [
      {
        url: "/images/space-explorers/02_cover_upgraded.jpg",
        width: 1752,
        height: 2336,
        alt: "Space Explorers: The Great Cosmic Adventure front cover",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Space Explorers — Printable Digital Coloring Book ($6.99)",
    description:
      "Digital PDF coloring and activity book by TailorMade Coloring Book. Instant download after payment.",
    images: ["/images/space-explorers/02_cover_upgraded.jpg"],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${fredoka.variable} ${jakarta.variable}`}>
      <body className="theme-cosmic">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <div className="cosmic-bg" aria-hidden="true" />
        {children}
      </body>
    </html>
  );
}
