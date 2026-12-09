import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3100);
const chromePath = process.env.E2E_CHROME_PATH;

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
  webServer: {
    command: `pnpm start -p ${port}`,
    port,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
