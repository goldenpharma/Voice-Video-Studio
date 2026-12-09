import { expect, test } from "@playwright/test";
import { expectNoSideScroll, fakeSignIn, open, reload } from "./helpers";

test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Channel tests need the fake Supabase stand-in (owner)");
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("channels list shows the five channels", async ({ page }) => {
  await open(page, "/channels");
  await expect(page.getByRole("heading", { name: "Channels", exact: true })).toBeVisible();
  for (const name of ["Handset Graveyard", "Prompt To Frame", "The Vanishing Road", "Golden Pharma", "Computer World"]) {
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
  await expect(page.getByText("Tamil").first()).toBeVisible();
  await expect(page.getByText("Yes if narration is AI").first()).toBeVisible();
  await expectNoSideScroll(page);
});

test("owner edits a channel's title pattern and it stays after reload", async ({ page }, info) => {
  const pattern = `Every WORST phone ${info.project.name}`;
  await open(page, "/channels/handset-graveyard");
  await expect(page.getByRole("heading", { name: "Handset Graveyard" })).toBeVisible();
  await page.getByLabel("Title pattern").fill(pattern);
  await page.getByLabel("Minimum length").fill("9:00");
  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Channel rules saved.")).toBeVisible();
  await reload(page);
  await expect(page.getByLabel("Title pattern")).toHaveValue(pattern);
  await expect(page.getByLabel("Minimum length")).toHaveValue("9:00");
  await expectNoSideScroll(page);
});
