import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open } from "./helpers";

// Phase 17 smoke at 380 px and 1280 px: the Usage page — five meter cards for everyone; the paid-actions list,
// Download CSV and the prices editor for the owner only (A17.5). The store is shared by parallel runs, so rows are
// added with fresh ids and nothing is changed.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Usage tests need the fake Supabase stand-in");

const ROLE = process.env.E2E_FAKE_ROLE ?? "owner";
const post = (request: APIRequestContext, table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });

test.beforeEach(async ({ context, baseURL, request }) => {
  await fakeSignIn(context, baseURL!);
  const now = new Date().toISOString();
  await post(request, "cost_ledger", [
    {
      id: crypto.randomUUID(),
      meter: "paid",
      provider: "runpod",
      action: "runpod.video",
      project_id: null,
      job_id: null,
      units: 5,
      unit_label: "seconds",
      amount_usd: 0.3,
      amount_inr: 28.5,
      status: "final",
      note: null,
      created_by: "10000000-0000-4000-8000-000000000001",
      created_at: now,
    },
  ]);
  await post(request, "price_table", [
    { key: "sarvam.tts", label: "Sarvam Tamil voice", unit_label: "character", price_usd: null, price_inr: 0.0015, free_units_per_month: 0, meter: "paid", updated_at: null, updated_by: null },
  ]);
});

test("Usage shows the five meters and fits the screen", async ({ page }) => {
  await open(page, "/usage");
  await expect(page.getByRole("heading", { name: "Usage", level: 1 })).toBeVisible();
  for (const id of ["meter-paid", "meter-claude", "meter-modal", "meter-free", "meter-files"]) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("meter-paid")).toContainText("of ₹1,000");
  await expect(page.getByTestId("meter-files")).toContainText("of 250 GB");
  await expect(page.getByTestId("usage-month")).toBeVisible();
  await expect(page.getByTestId("per-video")).toBeVisible();
  await expectNoSideScroll(page);
});

test("only the owner sees the paid-actions list, CSV and prices", async ({ page }) => {
  await open(page, "/usage");
  if (ROLE === "owner") {
    await expect(page.getByTestId("activity")).toBeVisible();
    await expect(page.getByTestId("download-csv")).toBeVisible();
    await expect(page.getByTestId("activity-row").first()).toContainText("AI clip");
    await page.getByRole("button", { name: /Prices/ }).click();
    await expect(page.getByTestId("price-sarvam.tts")).toBeVisible();
  } else {
    await expect(page.getByTestId("meter-paid")).toBeVisible();
    await expect(page.getByTestId("activity")).toHaveCount(0);
    await expect(page.getByTestId("prices")).toHaveCount(0);
    await expect(page.getByTestId("download-csv")).toHaveCount(0);
  }
  await expectNoSideScroll(page);
});
