import { defineConfig } from "vitest/config";
import path from "node:path";

/** `pnpm test:e2e`: the Phase 17 four-look Self-test against the local worker (slow; run on its own). */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/flow/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 660_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
