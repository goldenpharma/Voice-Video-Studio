import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps, type StepState } from "@/lib/steps-core";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { MANUAL_TICKS } from "@/lib/render-core";

// Phase 9 — the video builder on the app side: STOP 2 (owner-only, enforced on the server), the full video locked until
// the sample is approved, what the worker is sent, what is stored when it answers, the quality check and music money.

let db: FakeDb;
let role: "owner" | "editor" = "owner";
let jobSeq = 0;
let elevenSaved = true;
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: unknown; stepNo?: number | null; keys?: string[] }[] = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/secrets", () => ({ secretStatus: async () => [{ name: "elevenlabs_api_key", connected: elevenSaved }] }));
vi.mock("@/lib/channels", () => ({
  getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", min_length_seconds: 10, brand_terms: ["iDEN"] }),
  listChannels: async () => [],
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: unknown; projectId: string; stepNo?: number | null; keys?: string[] }) => {
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, files: req.files, spend: req.spend, stepNo: req.stepNo, keys: req.keys });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", input: { ...req.input, _files: req.files }, result: null, percent: 10, title: "t", created_at: "", attempt: 1 });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));
vi.mock("@/lib/auth", () => ({ requireMember: vi.fn(async () => (role === "owner" ? OWNER : EDITOR)) }));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as const;

const render = await import("@/lib/render");
const actions = await import("@/app/(app)/projects/[id]/build-actions");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const PLAN = "33333333-3333-4333-8333-333333333333";
const PHOTO = "44444444-4444-4444-8444-444444444444";
const VOICE_PATH = `projects/${P}/voiceover/${VO}.wav`;
const later = () => new Date(Date.now() + 20 * 3600_000).toISOString();

function seed(states: Partial<Record<number, StepState>> = { 1: "done", 2: "done", 3: "done", 4: "done", 5: "needs_owner" }, withPhoto = true) {
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", script_text: "The Nextel phone used iDEN. It sold badly. The end came fast.", archived_at: null, status: "working", current_step: 5, planned_publish_at: null, music_enabled: false });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: states[s.step_no] ?? "todo" });
  db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: "2026-12-09T00:00:00Z", wav_path: VOICE_PATH, original_path: VOICE_PATH, created_at: "2026-12-09T00:00:00Z" });
  db.rows("media_files").push({ id: "f1", path: VOICE_PATH, expires_at: later(), deleted_at: null });
  db.rows("alignments").push({
    id: "a1",
    project_id: P,
    voiceover_id: VO,
    script_version: 1,
    sentences: [
      { i: 0, para: 0, chapter_no: null, text: "The Nextel phone used iDEN.", t0: 0, t1: 3.8, matched: true, words: [["The", 0, 0.3], ["Nextel", 0.3, 0.9]] },
      { i: 1, para: 0, chapter_no: null, text: "It sold badly.", t0: 4, t1: 8.7, matched: true },
      { i: 2, para: 0, chapter_no: null, text: "The end came fast.", t0: 9, t1: 12, matched: true },
    ],
    overrides: {},
    pauses: [
      [3.8, 4.1],
      [8.7, 9.1],
    ],
    duration_seconds: 12,
    created_at: "2026-12-09T00:00:00Z",
  });
  db.rows("chapters").push({ id: "c-1", project_id: P, no: 1, title: "The launch", sentence_index: 0, t0: 0, source: "heading" });
  db.rows("scene_plans").push({ id: PLAN, project_id: P, version: 1, look: "doodle", character_style: "stick", status: "approved", summary_lines: [], counts: {}, notes: "", music_on: false, created_at: "2026-12-09T00:00:00Z", updated_at: "2026-12-09T00:00:00Z" });
  const sc = [
    { kind: "doodle", spec: { layout: "single", items: [{ type: "text", text: "iDEN Nextle" }] }, description: "Phone" },
    { kind: "photo_full", spec: { photo_query: "Nextel" }, description: "Nextel store photo" },
    { kind: "text_card", spec: { text: [{ text: "The end", role: "big" }] }, description: "End" },
  ];
  sc.forEach((s, k) => db.rows("scenes").push({ id: `5555555${k}-0000-4000-8000-000000000000`, project_id: P, plan_id: PLAN, idx: k + 1, chapter_no: 1, t0: [0, 4, 9][k], t1: [4, 9, 12][k], sentence_from: k, sentence_to: k, needs: [], asset_ids: [], prompt: null, style_slug: null, spec_hash: `h${k}`, thumb_path: null, updated_at: "", ...s }));
  if (withPhoto) {
    db.rows("assets").push({ id: PHOTO, project_id: P, kind: "photo", path: `projects/${P}/asset_original/${PHOTO}.jpg`, card_path: null, cutout_path: null, treatment: "full", crop: null, gate: "pass", width: 2600, fetch_state: "ready" });
    db.rows("media_files").push({ id: "f2", path: `projects/${P}/asset_original/${PHOTO}.jpg`, expires_at: later(), deleted_at: null });
    db.rows("scene_assets").push({ scene_id: "55555551-0000-4000-8000-000000000000", slot: "main", project_id: P, asset_id: PHOTO, state: "attached" });
  }
}

function jobOf(r: { ok: boolean; data?: { jobId: string } }): string {
  if (!r.ok || !r.data) throw new Error("build did not start");
  return r.data.jobId;
}

const step = (n: number) => db.rows("project_steps").find((s) => s.step_no === n)!;
const renders = () => db.rows("renders");

/** The worker finished a job: run the app's on-complete handler as the callback would. */
async function finish(jobId: string, result: Record<string, unknown>) {
  const job = db.rows("jobs").find((j) => j.id === jobId)!;
  Object.assign(job, { status: "done", result });
  await render.onRenderComplete(job as never, result);
}

const RESULT = {
  t_end: 9.0,
  video_path: `projects/${P}/render_sample/66666666-6666-4666-8666-666666666666.mp4`,
  sheet_path: `projects/${P}/render_sheet/77777777-7777-4777-8777-777777777777.jpg`,
  duration_video: 9.0,
  duration_audio: 9.02,
  lufs: -14.1,
  true_peak_db: -1.7,
  bytes: 3_000_000,
  scenes_drawn: 2,
  scenes_reused: 0,
  auto_checks: [
    { key: "av_sync", ok: true, line: "0:09.00 vs 0:09.02 — OK, within 0.05 s" },
    { key: "loudness", ok: true, line: "−14.1 LUFS, peak −1.7 dB — OK" },
  ],
  frames: [{ t: 1.2, scene_idx: 1, chapter_label: "01 THE LAUNCH", path: `projects/${P}/render_frame/88888888-8888-4888-8888-888888888888.jpg` }],
};

beforeEach(() => {
  db = new FakeDb();
  role = "owner";
  jobSeq = 0;
  elevenSaved = true;
  started.length = 0;
});

describe("STOP 2 — the 2-minute sample", () => {
  it("sends the worker the scenes, the photo files and the voice; step 5", async () => {
    seed();
    role = "editor";
    const r = await actions.buildSampleAction(P);
    expect(r.ok).toBe(true);
    const job = started[0]!;
    expect(job.type).toBe("render.sample");
    expect(job.stepNo).toBe(5);
    expect(job.files!.voice).toBe(VOICE_PATH);
    const scenes = job.input.scenes as { idx: number; slots?: Record<string, { file: string }> }[];
    const file = scenes[1]!.slots!.main!.file;
    expect(job.files![file]).toBe(`projects/${P}/asset_original/${PHOTO}.jpg`);
    expect(job.input.sound).toEqual({ sfx_enabled: true, sfx_level_db: -20 });
    expect(renders()[0]!.status).toBe("building");
  });

  it("captions are not burned unless the project has them on", async () => {
    seed();
    await actions.buildSampleAction(P);
    expect(started[0]!.input.captions).toBeUndefined();
  });

  it("burned-in captions carry the Phase 12 caption fixes (a fixed word, a forced new caption)", async () => {
    seed();
    Object.assign(db.rows("projects")[0]!, { burn_captions: true, caption_style_id: "cs1", caption_options: { size: "L" } });
    db.rows("caption_styles").push({ id: "cs1", slug: "clean-bar", name: "Clean bar", config: { mode: "line", sizes: { M: 50, L: 64 } }, builtin: true, created_at: "1" });
    db.rows("caption_overrides").push({ project_id: P, word_index: 1, word: "Nextel", text: "NEXTEL", new_cue: true });
    db.rows("caption_overrides").push({ project_id: P, word_index: 0, word: "Stale", text: "ignored", new_cue: false });
    await actions.buildSampleAction(P);
    const cap = started[0]!.input.captions as { burn: boolean; style: unknown; options: { size: string }; words: unknown[] };
    expect(cap.burn).toBe(true);
    expect(cap.style).toEqual({ mode: "line", sizes: { M: 50, L: 64 } });
    expect(cap.options.size).toBe("L");
    expect(cap.words).toEqual([
      { w: "The", s: 0, e: 0.3 },
      { w: "NEXTEL", s: 0.3, e: 0.9, new_cue: true },
    ]);
  });

  it("a sample may build with a photo missing; the full video may not", async () => {
    seed(undefined, false);
    const s = await actions.buildSampleAction(P);
    expect(s.ok).toBe(true);
    await finish(jobOf(s), RESULT);
    await actions.approveSampleAction(P);
    const full = await actions.buildFullAction(P);
    expect(full).toEqual({ ok: false, error: expect.stringContaining("Scene 2 still needs a photo") });
  });

  it("only the owner approves — an editor's approval is refused on the server — and the full video stays locked until then", async () => {
    seed();
    const s = await actions.buildSampleAction(P);
    await finish(jobOf(s), RESULT);
    const row = renders()[0]!;
    expect(row.status).toBe("ready");
    expect(row.lufs).toBe(-14.1);
    // The app adds the on-screen spelling check: "Nextle" is not in the script.
    expect((row.auto_checks as { key: string; ok: boolean }[]).find((c) => c.key === "spelling")!.ok).toBe(false);

    role = "editor";
    expect(await actions.approveSampleAction(P)).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    expect(await actions.buildFullAction(P)).toEqual({ ok: false, error: "Approve the 2-minute sample first." });
    expect((await actions.sendSampleAction(P)).ok).toBe(true);

    role = "owner";
    expect((await actions.approveSampleAction(P)).ok).toBe(true);
    expect(step(5).state).toBe("done");
    expect(renders()[0]!.status).toBe("approved");
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 2, decision: "approved", decided_by: "m1" });

    role = "editor";
    const full = await actions.buildFullAction(P);
    expect(full.ok).toBe(true);
    expect(started[1]).toMatchObject({ type: "render.full", stepNo: 6 });
  });

  it("the owner can ask for changes with a comment; editors see it and build again", async () => {
    seed();
    const s = await actions.buildSampleAction(P);
    await finish(jobOf(s), RESULT);
    role = "editor";
    expect((await actions.askSampleChangesAction(P, "Slower push-in")).ok).toBe(false);
    role = "owner";
    expect((await actions.askSampleChangesAction(P, "Slower push-in")).ok).toBe(true);
    expect(renders()[0]).toMatchObject({ status: "changes_asked", change_comment: "Slower push-in" });
    expect(step(5).state).toBe("todo");
    role = "editor";
    expect((await actions.buildSampleAction(P)).ok).toBe(true);
    expect(renders().map((r) => r.status).sort()).toEqual(["building", "superseded"]);
  });

  it("a build that stopped at a scene names that scene", async () => {
    seed();
    const s = await actions.buildSampleAction(P);
    const job = db.rows("jobs").find((j) => j.id === jobOf(s))!;
    await render.onRenderProgress(job as never, { failed_scene: 2, code: "asset_missing" });
    Object.assign(job, { status: "failed", error_what: "x", error_try: "y" });
    const view = await render.buildView(P);
    expect(view!.sample!.render.status).toBe("failed");
    expect(view!.sample!.failure!.what).toBe("The video could not be built at scene 2 ('Nextel store photo').");
  });
});

describe("step 7 — quality check", () => {
  async function fullBuilt() {
    seed({ 1: "done", 2: "done", 3: "done", 4: "done", 5: "done" });
    db.rows("renders").push({ id: "99999999-0000-4000-8000-000000000001", project_id: P, kind: "sample", status: "approved", plan_id: PLAN, auto_checks: [], frames: [], more_frames: [], parts: [], sound: {}, created_at: "2026-12-09T00:00:00Z" });
    const f = await actions.buildFullAction(P);
    expect(f.ok).toBe(true);
    await finish(jobOf(f), { ...RESULT, video_path: `projects/${P}/render_full/66666666-6666-4666-8666-666666666667.mp4`, auto_checks: [...RESULT.auto_checks, { key: "stills", ok: false, line: "Longer than 12 s: scene 3 (13.0 s)" }] });
    return renders().find((r) => r.kind === "full")!.id as string;
  }

  it("needs every manual tick and a reason from the owner for each red check, then ticks step 7", async () => {
    const id = await fullBuilt();
    role = "editor";
    expect((await actions.markQcDoneAction(P)).ok).toBe(false);
    for (const m of MANUAL_TICKS) expect((await actions.setTickAction(P, id, m.key, true)).ok).toBe(true);
    expect((await actions.overrideCheckAction(P, id, "stills", "Map scene is slow on purpose")).ok).toBe(false);
    const still = await actions.markQcDoneAction(P);
    expect(still.ok).toBe(false);
    role = "owner";
    expect((await actions.overrideCheckAction(P, id, "stills", "no")).ok).toBe(false);
    expect((await actions.overrideCheckAction(P, id, "spelling", "Nextle is a joke on screen")).ok).toBe(true);
    expect((await actions.overrideCheckAction(P, id, "stills", "Map scene is slow on purpose")).ok).toBe(true);
    expect((await actions.markQcDoneAction(P)).ok).toBe(true);
    expect(step(7).state).toBe("done");
    const view = await render.checkView(P);
    expect(view!.frames[0]!.words).toContain("Nextel");
    expect(view!.problems).toEqual([]);
  });
});

describe("background music", () => {
  it("an upload needs the rights tick and a credit; then the worker reads it", async () => {
    seed();
    const path = `projects/${P}/music_upload/12345678-1234-4123-8123-123456789012.mp3`;
    const meta = { title: "Calm", artist: "Me", licence: "CC BY 4.0", credit: "Calm by Me (CC BY 4.0)" };
    expect((await actions.addMusicUploadAction(P, { path, bytes: 1000, fileName: "calm.mp3", rights: false, meta })).ok).toBe(false);
    const r = await actions.addMusicUploadAction(P, { path, bytes: 1000, fileName: "calm.mp3", rights: true, meta });
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ type: "music.ingest", files: { track: path } });
    expect(db.rows("music_tracks")[0]).toMatchObject({ rights_confirmed_by: "m1", credit_line: "Calm by Me (CC BY 4.0)" });
    expect(db.rows("projects")[0]!.music_enabled).toBe(true);
    const job = db.rows("jobs")[0]!;
    await render.onMusicComplete(job as never, { duration_seconds: 42, lufs: -16 });
    expect(db.rows("music_tracks")[0]!.state).toBe("ready");
    expect(db.rows("projects")[0]!.uses_ai).toBeUndefined(); // an uploaded track is not AI music (Phase 11)
    // The credit joins the project credits.
    const { projectCredits } = await import("@/lib/assets");
    const credits = await projectCredits(P);
    expect(credits.some((c) => c.creditLine === "Calm by Me (CC BY 4.0)")).toBe(true);
  });

  it("making a track reserves its ₹ cost on the paid meter first, and needs the ElevenLabs key", async () => {
    seed();
    const r = await actions.makeMusicAction(P, "Calm lo-fi piano", 60);
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ type: "music.generate", keys: ["elevenlabs_api_key"], spend: { meter: "paid", provider: "elevenlabs", amountUsd: 0.5 } });
    expect((started[0]!.spend as { amountInr: number }).amountInr).toBeCloseTo(0.5 * DEFAULT_SETTINGS.usd_inr_rate, 2);
    // Phase 11: AI-made music marks the video as using AI (altered-content flag).
    const job = db.rows("jobs")[0]!;
    await render.onMusicComplete(job as never, { duration_seconds: 60, lufs: -16, path: `projects/${P}/music_track/12345678-1234-4123-8123-123456789012.mp3` });
    expect(db.rows("projects")[0]!.uses_ai).toBe(true);
    elevenSaved = false;
    expect(await actions.makeMusicAction(P, "Calm lo-fi piano", 60)).toEqual({ ok: false, error: "Not connected yet — add your key in Settings" });
  });

  it("the music prompt goes through the content check", async () => {
    seed();
    const r = await actions.makeMusicAction(P, "casino gambling night", 60);
    expect(r.ok).toBe(false);
    expect(started).toHaveLength(0);
  });
});

describe("Phase 9 fix: video links", () => {
  it("gives a playback link and a separate download link that saves the file under the video's name", async () => {
    seed();
    const r = await actions.buildSampleAction(P);
    await finish(jobOf(r), RESULT);
    db.rows("media_files").push({ id: "f9", path: RESULT.video_path, expires_at: later(), deleted_at: null });
    const id = renders()[0]!.id as string;
    const links = await actions.renderUrlAction(P, id);
    expect(links.ok).toBe(true);
    if (!links.ok || !links.data) return;
    expect(links.data.url).toBe(`https://signed/${RESULT.video_path}`);
    expect(links.data.downloadUrl).toBe(`https://signed/${RESULT.video_path}?download=dead-phones-sample.mp4`);
  });
});


// Phase 10 — the cards and maps looks build too: the sides and their recordings go to the worker, the full video needs
// every footage scene's recording and section, and "Preview this scene" draws three stills of the draft.
describe("cards and maps looks (Phase 10)", () => {
  const REC = "99999999-9999-4999-8999-999999999999";
  const REC_PATH = `projects/${P}/asset_original/${REC}.mp4`;

  function cards(withRecording: boolean) {
    seed();
    db.rows("scene_plans")[0]!.look = "cards";
    const sc = db.rows("scenes");
    Object.assign(sc[0]!, { kind: "title", spec: { big: "Round 1" } });
    Object.assign(sc[1]!, { kind: "clip", spec: { side: "A", section: "Step 1" } });
    Object.assign(sc[2]!, { kind: "hook", spec: { a: { side: "A", section: "Step 1" }, b: { side: "B", section: "Step 1" }, captions: [{ text: "The end", at: 0 }] } });
    db.rows("project_sides").push({ id: "s-a", project_id: P, slot: "A", name: "CLAUDE APP", colour: "blue", asset_id: withRecording ? REC : null, created_at: "", updated_at: "" });
    db.rows("project_sides").push({ id: "s-b", project_id: P, slot: "B", name: "CLAUDE CODE", colour: "orange", asset_id: withRecording ? REC : null, created_at: "", updated_at: "" });
    db.rows("recording_sections").push({ id: "q1", side_id: "s-a", name: "Step 1", t0: 0, t1: 4, sort: 0 });
    db.rows("recording_sections").push({ id: "q2", side_id: "s-b", name: "Step 1", t0: 1, t1: 5, sort: 0 });
    db.rows("assets").push({ id: REC, project_id: P, kind: "recording", path: REC_PATH, card_path: null, cutout_path: null, treatment: null, crop: null, gate: "pass", width: 1920, height: 1080, duration_seconds: 12, fetch_state: "ready" });
    db.rows("media_files").push({ id: "f9", path: REC_PATH, expires_at: later(), deleted_at: null });
  }

  it("sends the sides, their recordings and the hook's words to the worker", async () => {
    cards(true);
    const r = await actions.buildSampleAction(P);
    expect(r.ok).toBe(true);
    const job = started[0]!;
    expect(job.input.look).toBe("cards");
    const sides = job.input.sides as { slot: string; name: string; file?: string; sections: { name: string }[] }[];
    expect(sides.map((s) => [s.slot, s.name, s.file])).toEqual([
      ["A", "CLAUDE APP", "side_A"],
      ["B", "CLAUDE CODE", "side_B"],
    ]);
    expect(sides[0]!.sections).toEqual([{ name: "Step 1", t0: 0, t1: 4 }]);
    expect(job.files!.side_A).toBe(REC_PATH);
    expect(job.input.words).toEqual([
      ["The", 0, 0.3],
      ["Nextel", 0.3, 0.9],
    ]);
    // footage comes from the sides, not from scene slots
    expect((job.input.scenes as { slots?: unknown }[])[1]!.slots).toBeUndefined();
  });

  it("a cards sample may build without recordings; the full video names the scene and the side", async () => {
    cards(false);
    const s = await actions.buildSampleAction(P);
    expect(s.ok).toBe(true);
    await finish(jobOf(s), RESULT);
    await actions.approveSampleAction(P);
    const full = await actions.buildFullAction(P);
    expect(full).toEqual({ ok: false, error: expect.stringContaining("Scene 2 shows CLAUDE APP, which has no recording yet") });
    const view = await render.buildView(P);
    expect(view!.readiness.footage[0]).toContain("Scene 2");
    expect(view!.readiness.problem).toBeNull();
  });

  it("maps plans build; the painted look builds too (Phase 11)", async () => {
    seed();
    db.rows("scene_plans")[0]!.look = "maps";
    Object.assign(db.rows("scenes")[0]!, { kind: "map_region", spec: { regions: ["Italy"], label: "Rome", view_to: "fit" } });
    expect((await actions.buildSampleAction(P)).ok).toBe(true);
    expect(started[0]!.input.look).toBe("maps");
    db.rows("scene_plans")[0]!.look = "painted";
    db.rows("renders").length = 0;
    expect((await actions.buildSampleAction(P)).ok).toBe(true);
    expect(started[1]!.input.look).toBe("painted");
  });

  it("previews the draft of one scene as three stills, after checking it against the schema", async () => {
    seed();
    db.rows("scene_plans")[0]!.look = "maps";
    const scene = db.rows("scenes")[0]!.id as string;
    const bad = await render.startScenePreview(OWNER as never, P, scene, { kind: "quote_card", spec: { quote: "No source" } });
    expect(bad).toEqual({ ok: false, error: expect.stringContaining("missing source") });
    const ok = await render.startScenePreview(EDITOR as never, P, scene, { kind: "quote_card", spec: { quote: "I came", source: "Plutarch" } });
    expect(ok.ok).toBe(true);
    const job = started[0]!;
    expect(job.type).toBe("render.scene_stills");
    expect(job.input.scene).toMatchObject({ id: scene, kind: "quote_card", spec: { quote: "I came", source: "Plutarch" } });
    const jobId = (ok as { data: { jobId: string } }).data.jobId;
    expect(await render.scenePreviewStills(P, jobId)).toBeNull();
    const still = `projects/${P}/scene_still/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`;
    db.rows("media_files").push({ id: "f10", path: still, expires_at: later(), deleted_at: null });
    Object.assign(db.rows("jobs").find((j) => j.id === jobId)!, { status: "done", result: { stills: [{ at: "start", path: still }, { at: "middle", path: "https://evil.example/x.jpg" }] } });
    const urls = await render.scenePreviewStills(P, jobId);
    expect(urls).toHaveLength(1);
    expect(urls![0]!.at).toBe("start");
    expect(await render.scenePreviewStills("11111111-1111-4111-8111-000000000000", jobId)).toBeNull();
  });
});

describe("Phase 12 — what a build records for the editor", () => {
  it("stores each scene's hash and its small frame", async () => {
    seed();
    const id = jobOf(await actions.buildSampleAction(P));
    const S0 = "55555550-0000-4000-8000-000000000000";
    await finish(id, {
      ...RESULT,
      scene_hashes: { [S0]: "e0", "55555551-0000-4000-8000-000000000000": "e1" },
      thumbs: [
        { scene_id: S0, scene_idx: 1, path: `projects/${P}/scene_thumb/99999999-9999-4999-8999-999999999999.jpg` },
        { scene_id: S0, scene_idx: 1, path: `projects/other/scene_thumb/x.jpg` },
      ],
    });
    const r = renders()[0]!;
    expect(r.scene_hashes).toMatchObject({ [S0]: "e0", "55555551-0000-4000-8000-000000000000": "e1" });
    // The app's own picture and sound hashes are kept from the start (the worker's answer wins per scene).
    expect(typeof (r.scene_hashes as Record<string, string>)._sound).toBe("string");
    expect(typeof (r.scene_hashes as Record<string, string>)["55555552-0000-4000-8000-000000000000"]).toBe("string");
    expect(db.rows("scenes").find((s) => s.id === S0)!.thumb_path).toBe(`projects/${P}/scene_thumb/99999999-9999-4999-8999-999999999999.jpg`);
  });

  it("a sound-only rebuild keeps the earlier frames and hashes, carries the approval and deletes the earlier video", async () => {
    seed();
    const id = jobOf(await actions.buildSampleAction(P));
    await finish(id, { ...RESULT, scene_hashes: { a: "h" } });
    const first = renders()[0]!;
    db.rows("media_files").push({ id: "f9", path: RESULT.video_path, expires_at: later(), deleted_at: null });
    const second = { ...first, id: "99999999-0000-4000-8000-000000000001", status: "building", video_path: null, frames: [], scene_hashes: {}, sound: { replaces: first.id, carry_approval: { by: "m1", at: "2026-12-10T00:00:00Z" } } };
    renders().push(second);
    db.rows("jobs").push({ id: "j-remix", type: "render.remix", project_id: P, status: "done", input: { render_id: second.id, from_render_id: first.id, kind: "sample" }, result: null });
    const out = { ...RESULT, video_path: `projects/${P}/render_sample/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4`, remix: true, scenes_drawn: 0, frames: undefined, sheet_path: undefined };
    await render.onRenderComplete(db.rows("jobs").find((j) => j.id === "j-remix") as never, out);
    const r = renders().find((x) => x.id === second.id)!;
    expect(r.status).toBe("approved");
    expect(r.approved_by).toBe("m1");
    expect(r.frames).toEqual(first.frames);
    expect(r.sheet_path).toBe(RESULT.sheet_path);
    expect(r.scene_hashes).toEqual(first.scene_hashes);
    expect(r.scene_hashes).toMatchObject({ a: "h" });
    expect(r.video_path).toBe(out.video_path);
    expect(db.rows("media_files").find((f) => f.id === "f9")!.deleted_at).toBeTruthy();
    expect(renders().find((x) => x.id === first.id)!.video_path).toBeNull();
  });
});

describe("Phase 12 — Rebuild changes from the editor", () => {
  const VIDEO = RESULT.video_path;
  /** A finished sample whose hashes are the app's own (so nothing has changed yet) and whose video is still kept. */
  async function built(opts: { many?: boolean; approve?: boolean } = {}) {
    seed();
    if (opts.many) {
      // Twelve short doodle scenes, so one changed scene is under 1 in 10.
      const keep = db.rows("scenes").splice(0);
      for (let k = 0; k < 12; k++) {
        db.rows("scenes").push({ ...keep[0]!, id: `5555${String(k).padStart(4, "0")}-0000-4000-8000-000000000000`, idx: k + 1, kind: "doodle", spec: { layout: "single", items: [{ type: "text", text: `Part ${k}` }] }, t0: k, t1: k + 1 });
      }
    }
    const id = jobOf(await actions.buildSampleAction(P));
    await finish(id, { ...RESULT, t_end: 12, scene_hashes: {} });
    db.rows("media_files").push({ id: "fv", path: VIDEO, expires_at: later(), deleted_at: null });
    if (opts.approve) await actions.approveSampleAction(P);
    started.length = 0;
    return renders()[0]!;
  }
  const S = (k: number) => `5555${String(k).padStart(4, "0")}-0000-4000-8000-000000000000`;

  it("refuses when nothing changed, or while a build is running", async () => {
    await built();
    expect(await render.startEditorRebuild(OWNER as never, P)).toEqual({ ok: false, error: "Nothing changed since the last build." });
    renders().unshift({ ...renders()[0]!, id: "99999999-0000-4000-8000-00000000000b", status: "building", video_path: null, job_id: null });
    const r = await render.startEditorRebuild(OWNER as never, P);
    expect(r.ok).toBe(false);
    expect(started).toHaveLength(0);
  });

  it("only the sound changed: mixes again on the same picture (no drawing), keeping the approval", async () => {
    const base = await built({ approve: true });
    db.rows("projects")[0]!.sfx_enabled = false;
    const r = await render.startEditorRebuild(OWNER as never, P);
    expect(r).toMatchObject({ ok: true, data: { mode: "remix" } });
    expect(started[0]!.type).toBe("render.remix");
    expect(started[0]!.files?.video).toBe(VIDEO);
    expect(started[0]!.input.from_render_id).toBe(base.id);
    const row = renders().find((x) => x.status === "building")!;
    expect(row.sound).toMatchObject({ replaces: base.id, remix: true, carry_approval: { by: "m1" } });
    expect(renders().find((x) => x.id === base.id)!.status).toBe("superseded");
  });

  it("one scene of twelve changed on an approved sample: redraws it and carries the approval (no new STOP 2)", async () => {
    const base = await built({ many: true, approve: true });
    const sc = db.rows("scenes").find((s) => s.id === S(3))!;
    sc.spec = { layout: "single", items: [{ type: "text", text: "Changed" }] };
    const r = await render.startEditorRebuild(OWNER as never, P);
    expect(r).toMatchObject({ ok: true, data: { mode: "redraw" } });
    expect(started[0]!.type).toBe("render.sample");
    expect(started[0]!.stepNo ?? null).toBeNull();
    const row = renders().find((x) => x.status === "building")!;
    expect(row.sound).toMatchObject({ replaces: base.id, carry_approval: { by: "m1" } });
    expect(r.ok && r.message).toMatch(/1 changed scene drawn again/);
  });

  it("more than 1 in 10 scenes changed on an approved sample: a new sample the owner must approve again", async () => {
    await built({ many: true, approve: true });
    for (const k of [1, 2]) db.rows("scenes").find((s) => s.id === S(k))!.spec = { layout: "single", items: [{ type: "text", text: `New ${k}` }] };
    const r = await render.startEditorRebuild(OWNER as never, P);
    expect(r).toMatchObject({ ok: true, data: { mode: "redraw" } });
    expect(r.ok && r.message).toMatch(/more than 1 in 10/);
    const row = renders().find((x) => x.status === "building")!;
    expect((row.sound as Record<string, unknown>).carry_approval).toBeUndefined();
    expect(started[0]!.stepNo).not.toBeNull();
  });

  it("approving the sample keeps what the owner saw; a carried approval keeps it unchanged", async () => {
    const base = await built({ many: true, approve: true });
    const approved = renders().find((x) => x.id === base.id)!;
    expect((approved.sound as Record<string, unknown>).approved_hashes).toEqual(approved.scene_hashes);
  });

  it("many small rebuilds cannot add up to a big change: counted since the owner's approval", async () => {
    await built({ many: true, approve: true });
    const results: string[] = [];
    for (let round = 0; round < 5; round++) {
      db.rows("scenes").find((s) => s.id === S(round + 1))!.spec = { layout: "single", items: [{ type: "text", text: `Round ${round}` }] };
      started.length = 0;
      const r = await render.startEditorRebuild(OWNER as never, P);
      if (!r.ok) throw new Error(r.error);
      const row = renders().find((x) => x.status === "building")!;
      const carried = Boolean((row.sound as Record<string, unknown>).carry_approval);
      results.push(carried ? "small" : "new sample");
      // The worker finishes the build: the new build becomes the base for the next round.
      const job = db.rows("jobs").find((j) => j.id === r.data!.jobId)!;
      Object.assign(job, { status: "done" });
      await render.onRenderComplete(job as never, { ...RESULT, t_end: 12, scene_hashes: {}, video_path: `projects/${P}/render_sample/0000000${round}-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4` });
      db.rows("media_files").push({ id: `fr${round}`, path: `projects/${P}/render_sample/0000000${round}-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4`, expires_at: later(), deleted_at: null });
      if (!carried) break;
      // The carried approval still points at what the owner saw, not at this build.
      const now = renders().find((x) => x.id === row.id)!;
      expect(now.status).toBe("approved");
      expect((now.sound as Record<string, unknown>).approved_hashes).toEqual((renders().find((x) => x.id !== row.id && (x.sound as Record<string, unknown>)?.approved_hashes)!.sound as Record<string, unknown>).approved_hashes);
    }
    // One scene in twelve is fine; the second change since the approval (2 of 12) crosses 1 in 10.
    expect(results).toEqual(["small", "new sample"]);
    expect(started.some((j) => j.type === "render.sample" && j.stepNo !== null && j.stepNo !== undefined)).toBe(true);
  });

  it("Build full video refuses when more than 1 in 10 scenes changed since the approval (no Rebuild pressed)", async () => {
    await built({ many: true, approve: true });
    for (const k of [1, 2, 3, 4]) db.rows("scenes").find((s) => s.id === S(k))!.spec = { layout: "single", items: [{ type: "text", text: `Sneaky ${k}` }] };
    const r = await render.startFull(EDITOR as never, P);
    expect(r).toEqual({ ok: false, error: "More than 1 in 10 scenes changed — build a new 2-minute sample for the owner." });
    expect(started).toHaveLength(0);
    // One small change is still fine.
    for (const k of [2, 3, 4]) db.rows("scenes").find((s) => s.id === S(k))!.spec = { layout: "single", items: [{ type: "text", text: `Part ${k}` }] };
    const ok = await render.startFull(EDITOR as never, P);
    expect(ok.ok).toBe(true);
  });

  it("the editor knows which scenes changed since the build", async () => {
    await built({ many: true });
    db.rows("scenes").find((s) => s.id === S(5))!.spec = { layout: "single", items: [{ type: "text", text: "Other" }] };
    const info = await render.editorRenderInfo(P);
    expect(info?.changed).toEqual([S(5)]);
    expect(info?.soundChanged).toBe(false);
    expect(info?.base?.kind).toBe("sample");
  });
});
