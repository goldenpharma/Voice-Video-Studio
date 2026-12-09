import { expect, test } from "@playwright/test";
import { expectNoSideScroll } from "./helpers";

// These run only against the fake Supabase stand-in (see playwright.config.ts, E2E_FAKE_SUPABASE=1).
test.skip(!process.env.E2E_FAKE_SUPABASE, "Shell tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  const session = {
    access_token: "fake-access-token",
    refresh_token: "fake-refresh-token",
    token_type: "bearer",
    expires_in: 3600 * 24 * 365,
    expires_at: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
    user: { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "owner@example.com" },
  };
  const value = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
  await context.addCookies([{ name: "sb-127-auth-token", value, url: baseURL! }]);
});

test("Home shows the shell, start cards and empty state without sideways scroll", async ({ page }) => {
  // Other smoke tests add videos to the stand-in, so check the empty state on a channel no test uses.
  await page.goto("/?channel=computer-world");
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(page.getByText("No videos for this channel yet. Start with one of the cards above.")).toBeVisible();
  await expect(page.getByRole("link", { name: "New video" }).first()).toBeVisible();
  await expectNoSideScroll(page);
});

test("menu opens as a drawer on phones, sidebar on desktop", async ({ page }) => {
  await page.goto("/");
  const width = page.viewportSize()!.width;
  if (width < 768) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Voice Studio" })).toBeVisible();
  } else {
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Voice Studio" })).toBeVisible();
  }
});

test("coming-later page and 404", async ({ page }) => {
  await page.goto("/research");
  await expect(page.getByText("This tool arrives in a later phase")).toBeVisible();
  await expectNoSideScroll(page);
  await page.goto("/no-such-page");
  await expect(page.getByText("That page is not here.")).toBeVisible();
});

test("Settings tabs render for the owner", async ({ page }) => {
  for (const tab of ["keys", "budget", "team", "files", "about"]) {
    await page.goto(`/settings?tab=${tab}`);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expectNoSideScroll(page);
  }
  await page.goto("/settings?tab=keys");
  await expect(page.getByText("Not connected yet").first()).toBeVisible();
  await page.goto("/settings?tab=team");
  await expect(page.getByText("faizan@example.com")).toBeVisible();
});
