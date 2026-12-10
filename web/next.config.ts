import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Self-test (Phase 17): the bundled test files are read from disk by the server, so they ship with it.
  outputFileTracingIncludes: {
    "/settings/self-test": ["./src/lib/selftest/fixtures/files/**", "./src/lib/selftest/build-checks.json"],
    "/api/selftest/**": ["./src/lib/selftest/fixtures/files/**"],
  },
};

export default nextConfig;
