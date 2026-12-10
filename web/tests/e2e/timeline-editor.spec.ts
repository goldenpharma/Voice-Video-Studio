import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, reload, seedProject } from "./helpers";
import { pictureHash, soundHash, soundInputs, SOUND_KEY } from "@/lib/editor-core";
import { DEFAULT_SOUND } from "@/lib/render-core";

// Phase 12 — the timeline editor. Desktop (1280): change a scene's text, undo, redo (kept after a reload), Rebuild
// changes. Phone (380): watch and comment only. The worker is not connected in these runs, so Rebuild changes reaches
// the server and answers "Not connected yet"; the rebuild itself (remix / redraw / re-approval) is unit-tested.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Editor tests need the fake Supabase stand-in");

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const SENTENCES = ["The Nextel phone used iDEN.", "It sold badly in its first year.", "Then the network closed.", "The end came fast."];
const STARTS = [0, 4, 9, 15];

/** A project with an approved plan of three scenes and a 20-second sample built from exactly these scenes. */
async function seedEdit(request: APIRequestContext, title: string, seconds = 20): Promise<string> {
  const id = await seedProject(request, {
    title,
    channel: "handset-graveyard",
    status: "needs_approval",
    currentStep: 5,
    script: SENTENCES.join(" "),
    steps: [
      { no: 1, state: "done" },
      { no: 2, state: "done" },
      { no: 3, state: "done" },
      { no: 4, state: "done" },
      { no: 5, state: "needs_owner" },
    ],
  });
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 23 * 3600_000).toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  const vo = crypto.randomUUID();
  const voicePath = `projects/${id}/voiceover/${vo}.wav`;
  await post("voiceovers", [{ id: vo, project_id: id, source: "upload", name: "voice.wav", original_path: voicePath, wav_path: voicePath, duration_seconds: seconds, accepted_at: now, is_current: true, peaks_path: null, created_at: now }]);
  await post("media_files", [{ id: crypto.randomUUID(), path: voicePath, kind: "voiceover", retention: "working", project_id: id, expires_at: later, deleted_at: null, created_at: now }]);
  await post("alignments", [
    {
      id: crypto.randomUUID(),
      project_id: id,
      voiceover_id: vo,
      script_version: 1,
      sentences: SENTENCES.map((text, k) => ({
        i: k,
        para: 0,
        chapter_no: null,
        text,
        t0: STARTS[k],
        t1: (STARTS[k + 1] ?? seconds) - 0.2,
        matched: true,
        words: text.split(" ").map((w, j) => [w, STARTS[k]! + j * 0.5, STARTS[k]! + j * 0.5 + 0.4]),
      })),
      overrides: {},
      pauses: [
        [3.8, 4.1],
        [8.7, 9.1],
        [14.8, 15.1],
      ],
      duration_seconds: seconds,
      created_at: now,
    },
  ]);
  await post("chapters", [{ id: crypto.randomUUID(), project_id: id, no: 1, title: "The launch", sentence_index: 0, t0: 0, source: "heading", created_at: now }]);
  const plan = crypto.randomUUID();
  await post("scene_plans", [{ id: plan, project_id: id, version: 1, look: "doodle", character_style: "stick", status: "approved", summary_lines: [], counts: {}, notes: "", music_on: false, approved_scenes: null, created_at: now, updated_at: now }]);
  const scenes = [
    { kind: "doodle", description: "Phone with iDEN label", spec: { layout: "single", items: [{ type: "text", text: "iDEN" }] }, t0: 0, t1: 4 },
    { kind: "text_card", description: "Sales", spec: { text: [{ text: "Sold badly", role: "big" }] }, t0: 4, t1: 8.9 },
    { kind: "text_card", description: "The end", spec: { text: [{ text: "The end", role: "big" }] }, t0: 8.9, t1: seconds },
  ].map((s, k) => ({ id: crypto.randomUUID(), project_id: id, plan_id: plan, idx: k + 1, chapter_no: 1, sentence_from: k, sentence_to: k === 2 ? 3 : k, needs: [], asset_ids: [], prompt: null, style_slug: null, spec_hash: `h${k}`, thumb_path: null, updated_at: now, ...s }));
  await post("scenes", scenes);
  // The build's hashes, worked out the same way the app does, so nothing shows as changed at the start.
  const hashes: Record<string, string> = Object.fromEntries(scenes.map((s) => [s.id, pictureHash({ ...s, slots: null }, "doodle", "stick")]));
  hashes[SOUND_KEY] = soundHash(soundInputs(DEFAULT_SOUND, null), scenes);
  const sampleId = crypto.randomUUID();
  const samplePath = `projects/${id}/render_sample/${sampleId}.mp4`;
  await post("media_files", [{ id: crypto.randomUUID(), path: samplePath, kind: "render_sample", retention: "working", project_id: id, expires_at: later, deleted_at: null, created_at: now }]);
  await post("renders", [
    { id: sampleId, project_id: id, kind: "sample", look: "doodle", plan_id: plan, status: "ready", t_end: 20, video_path: samplePath, sheet_path: null, duration_video: 20, duration_audio: 20.01, lufs: -14.1, true_peak_db: -1.7, bytes: 3_000_000, auto_checks: [], frames: [], more_frames: [], parts: [], sound: {}, scene_hashes: hashes, scenes_drawn: 3, scenes_reused: 0, failed_scene: null, job_id: null, approved_by: null, approved_at: null, change_comment: null, created_by: null, created_at: now, updated_at: now },
  ]);
  return id;
}

test("desktop: change a scene's text, undo, redo (kept after a reload) and rebuild the changes", async ({ page, request }, info) => {
  test.skip(info.project.name !== "desktop-1280", "desktop editing");
  const id = await seedEdit(request, `Timeline ${info.project.name}`);
  await open(page, `/projects/${id}/editor`);
  const status = page.getByTestId("editor-status");
  await expect(status).toHaveText("Your video is ready to download");
  await expect(page.getByTestId("scene-tile")).toHaveCount(3);
  await expect(page.getByTestId("word-chip").first()).toBeVisible();
  await expect(page.getByText("Select a scene to change it.")).toBeVisible();

  await page.getByRole("button", { name: /^Scene 1, 4\.0s/ }).click();
  const panel = page.getByTestId("scene-panel");
  await expect(panel.getByTestId("scene-words")).toContainText("The Nextel phone used iDEN.");
  await panel.getByTestId("edit-scene").click();
  const dialog = page.getByRole("dialog", { name: "Scene 1" });
  await dialog.getByLabel("On-screen text (one line each)").fill("Nextel iDEN");
  await dialog.getByRole("button", { name: "Save scene" }).click();
  await expect(status).toHaveText("1 scene changed — rebuild to see it");
  await expect(page.getByTestId("changed-overlay")).toBeVisible();

  await page.getByTestId("undo").click();
  await expect(status).toHaveText("Your video is ready to download");
  await expect(page.getByTestId("redo")).toBeEnabled();
  await page.getByTestId("redo").click();
  await expect(status).toHaveText("1 scene changed — rebuild to see it");

  // History is kept on the server: after a reload the change is still there and can be undone.
  await reload(page);
  await expect(status).toHaveText("1 scene changed — rebuild to see it");
  await expect(page.getByTestId("undo")).toBeEnabled();

  await page.getByTestId("rebuild-changes").click();
  await expect(page.getByText("Not connected yet — add your key in Settings").first()).toBeVisible();
  await expectNoSideScroll(page);
});

test("phone: watch, tap a scene and leave a note — no editing tools", async ({ page, request }, info) => {
  test.skip(info.project.name !== "phone-380", "phone view");
  // Longer than 5 minutes, so a fit-to-screen zoom would squeeze a 4-second scene to a few pixels.
  const id = await seedEdit(request, `Timeline ${info.project.name}`, 360);
  await open(page, `/projects/${id}/editor`);
  await expect(page.getByText("Editing works on a wider screen. Tap a scene to see it and leave a note.")).toBeVisible();
  await expect(page.getByTestId("play")).toBeVisible();
  await expect(page.getByTestId("editor-time")).toBeVisible();
  await expect(page.getByTestId("notes-button")).toBeVisible();
  await expect(page.getByTestId("undo")).toHaveCount(0);
  await expect(page.getByTestId("rebuild-changes")).toHaveCount(0);
  await expect(page.getByTestId("zoom")).toHaveCount(0);
  await expectNoSideScroll(page);
  // Every scene tile stays a real tap target (≥ 44 px wide); the strip scrolls inside its own box.
  const tile = page.getByTestId("scene-tile").first();
  await expect(tile).toBeVisible();
  expect((await tile.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  for (const name of ["play", "notes-button"]) expect((await page.getByTestId(name).boundingBox())!.width).toBeGreaterThanOrEqual(44);

  await page.getByRole("button", { name: /^Scene 2,/ }).click();
  const sheet = page.getByTestId("scene-sheet");
  await expect(sheet.getByTestId("scene-words")).toContainText("It sold badly in its first year.");
  await expect(sheet.getByTestId("edit-scene")).toHaveCount(0);
  await sheet.getByTestId("note-text").fill("Scene 2: show the sales chart");
  await sheet.getByTestId("note-save").click();
  await expect(page.getByText("Note saved.")).toBeVisible();
  await expect(sheet.getByTestId("note")).toContainText("Scene 2: show the sales chart");
  await expectNoSideScroll(page);
});
