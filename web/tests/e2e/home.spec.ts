import { expect, test } from "@playwright/test";
import { afterNavigation, expectNoSideScroll, fakeSignIn, seedProject, open } from "./helpers";

test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Home tests need the fake Supabase stand-in (owner)");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("Home shows project cards with status, time and step; Needs you for the owner", async ({ page, request }, info) => {
  const tag = info.project.name;
  const waiting = `Every DEAD pager ${tag}`;
  const draft = `Draft maps video ${tag}`;
  await seedProject(request, {
    title: waiting,
    channel: "handset-graveyard",
    status: "needs_approval",
    currentStep: 4,
    steps: [
      { no: 1, state: "done" },
      { no: 2, state: "done" },
      { no: 3, state: "done" },
      { no: 4, state: "needs_owner" },
    ],
  });
  await seedProject(request, { title: draft, channel: "the-vanishing-road", status: "draft", currentStep: 1, updatedMinutesAgo: 5 });

  await open(page, "/");
  const needs = page.getByRole("region", { name: "Needs you" });
  await expect(needs.getByText(waiting)).toBeVisible();
  await expect(needs.getByRole("link", { name: `Open ${waiting}` })).toBeVisible();

  const card = page.getByRole("link", { name: new RegExp(waiting) }).filter({ hasText: "Step 4 of 13" });
  await expect(card).toBeVisible();
  await expect(card.getByText("Needs approval")).toBeVisible();
  await expect(card.getByText("2h ago")).toBeVisible();
  await expect(card.getByText("Step 4 of 13 — Scene plan")).toBeVisible();
  await expectNoSideScroll(page);

  // Filter by channel.
  await page.getByRole("link", { name: "The Vanishing Road", exact: true }).click();
  await afterNavigation(page, /channel=the-vanishing-road/);
  await expect(page.getByRole("link", { name: new RegExp(draft) })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(waiting) }).filter({ hasText: "Step 4 of 13" })).toHaveCount(0);
  await expectNoSideScroll(page);
});

test("archive hides a video; Show archived brings it back for Restore", async ({ page, request }, info) => {
  const title = `Archive me ${info.project.name}`;
  await seedProject(request, { title, channel: "prompt-to-frame", status: "draft", currentStep: 1, updatedMinutesAgo: 1 });
  await open(page, "/?channel=prompt-to-frame");
  await page.getByRole("button", { name: `Menu for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("dialog", { name: "Archive this video?" }).getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Archived.")).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(title) })).toHaveCount(0);

  await page.getByRole("switch", { name: "Show archived" }).click();
  await afterNavigation(page, /archived=1/);
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await page.getByRole("button", { name: `Menu for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(page.getByText("Restored.")).toBeVisible();
});
