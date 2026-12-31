import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3100);
const chromePath = process.env.E2E_CHROME_PATH;
const fake = Boolean(process.env.E2E_FAKE_SUPABASE);
const fakePort = 54399;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: `http://localhost:${port}`,
    launchOptions: chromePath ? { executablePath: chromePath } : undefined,
  },
  projects: [
    { name: "phone-380", use: { ...devices["Desktop Chrome"], viewport: { width: 380, height: 800 } } },
    { name: "desktop-1280", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    ...(fake
      ? [{ command: `node tests/e2e/fake-supabase.mjs ${fakePort} ${process.env.E2E_FAKE_ROLE ?? "owner"}`, port: fakePort, reuseExistingServer: false }]
      : []),
    {
      command: `pnpm start -p ${port}`,
      port,
      reuseExistingServer: !fake,
      timeout: 120_000,
      env: fake
        ? {
            NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${fakePort}`,
            NEXT_PUBLIC_SUPABASE_ANON_KEY: "fake-anon",
            SUPABASE_SERVICE_ROLE_KEY: "fake-service",
            // Test-only value (32 bytes of 7s) so the Claude connector's sign-in can be tried against the stand-in.
            STUDIO_KEYS_ENCRYPTION_KEY: process.env.STUDIO_KEYS_ENCRYPTION_KEY ?? Buffer.alloc(32, 7).toString("base64"),
          }
        : {},
    },
  ],
});
