import type { MetadataRoute } from "next";
import { getPublicAppUrl } from "@/lib/env";

export default function robots(): MetadataRoute.Robots {
  const base = getPublicAppUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/checkout/", "/download/", "/api/"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
