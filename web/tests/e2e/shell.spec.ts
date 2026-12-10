import { expect, test } from "@playwright/test";
import { expectNoSideScroll, fakeSignIn, open } from "./helpers";

// These run only against the fake Supabase stand-in (see playwright.config.ts, E2E_FAKE_SUPABASE=1).
test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Shell tests need the fake Supabase stand-in (owner)");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("Home shows the shell, start cards and empty state without sideways scroll", async ({ page }) => {
  // Other smoke tests add videos to the stand-in, so check the empty state on a channel no test uses.
  await open(page, "/?channel=computer-world");
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(page.getByText("No videos for this channel yet. Start with one of the cards above.")).toBeVisible();
  await expect(page.getByRole("link", { name: "New video" }).first()).toBeVisible();
  await expectNoSideScroll(page);
});

test("menu opens as a drawer on phones, sidebar on desktop", async ({ page }) => {
  await open(page, "/");
  const width = page.viewportSize()!.width;
  if (width < 768) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Voice Studio" })).toBeVisible();
  } else {
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Voice Studio" })).toBeVisible();
  }
});

test("every menu tool is built (no coming-later pages left) and the 404 page", async ({ page }) => {
  await open(page, "/usage");
  await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();
  await expect(page.getByText("This tool arrives in a later phase")).toHaveCount(0);
  await expectNoSideScroll(page);
  await open(page, "/no-such-page");
  await expect(page.getByText("That page is not here.")).toBeVisible();
});

test("Settings tabs render for the owner", async ({ page }) => {
  for (const tab of ["keys", "budget", "team", "files", "about"]) {
    await open(page, `/settings?tab=${tab}`);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expectNoSideScroll(page);
  }
  await open(page, "/settings?tab=keys");
  await expect(page.getByText("Not connected yet").first()).toBeVisible();
  await open(page, "/settings?tab=team");
  await expect(page.getByText("faizan@example.com")).toBeVisible();
});
