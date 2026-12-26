import type { NextConfig } from "next";

const apiOrigin = process.env.INTERNAL_API_ORIGIN || "http://127.0.0.1:4000";

const nextConfig: NextConfig = {
  basePath: "/admin",
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiOrigin}/api/v1/:path*`,
        basePath: false,
      },
    ];
  },
};

export default nextConfig;
