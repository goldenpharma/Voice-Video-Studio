import { expect, test, type APIRequestContext } from "@playwright/test";
import { FAKE_SUPABASE, expectNoSideScroll, fakeSignIn, open, seedProject } from "./helpers";

// Phase 9 — Build tab (sound, music, the 2-minute sample = STOP 2, the full video) and Check tab (step 7).
// The worker is not connected in these runs, so nothing is built here: renders are seeded as the worker would leave them.
test.skip(!process.env.E2E_FAKE_SUPABASE, "Build tests need the fake Supabase stand-in");
const EDITOR = process.env.E2E_FAKE_ROLE === "editor";

test.beforeEach(async ({ context, baseURL }) => {
  await fakeSignIn(context, baseURL!);
});

const SENTENCES = ["The Nextel phone used iDEN.", "It sold badly in its first year.", "Then the network closed.", "The end came fast."];
const STARTS = [0, 4, 9, 15];

type Seeded = { id: string; renderId: string };

async function seedBuild(request: APIRequestContext, title: string, opts: { sample: "ready" | "approved"; full?: boolean }): Promise<Seeded> {
  const approved = opts.sample === "approved";
  const id = await seedProject(request, {
    title,
    channel: "handset-graveyard",
    status: approved ? "working" : "needs_approval",
    currentStep: approved ? 7 : 5,
    script: SENTENCES.join(" "),
    steps: [
      { no: 1, state: "done" },
      { no: 2, state: "done" },
      { no: 3, state: "done" },
      { no: 4, state: "done" },
      { no: 5, state: approved ? "done" : "needs_owner" },
      { no: 6, state: opts.full ? "done" : "todo" },
    ],
  });
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 23 * 3600_000 + 50 * 60_000).toISOString();
  const post = (table: string, rows: unknown[]) => request.post(`${FAKE_SUPABASE}/__seed`, { data: { table, rows } });
  const vo = crypto.randomUUID();
  const voicePath = `projects/${id}/voiceover/${vo}.wav`;
  await post("voiceovers", [{ id: vo, project_id: id, source: "upload", name: "voice.wav", original_path: voicePath, wav_path: voicePath, duration_seconds: 20, accepted_at: now, is_current: true, created_at: now }]);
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
        t1: (STARTS[k + 1] ?? 20) - 0.2,
        matched: true,
        words: text.split(" ").map((w, j) => [w, STARTS[k]! + j * 0.5, STARTS[k]! + j * 0.5 + 0.4]),
      })),
      overrides: {},
      pauses: [
        [3.8, 4.1],
        [8.7, 9.1],
        [14.8, 15.1],
      ],
      duration_seconds: 20,
      created_at: now,
    },
  ]);
  await post("chapters", [{ id: crypto.randomUUID(), project_id: id, no: 1, title: "The launch", sentence_index: 0, t0: 0, source: "heading", created_at: now }]);
  const plan = crypto.randomUUID();
  await post("scene_plans", [{ id: plan, project_id: id, version: 1, look: "doodle", character_style: "stick", status: "approved", summary_lines: [], counts: {}, notes: "", music_on: false, created_at: now, updated_at: now }]);
  const scenes = [
    { kind: "doodle", description: "Phone with iDEN label", spec: { layout: "single", items: [{ type: "text", text: "iDEN" }] } },
    { kind: "photo_full", description: "Real Nextel phone photo", spec: { photo_query: "Nextel phone" } },
    { kind: "text_card", description: "The end", spec: { text: [{ text: "The end", role: "big" }] } },
  ];
  await post(
    "scenes",
    scenes.map((s, k) => ({ id: crypto.randomUUID(), project_id: id, plan_id: plan, idx: k + 1, chapter_no: 1, t0: [0, 4, 9][k], t1: [4, 9, 20][k], sentence_from: k, sentence_to: k, needs: [], asset_ids: [], prompt: null, style_slug: null, spec_hash: `h${k}`, thumb_path: null, updated_at: now, ...s })),
  );
  const checks = [
    { key: "av_sync", ok: true, line: "0:09.00 vs 0:09.02 — OK, within 0.05 s" },
    { key: "loudness", ok: true, line: "−14.1 LUFS, peak −1.7 dB — OK" },
    { key: "spelling", ok: true, line: "No spelling problems in on-screen text — OK" },
    { key: "labels", ok: true, line: "No “AI illustration” labels in frames — OK" },
  ];
  const sampleId = crypto.randomUUID();
  const samplePath = `projects/${id}/render_sample/${sampleId}.mp4`;
  await post("media_files", [{ id: crypto.randomUUID(), path: samplePath, kind: "render_sample", retention: "working", project_id: id, expires_at: later, deleted_at: null, created_at: now }]);
  await post("renders", [
    { id: sampleId, project_id: id, kind: "sample", look: "doodle", plan_id: plan, status: opts.sample, t_end: 9, video_path: samplePath, sheet_path: null, duration_video: 9, duration_audio: 9.02, lufs: -14.1, true_peak_db: -1.7, bytes: 3_000_000, auto_checks: checks, frames: [], more_frames: [], parts: [], sound: {}, scenes_drawn: 2, scenes_reused: 0, failed_scene: null, job_id: null, approved_by: null, approved_at: approved ? now : null, change_comment: null, created_by: null, created_at: now, updated_at: now },
  ]);
  if (!opts.full) return { id, renderId: sampleId };
  const fullId = crypto.randomUUID();
  const fullPath = `projects/${id}/render_full/${fullId}.mp4`;
  await post("media_files", [{ id: crypto.randomUUID(), path: fullPath, kind: "render_full", retention: "final", project_id: id, expires_at: later, deleted_at: null, created_at: now }]);
  const frames = [1, 5, 10, 16].map((t, k) => ({ t, scene_idx: Math.min(3, k + 1), chapter_label: "01 THE LAUNCH", path: `projects/${id}/render_frame/${crypto.randomUUID()}.jpg` }));
  await post("renders", [
    {
      id: fullId,
      project_id: id,
      kind: "full",
      look: "doodle",
      plan_id: plan,
      status: "ready",
      t_end: 20,
      video_path: fullPath,
      sheet_path: null,
      duration_video: 20,
      duration_audio: 20.01,
      lufs: -14.2,
      true_peak_db: -1.6,
      bytes: 9_000_000,
      auto_checks: [...checks, { key: "stills", ok: false, line: "Longer than 12 s: scene 3 (11.0 s)" }],
      frames,
      more_frames: [],
      parts: [],
      sound: {},
      scenes_drawn: 3,
      scenes_reused: 0,
      failed_scene: null,
      job_id: null,
      approved_by: null,
      approved_at: null,
      change_comment: null,
      created_by: null,
      created_at: now,
      updated_at: now,
    },
  ]);
  return { id, renderId: fullId };
}

test("owner watches the sample's checks, approves STOP 2 and the full video unlocks", async ({ page, request }, info) => {
  test.skip(EDITOR, "owner test");
  const { id } = await seedBuild(request, `Build sample ${info.project.name}`, { sample: "ready" });
  await open(page, `/projects/${id}?tab=build`);
  await expect(page.getByTestId("ready-plan")).toContainText("Scene plan approved");
  await expect(page.getByTestId("ready-voice")).toContainText("Voiceover accepted");
  await expect(page.getByTestId("ready-photos")).toContainText("Photos: 0 of 1 ready");
  const sample = page.getByTestId("sample-card");
  await expect(sample.getByText("Builds the first 2 minutes in full final quality.")).toBeVisible();
  await expect(sample.getByText("Needs your approval", { exact: true })).toBeVisible();
  await expect(sample.getByText("0:09.00 vs 0:09.02 — OK, within 0.05 s")).toBeVisible();
  await expect(sample.getByText("−14.1 LUFS, peak −1.7 dB — OK")).toBeVisible();
  await expect(page.getByTestId("full-locked")).toHaveText("Approve the 2-minute sample first");
  await expectNoSideScroll(page);

  await sample.getByRole("button", { name: "Approve sample" }).click();
  await expect(page.getByText("Sample approved. You can build the full video now.")).toBeVisible();
  await expect(page.getByTestId("full-locked")).toHaveCount(0);
  await expect(page.getByTestId("full-card").getByRole("button", { name: "Build full video" })).toBeVisible();
  await expectNoSideScroll(page);
});

test("music is off by default; switching it on asks for the rights and a credit, and Make a track needs the ElevenLabs key", async ({ page, request }, info) => {
  test.skip(EDITOR, "owner test");
  const { id } = await seedBuild(request, `Build music ${info.project.name}`, { sample: "ready" });
  await open(page, `/projects/${id}?tab=build`);
  const sound = page.getByTestId("sound-card");
  await expect(sound.getByTestId("sfx-switch")).toBeChecked();
  await expect(sound.getByTestId("music-switch")).not.toBeChecked();
  await sound.getByTestId("music-switch").check();
  await expect(sound.getByText("I have the rights to use this track", { exact: true })).toBeVisible();
  await expect(sound.getByText("Tick “I have the rights to use this track” first.")).toBeVisible();
  await sound.getByRole("button", { name: "Make a track" }).click();
  await expect(sound.getByText(/Not connected yet/)).toBeVisible();
  await sound.getByTestId("save-sound").click();
  await expect(page.getByText("Sound settings saved. They are used at the next build.")).toBeVisible();
  await expectNoSideScroll(page);
});

test("owner checks the full video: frames with the spoken words, a red check accepted with a reason, all ticks, step 7 done", async ({ page, request }, info) => {
  test.skip(EDITOR, "owner test");
  const { id } = await seedBuild(request, `Check ${info.project.name}`, { sample: "approved", full: true });
  await open(page, `/projects/${id}?tab=build`);
  await expect(page.getByTestId("full-countdown")).toContainText(/Deleted in 23 h (4|5)\d min — download it or schedule it before then\./);
  await open(page, `/projects/${id}?tab=check`);
  await expect(page.getByTestId("sheet-frame")).toHaveCount(4);
  await expect(page.getByTestId("contact-sheet").getByText(/The Nextel phone used iDEN\./).first()).toBeVisible();
  await expect(page.getByTestId("check-av_sync")).toContainText("within 0.05 s");
  await expect(page.getByTestId("qc-done")).toBeDisabled();
  await expectNoSideScroll(page);

  for (const key of ["picture_matches", "names_spelling", "chapters_on_time", "ai_blend", "audio_clean", "played_once"]) {
    await page.getByTestId(`tick-${key}`).check();
    await expect(page.getByTestId(`tick-${key}`)).toBeChecked();
  }
  await page.getByTestId("check-stills").getByRole("button", { name: "Override" }).click();
  await page.getByLabel("Why is this OK?").fill("The map scene moves slowly on purpose");
  await page.getByRole("button", { name: "Accept with this reason" }).click();
  await expect(page.getByText("Accepted by the owner: The map scene moves slowly on purpose")).toBeVisible();
  await page.getByTestId("qc-done").click();
  await expect(page.getByText("Quality check done.")).toBeVisible();
  await expectNoSideScroll(page);
});

test("editor sees 'Waiting for the owner' with Send to owner, and the full video locked", async ({ page, request }, info) => {
  test.skip(!EDITOR, "editor test");
  const { id } = await seedBuild(request, `Build editor ${info.project.name}`, { sample: "ready" });
  await open(page, `/projects/${id}?tab=build`);
  const sample = page.getByTestId("sample-card");
  await expect(sample.getByRole("button", { name: "Waiting for the owner" })).toBeDisabled();
  await expect(sample.getByText("Needs your approval", { exact: true })).toHaveCount(0);
  await expect(sample.getByRole("button", { name: "Approve sample" })).toHaveCount(0);
  await expect(page.getByTestId("full-locked")).toBeVisible();
  await sample.getByRole("button", { name: "Send to owner" }).click();
  await expect(page.getByText("Sent to the owner.")).toBeVisible();
  await expectNoSideScroll(page);
});
