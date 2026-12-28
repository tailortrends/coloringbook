import type { NextConfig } from "next";

function buildConnectSrc(): string {
  const sources = [
    "'self'",
    "https://api.stripe.com",
    "https://checkout.stripe.com",
    "https://blob.vercel-storage.com",
    "https://*.blob.vercel-storage.com",
    // @vercel/blob presigned PUT/GET client uploads call https://vercel.com/api/blob
    "https://vercel.com",
    // Cloudflare R2 S3 API hosts used by presigned browser PUT/GET uploads
    "https://*.r2.cloudflarestorage.com",
    "https://www.googletagmanager.com",
    "https://www.google-analytics.com",
    "https://*.google-analytics.com",
    "https://*.analytics.google.com",
  ];

  const s3Endpoint = (process.env.S3_ENDPOINT || "").trim();
  if (s3Endpoint) {
    try {
      const origin = new URL(s3Endpoint).origin;
      if (origin.startsWith("https://") && !sources.includes(origin)) {
        sources.push(origin);
      }
    } catch {
      // Ignore malformed endpoint; server env validation handles it
    }
  }

  return `connect-src ${sources.join(" ")}`;
}

const isProductionEnv = process.env.APP_ENV === "production";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ["pdf-lib"],
  async headers() {
    const commonHeaders = [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
      ...(isProductionEnv
        ? [
            {
              key: "Strict-Transport-Security",
              value: "max-age=63072000; includeSubDomains",
            },
          ]
        : []),
      {
        key: "Content-Security-Policy",
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com",
          "img-src 'self' data: blob: https://www.googletagmanager.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com",
          "object-src 'none'",
          buildConnectSrc(),
          "frame-ancestors 'none'",
          "base-uri 'self'",
          "form-action 'self' https://checkout.stripe.com",
        ].join("; "),
      },
    ];

    return [
      {
        source: "/(.*)",
        headers: commonHeaders,
      },
      {
        source: "/(admin|checkout|download)(.*)",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
        ],
      },
    ];
  },
};

export default nextConfig;
