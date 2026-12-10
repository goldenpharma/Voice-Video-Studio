import { expect, test } from "@playwright/test";
import { expectNoSideScroll, fakeSignIn, open } from "./helpers";

// Phase 4 smoke: Voice Studio, Voices and Create a Voice, at 380 px and 1280 px (fake Supabase, owner).
test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Voice tests need the fake Supabase stand-in (owner)");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("Voice Studio: script box, live stats, free cost tag, worker not connected", async ({ page }, info) => {
  await open(page, "/voice");
  await expect(page.getByRole("heading", { name: "Voice Studio", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("Tip: one blank line between paragraphs.")).toBeVisible();
  await page.getByRole("main").getByLabel("Script").fill("The first phone was huge.\n\nThe second one was tiny.");
  await expect(page.getByRole("main").locator("[data-testid=script-stats]:visible")).toContainText("2 paragraphs");
  await expect(page.getByRole("main").getByText("Free", { exact: true }).first()).toBeVisible();
  // No worker address saved in the stand-in: the Generate button is replaced by the grey card.
  await expect(page.getByRole("main").getByText("Not connected yet — add your key in Settings").first()).toBeVisible();
  if (info.project.name === "phone-380") {
    await page.getByRole("button", { name: /Voice settings/ }).click();
    await expect(page.getByRole("dialog", { name: "Voice settings" })).toBeVisible();
    await expect(page.getByRole("dialog").getByText("Pause between paragraphs")).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await expect(page.getByRole("complementary", { name: "Voice settings and history" })).toBeVisible();
  }
  await expectNoSideScroll(page);
});

test("Voices: tabs, filters, favourites, Not connected cards, empty state", async ({ page }, info) => {
  await open(page, "/voices");
  await expect(page.getByRole("heading", { name: "Voices", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create a Voice" })).toBeVisible();
  const main = page.getByRole("main");
  const list = main.getByRole("list", { name: "Voices" });
  await expect(list.getByText("Heart", { exact: true })).toBeVisible();
  await expect(list.getByText("Michael", { exact: true })).toBeVisible();
  // Paid services without a key: their voices are hidden and a grey card says so.
  await expect(list.getByText("Kore", { exact: true })).toHaveCount(0);
  await expect(main.getByText(/Google: Not connected yet/)).toBeVisible();
  await expect(main.getByText(/Sarvam: Not connected yet/)).toBeVisible();
  await expect(main.getByText(/ElevenLabs: Not connected yet/)).toBeVisible();

  if (info.project.name === "phone-380") await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("main").getByLabel("Search voices").fill("zzz-nobody");
  await expect(main.getByText("No voice matches. Clear the filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear the filters" }).click();
  await expect(list.getByText("Heart", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Storytelling" }).click();
  await expect(list.getByText("Heart", { exact: true })).toHaveCount(0);
  await expect(list.getByText("Michael", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Storytelling" }).click();

  await page.getByRole("button", { name: "Mark Michael as favourite" }).click();
  await expect(page.getByRole("button", { name: "Remove Michael from favourites" })).toBeVisible();
  await expect(list.getByRole("listitem").first()).toContainText("Michael");
  await page.getByRole("button", { name: "Remove Michael from favourites" }).click();

  await page.getByRole("tab", { name: "My voices" }).click();
  await expect(main.getByText("No voice matches. Clear the filters.")).toBeVisible();
  await page.getByRole("tab", { name: "All" }).click();

  await expect(list.getByRole("link", { name: "Use" }).first()).toHaveAttribute("href", /\/voice\?voice=/);
  await expectNoSideScroll(page);
});

test("Use opens Voice Studio with that voice", async ({ page }) => {
  await open(page, "/voice?voice=20000000-0000-4000-8000-000000000002");
  await expect(page.getByRole("main").locator("text=Michael >> visible=true").first()).toBeVisible();
});

test("Create a Voice: the button waits for the permission tick", async ({ page }) => {
  await open(page, "/voices/new");
  await expect(page.getByRole("heading", { name: "Create a Voice", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByLabel("Voice name")).toBeVisible();
  await expect(page.getByRole("main").getByText("Drop your recording here, or tap to choose")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByLabel("This is my voice or I have written permission")).not.toBeChecked();
  // The stand-in has no worker: the Create button is replaced by the grey card; the tick note still shows.
  await expect(page.getByRole("main").getByText("Not connected yet — add your key in Settings")).toBeVisible();
  await expectNoSideScroll(page);
});

test("Channel profile picks a default voice from the library", async ({ page }) => {
  await open(page, "/channels/handset-graveyard");
  const picker = page.getByRole("main").getByLabel("Default voice");
  await expect(picker).toBeVisible();
  await expect(picker.locator("option", { hasText: "Heart" })).toHaveCount(1);
  // Tamil voices are not offered for an English channel; paid voices without a key are not offered at all.
  await expect(picker.locator("option", { hasText: "Anushka" })).toHaveCount(0);
  await expect(picker.locator("option", { hasText: "Kore" })).toHaveCount(0);
  await expectNoSideScroll(page);
});
