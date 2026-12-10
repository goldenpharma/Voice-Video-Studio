import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open } from "./helpers";

// Phase 17 smoke at 380 px and 1280 px: the Usage page's five meters for everyone; the paid-action list, CSV and
// prices for the owner only (editors get the meters and a 403 on the CSV).
test.skip(!process.env.E2E_FAKE_SUPABASE, "Usage tests need the fake Supabase stand-in");

const ROLE = process.env.E2E_FAKE_ROLE ?? "owner";
const post = (request: APIRequestContext, table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("usage: meters for everyone; activity, CSV and prices for the owner only", async ({ page, request }, info) => {
  const tag = info.project.name.replace(/[^a-z0-9]/g, "");
  const now = new Date().toISOString();
  await post(request, "cost_ledger", [
    { id: crypto.randomUUID(), meter: "paid", provider: "runpod", action: "runpod.video", project_id: null, job_id: null, units: 5, unit_label: "second", amount_usd: 0.3, amount_inr: 28.5, status: "final", note: null, created_by: null, created_at: now, settled_at: now },
    { id: crypto.randomUUID(), meter: "claude", provider: "anthropic", action: `scene_plan`, project_id: null, job_id: null, units: null, unit_label: null, amount_usd: 0.2, amount_inr: 19, status: "final", note: tag, created_by: null, created_at: now, settled_at: now },
  ]);
  await post(request, "price_table", [{ key: `e2e.${tag}`, label: `Test price ${tag}`, unit_label: "character", price_usd: null, price_inr: 0.0015, free_units_per_month: 0, meter: "paid", updated_at: now, updated_by: null, created_at: now }]);

  await open(page, "/usage");
  await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();
  for (const id of ["meter-paid", "meter-claude", "meter-modal", "meter-free", "meter-files"]) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("meter-paid")).toContainText("of ₹1,000");
  await expect(page.getByTestId("meter-paid")).toContainText("AI clips");
  await expect(page.getByTestId("meter-claude")).toContainText("of $100");
  await expect(page.getByTestId("meter-modal")).toContainText("of $30 used");
  await expect(page.getByTestId("meter-files")).toContainText("of 250 GB");
  await expectNoSideScroll(page);

  if (ROLE === "owner") {
    const list = page.getByTestId("activity");
    await expect(list.getByRole("link", { name: "Download CSV" })).toBeVisible();
    await expect(list.getByTestId("activity-row").filter({ hasText: "AI clip" }).first()).toBeVisible();
    await expect(page.getByTestId("per-video")).toBeVisible();
    const prices = page.getByTestId("prices");
    await prices.locator("summary").click();
    const row = prices.getByTestId("price-row").filter({ hasText: `Test price ${tag}` });
    await expect(row).toBeVisible();
    await row.getByLabel(`Price for Test price ${tag}`).fill("0.002");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved. New costs use this price from now on.")).toBeVisible();
    const csv = await page.request.get("/api/usage/csv");
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain("Date,Time (IST),Who,What");
    await expectNoSideScroll(page);
  } else {
    await expect(page.getByTestId("activity")).toHaveCount(0);
    await expect(page.getByTestId("prices")).toHaveCount(0);
    await expect(page.getByText("The list of paid actions and the prices are for the owner.")).toBeVisible();
    expect((await page.request.get("/api/usage/csv")).status()).toBe(403);
  }
});
