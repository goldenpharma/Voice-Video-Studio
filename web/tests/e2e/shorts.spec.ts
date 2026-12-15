import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, reload } from "./helpers";

// Phase 14 — Shorts cutter at 380 px and 1280 px: choose a finished video, the moments list, Adjust that only stops on
// pauses, the title check, Add my own, the Look (right column on desktop, bottom sheet on phone), Make Shorts' count,
// the Made tab's downloads and countdowns, and a deleted video. The worker is not connected in these runs; finding,
// making and the tall still are tested on the worker with real files.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Shorts tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const post = (request: APIRequestContext, table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

/** 70 s of voice: a sentence every 10 s with a 1 s pause between. */
const PAUSES = [0, 1, 2, 3, 4, 5, 6].map((k) => (k === 0 ? [0, 0.5] : [k * 10 - 0.5, k * 10 + 0.5]));
const SENTENCES = [0, 1, 2, 3, 4, 5, 6].map((k) => ({ text: k === 0 ? "Why did this phone vanish?" : `Line number ${k} of the story.`, t0: k * 10 + 0.5, t1: k * 10 + 9.5 }));

async function seedSource(request: APIRequestContext, title: string, opts: { expired?: boolean; made?: boolean } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const video = `tools/edit/${crypto.randomUUID()}.mp4`;
  const now = new Date().toISOString();
  await post(request, "media_files", [{ id: crypto.randomUUID(), path: video, kind: "edit_export", retention: "final", project_id: null, expires_at: hoursFromNow(opts.expired ? -1 : 20), deleted_at: null, created_at: now }]);
  await post(request, "short_sources", [
    {
      id,
      project_id: null,
      render_id: null,
      text_edit_export_id: null,
      title,
      video_path: video,
      duration_seconds: 70,
      look: "recording",
      channel_name: "Handset Graveyard",
      has_burned_captions: false,
      sentences: SENTENCES,
      pauses: PAUSES,
      words: [],
      scenes: [],
      options: {},
      find_status: "found",
      find_job_id: null,
      pick_job_id: null,
      zip_path: null,
      zip_job_id: null,
      created_by: null,
      created_at: now,
      updated_at: now,
    },
  ]);
  const short = (rank: number, t0: number, t1: number, extra: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(),
    source_id: id,
    rank,
    t0,
    t1,
    score: 80 - rank,
    reason: rank === 1 ? "Starts with a question and stands on its own" : "Keeps an even pace",
    first_line: SENTENCES[Math.round(t0 / 10)]!.text,
    last_line: SENTENCES[Math.round(t1 / 10) - 1]!.text,
    picked_by: "auto",
    title: SENTENCES[Math.round(t0 / 10)]!.text,
    framing: "fit",
    focus: 0.5,
    follow_action: false,
    caption_style_id: null,
    caption_options: {},
    show_channel_name: true,
    selected: rank === 1,
    status: "suggested",
    video_path: null,
    duration_seconds: null,
    lufs: null,
    true_peak_db: null,
    auto_checks: [],
    job_id: null,
    created_by: null,
    created_at: now,
    updated_at: now,
    ...extra,
  });
  const rows = [short(1, 0.25, 39.8), short(2, 40.25, 70)];
  if (opts.made) {
    const path = `tools/shorts/${crypto.randomUUID()}.mp4`;
    await post(request, "media_files", [{ id: crypto.randomUUID(), path, kind: "short_video", retention: "final", project_id: null, expires_at: hoursFromNow(23), deleted_at: null, created_at: now }]);
    Object.assign(rows[0]!, { status: "ready", video_path: path, duration_seconds: 39.55, lufs: -14.1, true_peak_db: -1.6 });
  }
  await post(request, "shorts", rows);
  return id;
}

test("the Shorts page lists finished videos and opens one", async ({ page, request }, info) => {
  const name = `Shorts take ${info.project.name} ${Date.now()}`;
  const editId = crypto.randomUUID();
  const exportId = crypto.randomUUID();
  const video = `tools/edit/${crypto.randomUUID()}.mp4`;
  const now = new Date().toISOString();
  await post(request, "media_files", [{ id: crypto.randomUUID(), path: video, kind: "edit_export", retention: "final", project_id: null, expires_at: hoursFromNow(20), deleted_at: null, created_at: now }]);
  await post(request, "text_edits", [{ id: editId, name, project_id: null, source_kind: "upload", status: "exported", created_at: now, updated_at: now }]);
  await post(request, "text_edit_exports", [
    { id: exportId, edit_id: editId, status: "ready", video_path: video, duration_seconds: 70, burn_captions: false, words: [{ w: "Why", s: 0.5, e: 0.8 }, { w: "now?", s: 0.9, e: 1.3 }], pauses: [[1.3, 2.4]], created_at: now },
  ]);
  await open(page, "/shorts");
  await expect(page.getByRole("heading", { name: "Shorts", exact: true })).toBeVisible();
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByText("This tool arrives in a later phase")).toHaveCount(0);
  await expectNoSideScroll(page);
  await page.getByRole("button", { name: `Cut Shorts from ${name}` }).click();
  await page.waitForURL(/\/shorts\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Find moments" })).toBeVisible();
  await expect(page.getByText("Press Find moments to get about 5 suggestions")).toBeVisible();
  await expectNoSideScroll(page);
});

test("moments: cards, Adjust stops only on pauses, title check, Add my own, Look and Make Shorts", async ({ page, request }, info) => {
  const title = `Dead phones ${info.project.name} ${Date.now()}`;
  const id = await seedSource(request, title);
  await open(page, `/shorts/${id}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const cards = page.getByTestId("moment-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.first().getByTestId("moment-range")).toHaveText("0:00–0:39 · 40 s");
  await expect(cards.first().getByText("Starts with a question and stands on its own")).toBeVisible();
  await expect(page.getByText("Not connected yet").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Make Shorts \(1\)/ })).toBeVisible();
  await expectNoSideScroll(page);

  // Adjust: one pause later moves the start to the next pause (10.25 s) — under 30 s shows amber; saved and kept.
  const first = cards.first();
  await first.getByRole("button", { name: "Adjust" }).click();
  await expect(first.getByTestId("adjust-length")).toHaveText("40 s");
  await first.getByRole("button", { name: "Start one pause later" }).click();
  await expect(first.getByTestId("adjust-length")).toHaveText("30 s — shorter than 30 s");
  await first.getByRole("button", { name: "Save edges" }).click();
  await expect(first.getByTestId("adjust")).toHaveCount(0);
  await reload(page);
  await expect(page.getByTestId("moment-card").first().getByTestId("moment-range")).toHaveText("0:10–0:39 · 30 s");

  // The title box runs the content rules.
  const box = page.getByTestId("moment-card").first().getByLabel("Title");
  await box.fill("Best casino bonus tricks");
  await expect(page.getByTestId("moment-card").first().getByText(/The studio does not make content about/)).toBeVisible();
  await box.fill("Why it vanished");

  // Ticking the second moment counts it in Make Shorts.
  await page.getByTestId("moment-card").nth(1).getByRole("checkbox", { name: "Pick moment 2" }).check();
  await expect(page.getByRole("button", { name: /Make Shorts \(2\)/ })).toBeVisible();

  // Add my own snaps to pauses.
  const add = page.getByTestId("add-moment");
  await add.getByLabel("Start").fill("20");
  await add.getByLabel("End").fill("45");
  await expect(add.getByTestId("add-moment-line")).toContainText("On the pauses");
  await add.getByLabel("Start").fill("1");
  await add.getByLabel("End").fill("69");
  await expect(add.getByTestId("add-moment-line")).toContainText("15 to 60 seconds");

  // The Look: right column on desktop, bottom sheet on phone.
  if (info.project.name === "phone-380") {
    await page.getByRole("button", { name: /^Look/ }).click();
    const sheet = page.getByRole("dialog", { name: "Look" });
    await expect(sheet.getByText("Framing")).toBeVisible();
    await expect(sheet.getByRole("radio", { name: /Fill/ })).toBeChecked();
    await expect(sheet.getByText("The preview needs the worker and the video.")).toBeVisible();
    // The tall preview uses the full width on a phone (capped at 240 px only from tablets up).
    const box = await sheet.getByTestId("shorts-preview").boundingBox();
    expect(box!.width).toBeGreaterThan(300);
    await sheet.getByRole("button", { name: "Close" }).click();
  } else {
    const panel = page.getByTestId("look-panel");
    await expect(panel.getByText("Framing")).toBeVisible();
    await panel.getByRole("radio", { name: /Fit/ }).check();
    await expect(panel.getByRole("switch")).toBeChecked();
    await expect(panel.getByTestId("shorts-preview")).toBeVisible();
  }
  await expectNoSideScroll(page);
});

test("Made tab: player, Download MP4, Copy title, countdown and Download all", async ({ page, request }, info) => {
  const id = await seedSource(request, `Made ${info.project.name} ${Date.now()}`, { made: true });
  await open(page, `/shorts/${id}?tab=made`);
  const card = page.getByTestId("made-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("link", { name: "Download MP4" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Copy title" })).toBeVisible();
  await expect(card.getByText(/Deleted in 2\d h/)).toBeVisible();
  await expect(card.getByText("-14.1 LUFS", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download all" })).toBeVisible();
  await expect(page.getByText("Shorts are deleted 24 hours after they are made.")).toBeVisible();
  await expectNoSideScroll(page);
});

test("a deleted source video says so and cannot make Shorts", async ({ page, request }, info) => {
  const id = await seedSource(request, `Gone ${info.project.name} ${Date.now()}`, { expired: true });
  await open(page, `/shorts/${id}`);
  await expect(page.getByText("This video was deleted by the 10-day cleanup.")).toBeVisible();
  await expect(page.getByText("Rebuild it to cut Shorts.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Make Shorts/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Find moments" })).toBeDisabled();
  await expectNoSideScroll(page);
});
