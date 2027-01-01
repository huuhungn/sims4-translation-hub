import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  // AGENTS.md is written by hand; without this every `next dev` rewrites it.
  agentRules: false,
  /** Exclude Node.js-only packages from the Next.js webpack bundle */
  // unzipper (through exceljs) lazily requires the optional @aws-sdk/client-s3, which the bundler cannot resolve.
  serverExternalPackages: ['postgres', 'drizzle-orm', 'unzipper'],
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    proxyClientMaxBodySize: 500000000,
  },
  // No CSP yet: app/layout.tsx sets the theme with an inline script.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
