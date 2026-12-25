import type { MetadataRoute } from "next";
import { getBuildSafePublicAppUrl, isBuildSafeStagingOrPreview } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  if (isBuildSafeStagingOrPreview()) {
    return {
      rules: [
        {
          userAgent: "*",
          disallow: "/",
        },
      ],
    };
  }
  const base = getBuildSafePublicAppUrl();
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
