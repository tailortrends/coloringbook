import type { MetadataRoute } from "next";
import { getPublicAppUrl, isStagingOrPreview } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  if (isStagingOrPreview()) {
    return {
      rules: [
        {
          userAgent: "*",
          disallow: "/",
        },
      ],
    };
  }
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
