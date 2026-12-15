import type { NextConfig } from "next";

// Version mark (owner, 15/12/2026): which website build is open, shown at the foot of every page.
const buildSha = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "local").slice(0, 7);

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_SHA: buildSha, NEXT_PUBLIC_BUILD_TIME: new Date().toISOString() },
  poweredByHeader: false,
  reactStrictMode: true,
  // Self-test (Phase 17): the bundled test files are read from disk by the server, so they ship with it.
  outputFileTracingIncludes: {
    "/settings/self-test": ["./src/lib/selftest/fixtures/files/**", "./src/lib/selftest/build-checks.json"],
    "/api/selftest/**": ["./src/lib/selftest/fixtures/files/**"],
  },
};

export default nextConfig;
