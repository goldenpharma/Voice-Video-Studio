import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, reload } from "./helpers";

// Phase 13 — Edit by text. Desktop (1280): cut a word, undo/redo (kept after a reload), remove fillers with the count
// shown first, shorten pauses with the time saved, and the export's private-details tick. Phone (380): read and play
// only. The worker is not connected in these runs, so Export reaches the server and answers "Not connected yet"; the
// cutting itself is tested on the worker with real files.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Edit by text tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const WORDS = [
  { w: "So", s: 0.2, e: 0.44 },
  { w: "um", s: 0.5, e: 0.74, f: "um", fn: 1 },
  { w: "this", s: 0.8, e: 1.04 },
  { w: "works.", s: 1.1, e: 1.34 },
  { w: "Then", s: 3.0, e: 3.24 },
  { w: "you", s: 3.3, e: 3.54, f: "you know", fn: 2 },
  { w: "know", s: 3.6, e: 3.84 },
  { w: "it", s: 3.9, e: 4.1 },
  { w: "ends.", s: 4.2, e: 4.5 },
];

async function seedEditRow(request: APIRequestContext, name: string): Promise<string> {
  const id = crypto.randomUUID();
  const path = `tools/edit/${crypto.randomUUID()}.mp4`;
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 23 * 3600_000).toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  await post("media_files", [{ id: crypto.randomUUID(), path, kind: "edit_source", retention: "working", project_id: null, expires_at: later, deleted_at: null, created_at: now }]);
  await post("text_edits", [
    {
      id,
      project_id: null,
      source_kind: "upload",
      source_render_id: null,
      source_path: path,
      source_bytes: 5000,
      name,
      language: "en-US",
      duration_seconds: 10,
      has_video: true,
      width: 1920,
      height: 1080,
      fps: 30,
      status: "ready",
      words: WORDS,
      pauses: [{ i: 3, s: 1.4, e: 3.0 }],
      state: {},
      proxy_path: null,
      poster_path: null,
      peaks_path: null,
      source_fingerprint: null,
      private_checked_by: null,
      private_checked_at: null,
      caption_style_id: null,
      caption_options: {},
      burn_captions: false,
      job_id: null,
      note: "",
      created_by: null,
      created_at: now,
      updated_at: now,
    },
  ]);
  return id;
}

test("the list page: upload card and recent edits", async ({ page, request }, info) => {
  const name = `Screen take ${info.project.name} ${Date.now()}`;
  await seedEditRow(request, name);
  await open(page, "/edit-by-text");
  await expect(page.getByRole("heading", { name: "Edit by text" })).toBeVisible();
  await expect(page.getByText("Upload a recording, then edit it like a document.")).toBeVisible();
  await expect(page.getByLabel("Choose or drop a recording")).toBeAttached();
  await expect(page.getByRole("radio", { name: "Tamil" })).toBeVisible();
  await expect(page.getByRole("link", { name })).toBeVisible();
  await expectNoSideScroll(page);
});

test("desktop: cut a word, undo and redo (kept after a reload), fillers and pauses, export asks for the private tick", async ({ page, request }, info) => {
  test.skip(info.project.name !== "desktop-1280", "desktop editing");
  const id = await seedEditRow(request, `Cut test ${Date.now()}`);
  await open(page, `/edit-by-text/${id}`);
  const summary = page.getByTestId("edit-summary");
  await expect(summary).toHaveText("Original 0:10 → Now 0:10 · 0 cuts");
  await expect(page.getByText("Cutting works on a wider screen.")).toHaveCount(0);

  await page.locator('[data-i="2"]').click();
  await page.getByTestId("selection-bar").getByRole("button", { name: "Cut" }).click();
  await expect(summary).toContainText("· 1 cut");
  await expect(page.locator('[data-i="2"]')).toHaveClass(/line-through/);

  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(summary).toContainText("· 0 cuts");
  await page.getByRole("button", { name: /^Redo/ }).click();
  await expect(summary).toContainText("· 1 cut");
  await reload(page);
  await expect(page.getByTestId("edit-summary")).toContainText("· 1 cut");

  // Restore brings the word back.
  await page.locator('[data-i="2"]').click();
  await page.getByTestId("selection-bar").getByRole("button", { name: "Restore" }).click();
  await expect(page.getByTestId("edit-summary")).toContainText("· 0 cuts");

  await page.getByRole("button", { name: "Remove filler words" }).click();
  const fillers = page.getByRole("dialog", { name: "Remove filler words" });
  await expect(fillers.getByText("“um”")).toBeVisible();
  await expect(fillers.getByText("“you know”")).toBeVisible();
  await fillers.getByRole("button", { name: "Remove 2" }).click();
  await expect(page.getByTestId("edit-summary")).toContainText("· 2 cuts");

  await page.getByRole("button", { name: "Shorten pauses" }).click();
  const pauses = page.getByRole("dialog", { name: "Shorten pauses" });
  await expect(pauses.getByTestId("pauses-plan")).toHaveText("1 pause — saves 1.2 s.");
  await pauses.getByRole("button", { name: "Shorten 1" }).click();
  await expect(page.getByTestId("edit-summary")).toContainText("· 3 cuts");

  await page.getByTestId("export-open").click();
  const exp = page.getByRole("dialog", { name: "Export video" });
  await expect(exp.getByLabel("Even out the loudness")).toBeDisabled();
  await expect(exp.getByTestId("export-start")).toBeDisabled();
  await exp.getByTestId("private-tick").check();
  await exp.getByTestId("export-start").click();
  await expect(page.getByText("Not connected yet — add your key in Settings").first()).toBeVisible();
  await expectNoSideScroll(page);
});

test("phone: read and play only", async ({ page, request }, info) => {
  test.skip(info.project.name !== "phone-380", "phone view");
  const id = await seedEditRow(request, `Phone read ${Date.now()}`);
  await open(page, `/edit-by-text/${id}`);
  await expect(page.getByText("Cutting works on a wider screen.")).toBeVisible();
  await expect(page.getByTestId("transcript")).toContainText("works.");
  await expect(page.getByTestId("edit-summary")).toHaveText("Original 0:10 → Now 0:10 · 0 cuts");
  await expect(page.getByRole("toolbar", { name: "Edit tools" })).toHaveCount(0);
  // Words are 44 px tap targets on phones; a tap plays from the word (scrolling never seeks) and never selects.
  const box = await page.locator('[data-i="2"]').boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.locator('[data-i="2"]').click();
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  await expectNoSideScroll(page);
});
