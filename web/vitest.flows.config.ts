import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

/** `pnpm test:e2e`: the Phase 17 four-look self-test suite against the local Python worker (slow; not in `pnpm test`). */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/flows/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 10 * 60_000,
    hookTimeout: 120_000,
  },
});
