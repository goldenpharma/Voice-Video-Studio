import { expect, test } from "@playwright/test";
import { expectNoSideScroll, fakeSignIn, seedProject, open } from "./helpers";

// Run with E2E_FAKE_ROLE=editor (the stand-in then signs in an editor): pnpm e2e editor
test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE !== "editor", "Editor tests need the fake Supabase stand-in with E2E_FAKE_ROLE=editor");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("editor sees STOP buttons greyed with 'Waiting for the owner'", async ({ page, request }, info) => {
  const id = await seedProject(request, {
    title: `Editor view ${info.project.name}`,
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
  await open(page, `/projects/${id}`);
  const step4 = page.locator("#step-4");
  await expect(step4.getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(step4.getByRole("button", { name: "Ask for changes" })).toBeDisabled();
  await expect(step4.getByText("Waiting for the owner", { exact: true })).toBeVisible();
  await expect(page.getByText("Scene plan is waiting for the owner.")).toBeVisible();
  // A STOP step that is still To do is not waiting for the owner yet.
  await page.getByRole("button", { name: /5\. 2-minute sample/ }).click();
  await expect(page.locator("#step-5").getByText("Not ready yet. Finish the steps above first.")).toBeVisible();
  await expect(page.locator("#step-5").getByText("Waiting for the owner", { exact: true })).toHaveCount(0);
  await expectNoSideScroll(page);
});

test("editor reads channel rules but cannot change them; no Needs you strip", async ({ page }) => {
  await open(page, "/channels/handset-graveyard");
  await expect(page.getByRole("main").getByText("Only the owner can change channel rules.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Title pattern" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await open(page, "/");
  await expect(page.getByRole("region", { name: "Needs you" })).toHaveCount(0);
});
