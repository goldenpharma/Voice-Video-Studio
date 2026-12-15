import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps, type StepState } from "@/lib/steps-core";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { MANUAL_TICKS } from "@/lib/render-core";
import type { StageContext } from "@/lib/auto/stages-core";

// Phase A5 — the app side of the automatic build checks: STOP 2 and step 7 passed "as the automatic check" through the
// same paths (owner only), what a sample records about its placeholders, and a lost worker callback caught up.

let db: FakeDb;
let role: "owner" | "editor" = "owner";
let jobSeq = 0;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/secrets", () => ({ secretStatus: async () => [] }));
vi.mock("@/lib/channels", () => ({
  getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", min_length_seconds: 10, brand_terms: ["iDEN"] }),
  listChannels: async () => [],
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; projectId: string; stepNo?: number | null }) => {
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", step_no: req.stepNo ?? null, input: { ...req.input, _files: req.files }, result: null, percent: 10, title: "t", created_at: "", attempt: 1 });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));
vi.mock("@/lib/auth", () => ({ requireMember: vi.fn(async () => (role === "owner" ? OWNER : EDITOR)) }));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy", created_at: "" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan", created_at: "" } as const;

const render = await import("@/lib/render");
const actions = await import("@/app/(app)/projects/[id]/build-actions");
const { buildDeps } = await import("@/lib/auto/stages/wiring");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const PLAN = "33333333-3333-4333-8333-333333333333";
const PHOTO = "44444444-4444-4444-8444-444444444444";
const VOICE_PATH = `projects/${P}/voiceover/${VO}.wav`;
const later = () => new Date(Date.now() + 20 * 3600_000).toISOString();

function seed(states: Partial<Record<number, StepState>> = { 1: "skipped", 2: "done", 3: "done", 4: "done" }, withPhoto = true) {
  db.rows("members").push({ ...OWNER }, { ...EDITOR });
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", script_text: "The Nextel phone used iDEN. It sold badly. The end came fast.", archived_at: null, is_test: false, status: "working", current_step: 5, planned_publish_at: null, music_enabled: false });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: states[s.step_no] ?? "todo" });
  db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: "2026-12-09T00:00:00Z", wav_path: VOICE_PATH, original_path: VOICE_PATH, created_at: "2026-12-09T00:00:00Z" });
  db.rows("media_files").push({ id: "f1", path: VOICE_PATH, expires_at: later(), deleted_at: null });
  db.rows("alignments").push({
    id: "a1",
    project_id: P,
    voiceover_id: VO,
    script_version: 1,
    sentences: [
      { i: 0, para: 0, chapter_no: null, text: "The Nextel phone used iDEN.", t0: 0, t1: 3.8, matched: true },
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
    { kind: "doodle", spec: { layout: "single", items: [{ type: "text", text: "iDEN Nextel" }] }, description: "Phone" },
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

const GREEN = [
  { key: "av_sync", ok: true, line: "0:12.00 vs 0:12.01 — OK, within 0.05 s" },
  { key: "loudness", ok: true, line: "−14.1 LUFS, peak −1.7 dB — OK" },
  { key: "stills", ok: true, line: "No still longer than 12 s — OK", scenes: [] },
  { key: "chapters", ok: true, line: "Chapter label matches the voice — OK" },
];

const SAMPLE_RESULT = {
  t_end: 12,
  video_path: `projects/${P}/render_sample/66666666-6666-4666-8666-666666666666.mp4`,
  duration_video: 12,
  duration_audio: 12.01,
  lufs: -14.1,
  true_peak_db: -1.7,
  auto_checks: GREEN,
  frames: [],
};
const FULL_RESULT = { ...SAMPLE_RESULT, video_path: `projects/${P}/render_full/66666666-6666-4666-8666-666666666667.mp4`, auto_checks: [...GREEN, { key: "length", ok: true, line: "Length 0:12 — OK", seconds: 12, minimum: 10 }] };

const step = (n: number) => db.rows("project_steps").find((s) => s.step_no === n)!;
const renders = () => db.rows("renders");

/** The worker finished a job: the callback sets the step as the job type says, then stores the render. */
async function finish(jobId: string, result: Record<string, unknown>, opts: { lostCallback?: boolean } = {}) {
  const job = db.rows("jobs").find((j) => j.id === jobId)!;
  Object.assign(job, { status: "done", result, finished_at: new Date().toISOString() });
  if (opts.lostCallback) return;
  const s = step(Number(job.step_no));
  if (s) s.state = job.type === "render.sample" ? "needs_owner" : "done";
  await render.onRenderComplete(job as never, result);
}

function ctx(over: Partial<StageContext> = {}): StageContext {
  return {
    runId: "run-1",
    projectId: P,
    prompt: "x",
    options: { channel_id: "c1", target_minutes: 1, voice_id: null, look: "doodle", music_on: false },
    attempt: 1,
    jobId: null,
    detail: {},
    lastFailure: null,
    actor: { id: OWNER.id, name: "Sidfiy" },
    ...over,
  };
}

beforeEach(() => {
  db = new FakeDb();
  role = "owner";
  jobSeq = 0;
});

describe("the sample records its placeholders", () => {
  it("a sample built with a photo missing notes that scene and its start time; a full sample notes none", async () => {
    seed(undefined, false);
    const s = await render.startSample(OWNER as never, P);
    expect(s.ok).toBe(true);
    expect((renders()[0]!.sound as Record<string, unknown>).missing_media).toEqual([{ idx: 2, t0: 4, need: "photo" }]);
    db = new FakeDb();
    seed();
    await render.startSample(OWNER as never, P);
    expect((renders()[0]!.sound as Record<string, unknown>).missing_media).toEqual([]);
  });
});

describe("STOP 2 passed by the automatic check", () => {
  it("writes the approval row for the owner who started the run, marked as the automatic check; step 5 done", async () => {
    seed();
    const s = await render.startSample(OWNER as never, P);
    await finish(s.ok ? s.data.jobId : "", SAMPLE_RESULT);
    const id = renders()[0]!.id as string;
    const r = await render.approveSample(OWNER as never, P, { summary: "Loudness −14.1 LUFS, peak −1.7 dB, every automatic check green", renderId: id });
    expect(r).toEqual({ ok: true, data: undefined, message: "Sample approved. Passed the automatic check." });
    expect(db.rows("approvals")).toEqual([
      expect.objectContaining({ stop_no: 2, decision: "approved", decided_by: OWNER.id, comment: "Loudness −14.1 LUFS, peak −1.7 dB, every automatic check green. Passed the automatic check" }),
    ]);
    expect(step(5).state).toBe("done");
    expect(String(step(5).summary)).toMatch(/^Passed the automatic check \(automatic video started by Sidfiy\)\.\n2-minute sample: 0:12\./);
    expect(renders()[0]).toMatchObject({ status: "approved", approved_by: OWNER.id });
    // The full video unlocks exactly as after a person's approval.
    expect((await render.startFull(OWNER as never, P)).ok).toBe(true);
  });

  it("still owner only, and only for the sample that was checked", async () => {
    seed();
    const s = await render.startSample(OWNER as never, P);
    await finish(s.ok ? s.data.jobId : "", SAMPLE_RESULT);
    expect(await render.approveSample(EDITOR as never, P, { summary: "x" })).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    expect(await render.approveSample(OWNER as never, P, { summary: "x", renderId: "99999999-9999-4999-8999-999999999999" })).toEqual({
      ok: false,
      error: "A newer sample was built after this one was checked. Check it again.",
    });
    expect(db.rows("approvals")).toEqual([]);
    expect(step(5).state).toBe("needs_owner");
  });

  it("manual videos are unchanged: the owner's own approval has no automatic note; an editor is refused", async () => {
    seed();
    role = "editor";
    const s = await actions.buildSampleAction(P);
    await finish(s.ok && s.data ? s.data.jobId : "", SAMPLE_RESULT);
    expect(await actions.approveSampleAction(P)).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    role = "owner";
    expect((await actions.approveSampleAction(P)).ok).toBe(true);
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 2, decision: "approved", comment: null, decided_by: OWNER.id });
    expect(String(step(5).summary)).toMatch(/^Approved by Sidfiy\./);
  });
});

describe("step 7 passed by the automatic check", () => {
  async function fullBuilt(result: Record<string, unknown> = FULL_RESULT) {
    seed({ 1: "skipped", 2: "done", 3: "done", 4: "done", 5: "done" });
    db.rows("renders").push({ id: "99999999-0000-4000-8000-000000000001", project_id: P, kind: "sample", status: "approved", plan_id: PLAN, auto_checks: [], frames: [], more_frames: [], parts: [], sound: {}, created_at: "2026-12-09T00:00:00Z" });
    const f = await render.startFull(OWNER as never, P);
    await finish(f.ok ? f.data.jobId : "", result);
    return renders().find((r) => r.kind === "full")!.id as string;
  }

  it("records the person's ticks as the automatic check (never an override) and marks step 7 done", async () => {
    const id = await fullBuilt();
    expect(step(6).state).toBe("done");
    const r = await render.markQcDone(OWNER as never, P, { summary: "length 0:12, chapter headings on time", renderId: id });
    expect(r).toEqual({ ok: true, data: undefined, message: "Quality check done. Passed the automatic check." });
    const ticks = db.rows("qc_ticks");
    expect(ticks.map((t) => t.key).sort()).toEqual(MANUAL_TICKS.map((m) => m.key).sort());
    expect(ticks.every((t) => t.ticked_by === OWNER.id && t.override_reason === "Passed the automatic check" && t.render_id === id)).toBe(true);
    expect(ticks.some((t) => String(t.key).startsWith("override_"))).toBe(false);
    expect(step(7).state).toBe("done");
    expect(String(step(7).summary)).toMatch(/^Passed the automatic check \(automatic video started by Sidfiy\)\.\nOK — /);
    const view = await render.checkView(P);
    expect(view!.problems).toEqual([]);
  });

  it("a red automatic check blocks it, and nothing is ticked", async () => {
    await fullBuilt({ ...FULL_RESULT, auto_checks: [...FULL_RESULT.auto_checks, { key: "blank", ok: false, line: "Blank or single-colour: scene 2" }] });
    const r = await render.markQcDone(OWNER as never, P, { summary: "x" });
    expect(r.ok).toBe(false);
    expect(db.rows("qc_ticks")).toEqual([]);
    expect(step(7).state).not.toBe("done");
  });

  it("only the owner's run can pass it by itself; the manual Mark done path is unchanged", async () => {
    await fullBuilt();
    expect((await render.markQcDone(EDITOR as never, P, { summary: "x" })).ok).toBe(false);
    role = "editor";
    expect((await actions.markQcDoneAction(P)).ok).toBe(false); // the ticks are still the person's to make
    expect(db.rows("qc_ticks")).toEqual([]);
  });
});

describe("the run's wiring", () => {
  it("builds the sample for the owner, catches up a lost callback, checks it and approves STOP 2", async () => {
    seed();
    const started = await buildDeps.startBuild(ctx(), "sample");
    expect(started.ok).toBe(true);
    const renderId = started.ok ? started.renderId : "";
    step(5).state = "running"; // as the real job start does
    // A second start while it builds reuses the same build.
    expect(await buildDeps.startBuild(ctx(), "sample")).toEqual(started);
    expect(await buildDeps.buildState(ctx(), "sample", renderId)).toEqual({ state: "building" });
    // The worker finished, but its callback never arrived: the stage stores the render and moves step 5 on itself.
    await finish(started.ok ? (started.jobId ?? "") : "", SAMPLE_RESULT, { lostCallback: true });
    expect(step(5).state).toBe("running");
    const b = await buildDeps.buildState(ctx(), "sample", renderId);
    expect(b).toMatchObject({ state: "ready", renderId, facts: { kind: "sample", status: "ready", hasFile: true, lufs: -14.1, truePeakDb: -1.7, missingMedia: [], minSeconds: 0 } });
    expect(step(5).state).toBe("needs_owner");
    expect(await buildDeps.approveSample(ctx(), renderId, "Loudness −14.1 LUFS")).toEqual({ ok: true });
    expect(step(5).state).toBe("done");
    expect(db.rows("approvals")[0]).toMatchObject({ comment: "Loudness −14.1 LUFS. Passed the automatic check" });
    // Asked again (a try that stopped right after approving): already done, no second row.
    expect(await buildDeps.approveSample(ctx(), renderId, "Loudness −14.1 LUFS")).toEqual({ ok: true });
    expect(db.rows("approvals")).toHaveLength(1);
  });

  it("the full video's facts carry the channel minimum; a build that failed is a plain reason", async () => {
    seed({ 1: "skipped", 2: "done", 3: "done", 4: "done", 5: "done" });
    db.rows("renders").push({ id: "99999999-0000-4000-8000-000000000001", project_id: P, kind: "sample", status: "approved", plan_id: PLAN, auto_checks: [], frames: [], more_frames: [], parts: [], sound: {}, created_at: "2026-12-09T00:00:00Z" });
    const f = await buildDeps.startBuild(ctx(), "full");
    if (!f.ok) throw new Error(f.error);
    await finish(f.jobId!, FULL_RESULT);
    expect(await buildDeps.buildState(ctx(), "full", null)).toMatchObject({ state: "ready", facts: { kind: "full", minSeconds: 10 } });
    expect(await buildDeps.passQualityCheck(ctx(), f.renderId, "ok")).toEqual({ ok: true });
    expect(step(7).state).toBe("done");
    const again = await buildDeps.startBuild(ctx(), "full");
    if (!again.ok) throw new Error(again.error);
    const job = db.rows("jobs").find((j) => j.id === again.jobId)!;
    Object.assign(job, { status: "failed", error_what: "The worker stopped." });
    expect(await buildDeps.buildState(ctx(), "full", again.renderId)).toEqual({ state: "failed", message: "The worker stopped" });
  });
});

describe("before the sample: photo-less scenes", () => {
  it("nothing to switch when every photo slot has a photo", async () => {
    seed();
    expect(await buildDeps.fillMissingPhotos(ctx())).toEqual({ ok: true });
    expect(db.rows("auto_run_events")).toEqual([]);
  });

  it("a scene still without a photo becomes a drawn scene, noted on the run, so no “Photo missing” card is built", async () => {
    seed(undefined, false);
    expect(await buildDeps.fillMissingPhotos(ctx())).toEqual({ ok: true });
    const scene2 = db.rows("scenes").find((s) => s.idx === 2)!;
    expect(scene2.kind).not.toBe("photo_full");
    expect(db.rows("auto_run_events")).toEqual([expect.objectContaining({ run_id: "run-1", stage: "sample", kind: "note", message: expect.stringContaining("Scene 2 (0:04) still had no photo, so it is now a drawn scene") })]);
    const s = await render.startSample(OWNER as never, P);
    expect(s.ok).toBe(true);
    expect((renders().at(-1)!.sound as Record<string, unknown>).missing_media).toEqual([]);
  });
});
