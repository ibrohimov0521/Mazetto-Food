import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMediaImageConfig } from "./lib/media-remote-pattern.mjs";

const configDir = path.dirname(fileURLToPath(import.meta.url));
const apiOrigin = (
  process.env.API_INTERNAL_URL ||
  (process.env.NODE_ENV === "production"
    ? "http://mazetto-food-backend-pdslpm:4000"
    : "http://127.0.0.1:4000")
).replace(/\/$/, "");

const nextConfig: NextConfig = {
  transpilePackages: ["@mazetto/ui"],
  images: createMediaImageConfig(
    process.env.NEXT_PUBLIC_MEDIA_URL,
    process.env.NODE_ENV,
  ),
  output: "standalone",
  outputFileTracingRoot: path.join(configDir, "../.."),
  async headers() {
    return [
      {
        source: "/maps/:archive([a-z0-9-]+).pmtiles",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/brand/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/menu-media/source/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/products/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/categories/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/design-options.html",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/products/:path*",
        destination: "/menu-media/source/products/:path*",
      },
      {
        source: "/categories/:path*",
        destination: "/menu-media/source/categories/:path*",
      },
      {
        source: "/api/v1/:path*",
        destination: `${apiOrigin}/api/v1/:path*`,
      },
    ];
  },
};

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

export default withNextIntl(nextConfig);
