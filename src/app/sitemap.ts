import type { MetadataRoute } from "next";
import { getBuildSafePublicAppUrl } from "@/lib/env";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getBuildSafePublicAppUrl();
  const routes = [
    "",
    "/products/space-explorers",
    "/recover",
    "/support",
    "/privacy",
    "/terms",
    "/license",
    "/refunds",
  ];
  return routes.map((route) => ({
    url: `${base}${route}`,
    changeFrequency: route === "" || route.startsWith("/products") ? "weekly" : "monthly",
    priority: route === "" ? 1 : route.startsWith("/products") ? 0.9 : 0.5,
  }));
}
