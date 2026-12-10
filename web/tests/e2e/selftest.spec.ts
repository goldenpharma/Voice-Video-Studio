import { expect, test } from "@playwright/test";
import { expectNoSideScroll, fakeSignIn, open } from "./helpers";

// Phase 17: the Self-test page is the owner's: two switches, the four look cards and System checks. Editors are told it
// is for the owner.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Self-test page tests need the fake Supabase stand-in");

const ROLE = process.env.E2E_FAKE_ROLE ?? "owner";

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("self-test: four looks, switches and system checks for the owner only", async ({ page }) => {
  await open(page, "/settings/self-test");
  if (ROLE !== "owner") {
    await expect(page.getByTestId("selftest-doodle")).toHaveCount(0);
    await expect(page.getByTestId("run-checks")).toHaveCount(0);
    await expectNoSideScroll(page);
    return;
  }
  await expect(page.getByRole("heading", { name: "Self-test" })).toBeVisible();
  await expect(page.getByTestId("pretend-switch")).toBeVisible();
  await expect(page.getByTestId("auto-approve-switch")).toBeVisible();
  for (const look of ["doodle", "cards", "maps", "painted"]) await expect(page.getByTestId(`selftest-${look}`)).toBeVisible();
  await expectNoSideScroll(page);
  await page.getByTestId("run-checks").click();
  const list = page.getByTestId("system-checks");
  await expect(list).toBeVisible();
  await expect(list).toContainText("Budget");
  await expectNoSideScroll(page);
});

test("settings About tab links to the Self-test page for the owner only", async ({ page }) => {
  await open(page, "/settings?tab=about");
  await expect(page.getByTestId("open-self-test")).toHaveCount(ROLE === "owner" ? 1 : 0);
});
