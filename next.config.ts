import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  /** Exclude Node.js-only packages from the Next.js webpack bundle */
  serverExternalPackages: ['postgres', 'drizzle-orm'],
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '500mb',
    },
    proxyClientMaxBodySize: 500000000,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
};

export default nextConfig;
