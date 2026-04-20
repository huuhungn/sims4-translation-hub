import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /** Exclude Node.js-only packages from the Next.js webpack bundle */
  serverExternalPackages: ['postgres', 'drizzle-orm'],
};

export default nextConfig;
