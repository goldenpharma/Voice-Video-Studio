import { expect, test } from "@playwright/test";
import { afterNavigation, expectNoSideScroll, fakeSignIn, seedProject, open } from "./helpers";

test.skip(!process.env.E2E_FAKE_SUPABASE || process.env.E2E_FAKE_ROLE === "editor", "Owner project tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("new video from a pasted script shows the length and opens its 13-step task list", async ({ page }, info) => {
  const title = `Pasted script video ${info.project.name}`;
  await open(page, "/projects/new?start=script");
  // The channels test edits Handset Graveyard's minimum length, so use a channel no test changes.
  await page.getByRole("radio", { name: /The Vanishing Road/ }).click();
  await page.getByLabel("Script", { exact: true }).fill(Array.from({ length: 179 }, () => "word").join(" "));
  await expect(page.getByText("179 words · about 1:00 at 179 words a minute")).toBeVisible();
  await expect(page.getByText("This script is about 1:00. This channel needs at least 8:00.")).toBeVisible();
  await page.getByLabel("Working title").fill(title);
  await expectNoSideScroll(page);
  await page.getByRole("button", { name: "Create video" }).click();

  await afterNavigation(page, /\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const list = page.locator("ol").filter({ hasText: "Fact check" });
  await expect(list.locator("> li")).toHaveCount(13);
  await expect(list.getByText("STOP")).toHaveCount(3);
  await expect(list.getByText("4. Scene plan")).toBeVisible();
  await expect(list.getByText("13. Wrap up")).toBeVisible();
  await expect(page.getByText(/created this video/)).toBeVisible();
  await expectNoSideScroll(page);
});

test("new video from an uploaded MP3", async ({ page }, info) => {
  const title = `Uploaded voiceover ${info.project.name}`;
  await open(page, "/projects/new?start=voiceover");
  await page.getByRole("radio", { name: /The Vanishing Road/ }).click();
  await page.getByLabel("Voiceover file").setInputFiles({ name: "voice.mp3", mimeType: "audio/mpeg", buffer: Buffer.alloc(4096, 1) });
  await expect(page.getByText("voice.mp3")).toBeVisible();
  await page.getByLabel("Working title").fill(title);
  await page.getByRole("button", { name: "Create video" }).click();
  await afterNavigation(page, /\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

test("owner approves a STOP step; out-of-order approve is refused; phone has no sideways scroll", async ({ page, request }, info) => {
  const title = `Approve me ${info.project.name}`;
  const id = await seedProject(request, {
    title,
    channel: "handset-graveyard",
    status: "needs_approval",
    currentStep: 4,
    steps: [
      { no: 1, state: "done", summary: "No facts to fix" },
      { no: 2, state: "done", summary: "Voiceover is 9:21, no problems" },
      { no: 3, state: "skipped" },
      { no: 4, state: "needs_owner" },
    ],
  });
  await open(page, `/projects/${id}`);
  await expect(page.getByText("Voiceover is 9:21, no problems")).toBeVisible();
  await expect(page.getByText("Scene plan is waiting for your approval.")).toBeVisible();
  await expectNoSideScroll(page);

  // Step 5 cannot be approved before step 4: its Approve button is greyed out and says why
  // (the server refuses it too: unit tests in steps-core and projects-steps-actions).
  await page.getByRole("button", { name: /5\. 2-minute sample/ }).click();
  await expect(page.locator("#step-5").getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(page.locator("#step-5").getByText("Not ready yet. Finish the steps above first.")).toBeVisible();

  await page.locator("#step-4").getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("#step-4").getByText("Approved by Sidfiy.")).toBeVisible();
  await expect(page.locator("#step-5").getByText("Waiting for owner")).toBeVisible();
  await expect(page.getByText("Sidfiy approved the scene plan.")).toBeVisible();
});

test("script tab saves and shows paragraph numbers", async ({ page, request }, info) => {
  const id = await seedProject(request, { title: `Script tab ${info.project.name}`, channel: "prompt-to-frame", status: "draft", currentStep: 1 });
  await open(page, `/projects/${id}?tab=script`);
  await page.getByLabel("Script", { exact: true }).fill("Hook line.\n\nSecond part.\n\nThird part.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Script saved.")).toBeVisible();
  await page.getByRole("button", { name: "Show paragraph numbers" }).click();
  await expect(page.getByText("Third part.")).toBeVisible();
  await expect(page.getByText(/^3 paragraphs/)).toBeVisible();
  // Phase 9 built the Check tab: with no full video yet it points to Build. Phase 15 built the Upload tab's pack.
  await open(page, `/projects/${id}?tab=check`);
  await expect(page.getByTestId("check-empty")).toContainText("Build the full video on the Build tab first.");
  await expectNoSideScroll(page);
  await open(page, `/projects/${id}?tab=upload`);
  await expect(page.getByTestId("pack-not-built")).toContainText("The video is not built yet");
  await expectNoSideScroll(page);
});

test("unknown video says it is not here", async ({ page }) => {
  await open(page, "/projects/00000000-0000-4000-8000-00000000abcd");
  await expect(page.getByText("That video is not here.")).toBeVisible();
});

test("sidebar search finds a video by part of its title", async ({ page, request }, info) => {
  const title = `Searchable Motorola flop ${info.project.name}`;
  await seedProject(request, { title, channel: "handset-graveyard", status: "draft", currentStep: 1 });
  await open(page, "/");
  if (page.viewportSize()!.width < 768) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Search" }).click();
  } else {
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Search" }).click();
  }
  await page.getByLabel("Project title").fill(`motorola flop ${info.project.name}`);
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await results.getByRole("link", { name: new RegExp(title) }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

test("skipping a step with a reason saves it, shows it at once and logs it in Activity", async ({ page, request }, info) => {
  const title = `Skip me ${info.project.name}`;
  const id = await seedProject(request, { title, channel: "the-vanishing-road", status: "draft", currentStep: 1 });
  await open(page, `/projects/${id}`);
  // Step 1 is the current step, so it is already open.
  await page.locator("#step-1").getByRole("button", { name: "Skip" }).click();
  const dialog = page.getByRole("dialog", { name: "Skip this step?" });
  await dialog.getByLabel("Why are you skipping it? (one line)").fill("Script written by hand");
  await dialog.getByRole("button", { name: "Skip step" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#step-1").getByText("Skipped: Script written by hand")).toBeVisible();
  await expect(page.getByText(/skipped Fact check: Script written by hand/)).toBeVisible();
});

test("video and Settings sections open with the keyboard and with a script's click", async ({ page, request }, info) => {
  const id = await seedProject(request, { title: `Tabs ${info.project.name}`, channel: "the-vanishing-road", status: "draft", currentStep: 1 });
  await open(page, `/projects/${id}`);
  const sections = page.getByRole("navigation", { name: "Video sections" });
  await expect(sections.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await sections.getByRole("link", { name: "Script" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/tab=script/);
  await expect(sections.getByRole("link", { name: "Script" })).toHaveAttribute("aria-current", "page");
  // What a screen reader or automation does: a click event with no pointer.
  await sections.getByRole("link", { name: "Voice" }).evaluate((el: HTMLElement) => el.click());
  await expect(page).toHaveURL(/tab=voice/);

  await open(page, "/settings");
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "About" }).evaluate((el: HTMLElement) => el.click());
  await expect(page).toHaveURL(/tab=about/);
});
