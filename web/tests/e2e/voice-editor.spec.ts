import { expect, test } from "@playwright/test";
import { expectNoSideScroll, fakeSignIn, open } from "./helpers";

// Run with E2E_FAKE_ROLE=editor.
test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE !== "editor", "Editor tests need the fake Supabase stand-in with E2E_FAKE_ROLE=editor");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("editor: no Create a Voice; the create page says only the owner can", async ({ page }) => {
  await open(page, "/voices");
  await expect(page.getByRole("heading", { name: "Voices", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create a Voice" })).toHaveCount(0);
  await expect(page.getByRole("main").getByText(/ElevenLabs: Not connected yet — ask the owner/)).toBeVisible();
  await open(page, "/voices/new");
  await expect(page.getByRole("main").getByText("Only the owner can create a voice.")).toBeVisible();
  await expect(page.getByRole("main").getByLabel("Voice name")).toHaveCount(0);
  await expectNoSideScroll(page);
});

test("editor can use Voice Studio", async ({ page }) => {
  await open(page, "/voice");
  await expect(page.getByRole("main").getByLabel("Script")).toBeVisible();
  await expectNoSideScroll(page);
});
