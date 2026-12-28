import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import {
  PRODUCT_IMAGE_CACHE_VERSION,
  resolveProductImageUrl,
} from "@/lib/product-images";

const ORIGINAL_IMAGE_BASE = process.env.NEXT_PUBLIC_IMAGE_BASE_URL;

afterEach(() => {
  if (ORIGINAL_IMAGE_BASE === undefined) {
    delete process.env.NEXT_PUBLIC_IMAGE_BASE_URL;
  } else {
    process.env.NEXT_PUBLIC_IMAGE_BASE_URL = ORIGINAL_IMAGE_BASE;
  }
});

describe("public product image URLs", () => {
  it("falls back to local /images/space-explorers paths and versions the cache", () => {
    delete process.env.NEXT_PUBLIC_IMAGE_BASE_URL;
    expect(resolveProductImageUrl("/images/space-explorers/02_cover_upgraded.jpg")).toBe(
      `/images/space-explorers/02_cover_upgraded.jpg?v=${PRODUCT_IMAGE_CACHE_VERSION}`
    );
  });

  it("rewrites Space Explorers files onto NEXT_PUBLIC_IMAGE_BASE_URL", () => {
    process.env.NEXT_PUBLIC_IMAGE_BASE_URL = "https://images.tailormadecoloringbook.com/";
    expect(resolveProductImageUrl("/images/space-explorers/03_lifestyle_desk_crayons.jpg")).toBe(
      `https://images.tailormadecoloringbook.com/space-explorers/03_lifestyle_desk_crayons.jpg?v=${PRODUCT_IMAGE_CACHE_VERSION}`
    );
  });

  it("leaves admin media URLs and unrelated paths unchanged", () => {
    process.env.NEXT_PUBLIC_IMAGE_BASE_URL = "https://pub-example.r2.dev";
    expect(resolveProductImageUrl("/api/media/space-explorers/cover.png")).toBe(
      "/api/media/space-explorers/cover.png"
    );
    expect(resolveProductImageUrl("https://cdn.example.com/other.jpg")).toBe(
      "https://cdn.example.com/other.jpg"
    );
  });
});

describe("image CSP and cache headers", () => {
  it("allows R2.dev, the custom image host, and a configured image origin in img-src", async () => {
    process.env.NEXT_PUBLIC_IMAGE_BASE_URL = "https://pub-example.r2.dev";
    const groups = await nextConfig.headers!();
    const globalGroup = groups.find((g) => g.source === "/(.*)");
    const csp = globalGroup?.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
    const imgSrc = csp.split(";").map((part) => part.trim()).find((part) => part.startsWith("img-src ")) || "";

    expect(imgSrc).toContain("https://*.r2.dev");
    expect(imgSrc).toContain("https://images.tailormadecoloringbook.com");
    expect(imgSrc).toContain("https://pub-example.r2.dev");
    expect(csp).toContain("connect-src");
    expect(csp.split(";").map((part) => part.trim()).find((part) => part.startsWith("connect-src ")) || "").not.toContain(
      "r2.dev"
    );
  });

  it("sets long-lived immutable caching for /images assets", async () => {
    const groups = await nextConfig.headers!();
    const imageGroup = groups.find((g) => g.source === "/images/:path*");
    const cacheControl = imageGroup?.headers.find((h) => h.key === "Cache-Control")?.value || "";
    expect(cacheControl).toBe("public, max-age=31536000, immutable");

    const toml = fs.readFileSync(path.resolve(process.cwd(), "netlify.toml"), "utf8");
    expect(toml).toContain('for = "/images/*"');
    expect(toml).toContain('Cache-Control = "public, max-age=31536000, immutable"');
    expect(toml).toContain("SECRETS_SCAN_OMIT_PATHS");
  });
});
