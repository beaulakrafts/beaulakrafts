import type { NextConfig } from "next";

// Stops other sites from framing the shop or rewriting its links. Scripts are not
// restricted here, because Razorpay's payment window loads its own.
// The stricter list below is on trial: browsers only note in their console what it
// would block. Inline scripts stay allowed because Next.js needs them on every page.
const trialPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://*.razorpay.com https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // The last two hold the photo editor's cut-out model.
  "connect-src 'self' https://*.razorpay.com https://cloudflareinsights.com https://huggingface.co https://*.hf.co",
  "frame-src https://*.razorpay.com",
  "worker-src 'self' blob:",
  "form-action 'self' https://accounts.google.com https://*.razorpay.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "Content-Security-Policy-Report-Only", value: trialPolicy },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=()" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

// Shop photos are resized for each screen, but only those from our own storage:
// an open list would let other sites use up our Netlify allowance.
// Photos now come from beaulakrafts.com/media; the old R2 address stays listed
// until every saved page and basket has moved over.
const photoHosts = new Set(["beaulakrafts.com", "pub-fa7e2bd63b1643c7a1f6709268951389.r2.dev"]);
// A local copy of the site can serve its own photos, for testing.
const localPhotoSite = process.env.PHOTO_SITE_URL ? new URL(process.env.PHOTO_SITE_URL) : null;
if (process.env.R2_PUBLIC_BASE_URL) photoHosts.add(new URL(process.env.R2_PUBLIC_BASE_URL).hostname);

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      ...[...photoHosts].map((hostname) => ({ protocol: "https" as const, hostname, pathname: "/**" })),
      ...(localPhotoSite
        ? [{
            protocol: localPhotoSite.protocol.replace(":", "") as "http" | "https",
            hostname: localPhotoSite.hostname,
            port: localPhotoSite.port,
            pathname: "/media/**",
          }]
        : []),
    ],
  },
  poweredByHeader: false,
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
    // Admin is crawlable (see robots.ts) but never indexed, even its sign-in redirect.
    { source: "/admin", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
  ],
  // Old shop links that Google still remembers, sent to the matching new page.
  redirects: async () => [
    { source: "/policies/refund-policy", destination: "/policies/returns", permanent: true },
    { source: "/products/mini-candle-bouquet-peach-ivory", destination: "/product/mini-bouquet-peach-ivory", permanent: true },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
