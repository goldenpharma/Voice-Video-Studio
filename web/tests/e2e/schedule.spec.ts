import { expect, test, type APIRequestContext } from "@playwright/test";
import { afterNavigation, FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, reload, seedProject } from "./helpers";

// Phase 16 smoke at 380 px and 1280 px: the Schedule section (hand-off mode by default, DD/MM/YYYY and 12:00 AM IST,
// the red 6-hour clash box with "Use next free slot", owner-only approval), the /schedule board with gaps under 6 hours
// in red, the channel Notes tab, the owner-only YouTube connection card and the audit switch's typed confirm.
// Nothing is approved or switched on here (the store is shared by parallel runs); the server rules are unit-tested.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Schedule tests need the fake Supabase stand-in");

const ROLE = process.env.E2E_FAKE_ROLE ?? "owner";
const post = (request: APIRequestContext, table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
const channelOf = async (request: APIRequestContext, slug: string) => (await (await request.get(`${FAKE_SUPABASE}/__channel?slug=${slug}`)).json()) as { id: string };

/** Mirrors the IST date/time pickers: "12/12/2026" + 12 h clock → the instant. */
function fromPickers(date: string, hour: number, minute: number, ampm: string): string {
  const [d, m, y] = date.split("/").map(Number);
  const h24 = (hour % 12) + (ampm === "PM" ? 12 : 0);
  return new Date(Date.UTC(y!, m! - 1, d!, h24, minute) - 330 * 60_000).toISOString();
}

async function upload(request: APIRequestContext, projectId: string, channelId: string, at: string, status: string) {
  const now = new Date().toISOString();
  await post(request, "uploads", [
    {
      id: crypto.randomUUID(),
      project_id: projectId,
      channel_id: channelId,
      mode: "handoff",
      publish_at: at,
      status,
      summary_lines: [],
      approved_by: null,
      approved_at: now,
      handoff_zip_path: null,
      zip_job_id: null,
      youtube_video_id: null,
      youtube_url: null,
      marked_scheduled_by: null,
      job_id: null,
      fail_count: 0,
      error_code: null,
      checked_on_youtube_at: null,
      step12_report: [],
      created_at: now,
      updated_at: now,
    },
  ]);
}

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

test("schedule section: hand-off mode, DD/MM/YYYY at 12:00 AM IST, the 6-hour clash box and owner-only approval", async ({ page, request }, info) => {
  const id = await seedProject(request, {
    title: `Schedule ${info.project.name} ${ROLE}`,
    channel: "prompt-to-frame",
    status: "in_progress",
    currentStep: 11,
    steps: [1, 2, 3, 4, 5, 6, 7].map((no) => ({ no, state: "done" })),
  });
  await open(page, `/projects/${id}?tab=upload#schedule`);
  const s = page.getByTestId("schedule-section");
  await expect(s.getByTestId("schedule-mode")).toHaveText("Mode: Studio hand-off (YouTube audit not approved yet)");
  const date = await s.getByTestId("schedule-date").inputValue();
  expect(date).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  await expect(s.getByTestId("schedule-hour")).toHaveValue("12");
  await expect(s.getByTestId("schedule-minute")).toHaveValue("0");
  await expect(s.getByTestId("schedule-ampm")).toHaveValue("AM");
  await expect(s).toContainText("IST");
  await expect(s.getByTestId("schedule-summary").locator("li")).toHaveCount(10);
  await expect(s.getByTestId("schedule-summary")).toContainText(`Publish: ${date} at 12:00 AM IST`);
  // The pack is not finished and no video is built: listed with links, and nothing can be approved.
  await expect(s.getByTestId("schedule-missing")).toBeVisible();
  await expect(s.getByTestId("schedule-no-video")).toBeVisible();
  if (ROLE === "owner") {
    await expect(s.getByTestId("schedule-approve")).toHaveText("Approve for upload");
    await expect(s.getByTestId("schedule-approve")).toBeDisabled();
  } else {
    await expect(s.getByTestId("schedule-approve")).toHaveCount(0);
    await expect(s.getByTestId("schedule-waiting")).toHaveText("Waiting for the owner");
    await expect(s.getByTestId("schedule-send")).toBeVisible();
  }

  // Another video on the channel at the same time → red box with the next free slot (6:00 AM).
  const channel = await channelOf(request, "prompt-to-frame");
  const other = await seedProject(request, { title: `Clash ${info.project.name} ${ROLE}`, channel: "prompt-to-frame", status: "scheduled", currentStep: 12 });
  await upload(request, other, channel.id, fromPickers(date, 12, 0, "AM"), "scheduled");
  await reload(page);
  const clash = page.getByTestId("schedule-clash");
  await expect(clash).toContainText("Videos must be at least 6 hours apart.");
  await expect(clash).toContainText("Next free slot:");
  await page.getByTestId("schedule-next-free").click();
  await expect(page.getByTestId("schedule-clash")).toHaveCount(0);
  await expect(page.getByTestId("schedule-ampm")).toHaveValue(/AM|PM/);
  expect(Number(await page.getByTestId("schedule-hour").inputValue()) % 6).toBe(0);
  await expectNoSideScroll(page);
});

test("schedule board lists each channel's uploads and marks gaps under 6 hours in red", async ({ page, request }, info) => {
  const channel = await channelOf(request, "the-vanishing-road");
  const base = Date.now() + 5 * 86400_000;
  const a = await seedProject(request, { title: `Board A ${info.project.name} ${ROLE}`, channel: "the-vanishing-road", status: "scheduled", currentStep: 12 });
  const b = await seedProject(request, { title: `Board B ${info.project.name} ${ROLE}`, channel: "the-vanishing-road", status: "in_progress", currentStep: 11 });
  await upload(request, a, channel.id, new Date(base).toISOString(), "scheduled");
  await upload(request, b, channel.id, new Date(base + 3 * 3600_000).toISOString(), "awaiting_owner");
  await open(page, "/schedule");
  await expect(page.getByRole("heading", { name: "Schedule", level: 1 })).toBeVisible();
  // The sidebar's Manage group lists it (the sidebar is a menu on phones).
  if (info.project.name === "desktop-1280") await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Schedule" })).toBeVisible();
  const itemA = page.getByTestId("board-item").filter({ hasText: `Board A ${info.project.name} ${ROLE}` });
  const itemB = page.getByTestId("board-item").filter({ hasText: `Board B ${info.project.name} ${ROLE}` });
  await expect(itemA).toContainText("Scheduled");
  await expect(itemA).toContainText(/\d{2}\/\d{2}\/\d{4} · \d{1,2}:\d{2} (AM|PM) IST/);
  await expect(itemB).toContainText("Waiting for owner");
  await expect(itemA.getByTestId("board-too-close")).toBeVisible();
  await expect(itemB.getByTestId("board-too-close")).toBeVisible();
  await expectNoSideScroll(page);
});

test("channel page: Notes tab lists wrap-up notes; the YouTube connection card is the owner's alone", async ({ page, request }, info) => {
  const channel = await channelOf(request, "the-vanishing-road");
  const title = `Notes ${info.project.name} ${ROLE}`;
  await post(request, "channel_notes", [
    {
      id: crypto.randomUUID(),
      channel_id: channel.id,
      project_id: null,
      topic: title,
      final_title: title,
      publish_at: new Date().toISOString(),
      worked: "The cold open",
      broke: "Nothing",
      next_topic: "Lost highways of Nevada",
      next_topic_search_run_id: crypto.randomUUID(),
      created_by: null,
      created_at: new Date().toISOString(),
    },
  ]);
  await open(page, "/channels/the-vanishing-road");
  if (ROLE === "owner") {
    const card = page.getByTestId("yt-connection");
    await expect(card).toContainText("YouTube connection");
    await expect(card).toContainText("Not connected yet — add your key in Settings");
  } else {
    await expect(page.getByTestId("yt-connection")).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Notes" }).click();
  await afterNavigation(page, /tab=notes/);
  const notes = page.getByTestId("channel-notes");
  await expect(notes).toContainText(title);
  await expect(notes).toContainText("Lost highways of Nevada");
  await expectNoSideScroll(page);
});

test("settings: the audit switch needs APPROVED typed (owner only)", async ({ page }) => {
  test.skip(ROLE !== "owner", "Settings is owner-only");
  await open(page, "/settings?tab=about");
  const sw = page.getByTestId("audit-switch");
  await expect(sw).toContainText("YouTube audit approved:");
  await expect(sw).toContainText("No");
  await page.getByTestId("audit-on").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Before approval, videos uploaded by the app are locked private forever.");
  await expect(page.getByTestId("audit-confirm")).toBeDisabled();
  await page.getByTestId("audit-typed").fill("approved");
  await expect(page.getByTestId("audit-confirm")).toBeDisabled();
  await page.getByTestId("audit-typed").fill("APPROVED");
  await expect(page.getByTestId("audit-confirm")).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectNoSideScroll(page);
});
