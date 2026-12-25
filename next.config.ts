import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  /** Exclude Node.js-only packages from the Next.js webpack bundle */
  // unzipper (through exceljs) lazily requires the optional @aws-sdk/client-s3, which the bundler cannot resolve.
  serverExternalPackages: ['postgres', 'drizzle-orm', 'unzipper'],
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
