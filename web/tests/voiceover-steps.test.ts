import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const startJob = vi.fn();
vi.mock("@/lib/jobs", () => ({ startJob: (...a: unknown[]) => startJob(...a), loadJob: async () => null }));
vi.mock("@/lib/channels", () => ({
  getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", language: "en-US", min_length_seconds: 480, brand_terms: [] }),
}));
vi.mock("@/lib/voices", () => ({ listPronunciations: async () => [] }));

const { acceptVoiceover, addVoiceover, alignPauses, onScriptChanged, startAlign } = await import("@/lib/voiceovers");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const me = { id: "m1", display_name: "Faizan", email: "f@example.com", role: "editor" } as never;
const step = (n: number) => db.rows("project_steps").find((s) => s.step_no === n)!;

beforeEach(() => {
  db = new FakeDb();
  startJob.mockReset();
  startJob.mockResolvedValue({ ok: true, jobId: "j1", sent: true });
  db.rows("projects").push({ id: P, channel_id: "c1", title: "T", script_text: "Hello there.", script_version: 1, archived_at: null, status: "draft", current_step: 1, planned_publish_at: null });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s });
  db.rows("media_files").push({ id: "f1", path: `projects/${P}/voiceover/a.mp3`, expires_at: new Date(Date.now() + 3600_000).toISOString(), deleted_at: null });
  db.rows("voiceovers").push({
    id: VO,
    project_id: P,
    source: "upload",
    name: "a.mp3",
    original_path: `projects/${P}/voiceover/a.mp3`,
    wav_path: null,
    duration_seconds: 561,
    lufs: -16.2,
    clip_points: [],
    long_silences: [],
    pauses: [],
    intake_status: "pass",
    intake_report: { minSeconds: 480, channelName: "Handset Graveyard", aligned: true, matchPercent: 95, heardPercent: 98, unmatchedRuns: [] },
    is_current: true,
    accepted_at: null,
    job_id: null,
    created_at: "2026-12-09T00:00:00Z",
  });
  db.rows("transcripts").push({ id: "t1", voiceover_id: VO, words: [{ w: "Hello", s: 0, e: 0.4 }], created_at: "1" });
});

describe("step wiring", () => {
  it("accepting the voiceover marks step 2 done with the summary", async () => {
    const r = await acceptVoiceover(me, VO, false);
    expect(r).toMatchObject({ ok: true, message: "Voiceover is 9:21, no problems." });
    expect(step(2)).toMatchObject({ state: "done", summary: "Voiceover is 9:21, no problems" });
  });

  it("an automatic video's pass is recorded as \"Passed the automatic check\" for the owner who started it (A2)", async () => {
    const owner = { id: "o1", display_name: "Sidfiy", email: "s@example.com", role: "owner" } as never;
    const r = await acceptVoiceover(owner, VO, true, false, { summary: "Voice is 9:21 (target 9:00), no long silences, no distortion" });
    expect(r).toMatchObject({ ok: true, message: "Voice is 9:21 (target 9:00), no long silences, no distortion. Passed the automatic check." });
    const vo = db.rows("voiceovers")[0]!;
    expect(vo.accepted_by).toBe("o1");
    expect(vo.intake_report).toMatchObject({ autoCheck: "Passed the automatic check", listened: true });
    expect(step(2)).toMatchObject({ state: "done", summary: "Voice is 9:21 (target 9:00), no long silences, no distortion. Passed the automatic check", updated_by: "o1" });
  });

  it("a too-short voiceover cannot be accepted", async () => {
    db.rows("voiceovers")[0]!.duration_seconds = 400;
    expect((await acceptVoiceover(me, VO, true)).ok).toBe(false);
    expect(step(2).state).not.toBe("done");
  });

  it("changing the script clears the acceptance, marks built items out of date and times the sentences again", async () => {
    await acceptVoiceover(me, VO, false);
    const r = await onScriptChanged(P, { id: "m1", name: "Faizan" });
    expect(r.aligning).toBe(true);
    const vo = db.rows("voiceovers")[0]!;
    expect(vo.accepted_at).toBeNull();
    expect((vo.intake_report as { aligned: boolean }).aligned).toBe(false);
    expect(db.rows("projects")[0]!.voiceover_changed_at).toBeTruthy();
    expect(startJob.mock.calls[0]![0]).toMatchObject({ type: "align.run", input: { voiceover_id: VO, script: "Hello there." } });
  });

  it("replacing the audio re-opens steps 2 and 3 and starts the check", async () => {
    await acceptVoiceover(me, VO, false);
    step(3).state = "done";
    const r = await addVoiceover({ id: "m1", name: "Faizan" }, P, { source: "upload", path: `projects/${P}/voiceover/b.mp3`, name: "b.mp3" });
    expect(r.ok).toBe(true);
    expect(step(2).state).toBe("todo");
    expect(step(3).state).toBe("todo");
    expect(db.rows("voiceovers").filter((v) => v.is_current)).toHaveLength(1);
    expect(db.rows("projects")[0]!.voiceover_changed_at).toBeTruthy();
    expect(startJob.mock.calls[0]![0]).toMatchObject({ type: "voice.intake", files: { audio: `projects/${P}/voiceover/b.mp3` } });
  });
});

describe("fix 22: pauses for the cut check", () => {
  it("sends the kept voice file so the worker can measure the short pauses again", async () => {
    db.rows("voiceovers")[0]!.wav_path = `projects/${P}/voiceover_wav/a.wav`;
    db.rows("media_files").push({ id: "f2", path: `projects/${P}/voiceover_wav/a.wav`, expires_at: new Date(Date.now() + 3600_000).toISOString(), deleted_at: null });
    expect((await startAlign(P, { id: "m1", name: "Faizan" })).ok).toBe(true);
    expect(startJob.mock.calls[0]![0]).toMatchObject({ type: "align.run", files: { audio: `projects/${P}/voiceover_wav/a.wav` } });
  });

  it("still times the sentences when the voice file is gone (saved pauses only)", async () => {
    expect((await startAlign(P, { id: "m1", name: "Faizan" })).ok).toBe(true);
    expect(startJob.mock.calls[0]![0].files).toEqual({});
  });

  it("keeps the worker's pause list, dropping anything malformed", () => {
    expect(alignPauses([[1.35, 1.86], [3.78, 3.9], ["x", 2], [5, 4], [1]])).toEqual([[1.35, 1.86], [3.78, 3.9]]);
    expect(alignPauses(undefined)).toBeNull();
    expect(alignPauses([])).toBeNull();
  });
});
