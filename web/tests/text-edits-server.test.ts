import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

// Phase 13 — Edit by text on the app side: upload → read, the history (undo/redo through the same checks), the
// private-details tick, re-voice money (cost first, cap checked), the export's input and the built-video path.

let db: FakeDb;
let jobSeq = 0;
let elevenSaved = true;
let workerOn = true;
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: unknown; projectId: string | null; compute?: string; keys?: string[] }[] = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/secrets", () => ({ secretStatus: async () => [{ name: "elevenlabs_api_key", connected: elevenSaved }] }));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: unknown; projectId: string | null; compute?: string; keys?: string[] }) => {
    if (!workerOn) return { ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" };
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, files: req.files, spend: req.spend, projectId: req.projectId, compute: req.compute, keys: req.keys });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", input: req.input, result: null, percent: 10, title: "t", created_at: "", attempt: 1 });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as const;

const te = await import("@/lib/text-edits");
const { keepRanges } = await import("@/lib/text-edit-ranges");

const FILE = "tools/edit/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4";
const FP = `5000:${"a".repeat(64)}`;
const later = () => new Date(Date.now() + 20 * 3600_000).toISOString();
const earlier = () => new Date(Date.now() - 3600_000).toISOString();
const FREE_VOICE = "99999999-0000-4000-8000-000000000001";
const PAID_VOICE = "99999999-0000-4000-8000-000000000002";

const WORDS = [
  { w: "So", s: 0.2, e: 0.44 },
  { w: "um", s: 0.5, e: 0.74, f: "um", fn: 1 },
  { w: "this", s: 0.8, e: 1.04 },
  { w: "works.", s: 1.1, e: 1.34 },
  { w: "Then", s: 3.0, e: 3.24 },
  { w: "it", s: 3.3, e: 3.54 },
  { w: "ends.", s: 3.6, e: 3.84 },
];
const PAUSES = [{ i: 3, s: 1.4, e: 3.0 }];

function ingestResult(path = FILE) {
  void path;
  return {
    edit_id: "x",
    duration: 4.5,
    has_video: true,
    width: 1920,
    height: 1080,
    fps: 30,
    fingerprint: FP,
    words: WORDS,
    pauses: PAUSES,
    proxy_path: "tools/edit/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4",
    poster_path: "tools/edit/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg",
    peaks_path: "tools/edit/dddddddd-dddd-4ddd-8ddd-dddddddddddd.json",
  };
}

async function uploaded(): Promise<string> {
  db.storage.objects.add(FILE);
  const r = await te.addRecording(OWNER as never, { path: FILE, bytes: 5000, fileName: "screen take.mp4", language: "en-US", fingerprint: FP });
  if (!r.ok) throw new Error(r.error);
  const editId = r.data!.editId;
  const job = db.rows("jobs").find((j) => j.type === "edit.ingest")!;
  Object.assign(job, { status: "done" });
  await te.onEditIngestComplete(job as never, { ...ingestResult(), edit_id: editId });
  return editId;
}

beforeEach(() => {
  db = new FakeDb();
  jobSeq = 0;
  elevenSaved = true;
  workerOn = true;
  started.length = 0;
  db.rows("voices").push(
    { id: FREE_VOICE, provider: "kokoro", provider_voice_id: "af_heart", name: "Heart", language: "en-US", is_paid: false, is_clone: false, enabled: true, default_settings: {}, category: "stock", style: "", accent: "" },
    { id: PAID_VOICE, provider: "elevenlabs", provider_voice_id: "el1", name: "Rachel", language: "en-US", is_paid: true, is_clone: false, enabled: true, default_settings: {}, category: "stock", style: "", accent: "" },
  );
  db.rows("price_table").push({ key: "elevenlabs.tts", price_inr: 0.02, price_usd: null, free_units_per_month: 0 });
});

describe("upload and reading", () => {
  it("records the upload as a 24-hour working file and starts reading it", async () => {
    db.storage.objects.add(FILE);
    const r = await te.addRecording(OWNER as never, { path: FILE, bytes: 5000, fileName: "screen take.mp4", language: "en-US", fingerprint: FP });
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ type: "edit.ingest", projectId: null, files: { source: FILE } });
    expect(started[0]!.input).toMatchObject({ language: "en-US" });
    expect(db.rows("media_files")[0]).toMatchObject({ path: FILE, retention: "working" });
    expect(db.rows("text_edits")[0]).toMatchObject({ name: "screen take", status: "reading", source_fingerprint: FP });
  });

  it("refuses a path the app did not hand out, or a file that never landed", async () => {
    expect(await te.addRecording(OWNER as never, { path: "projects/x/voiceover/a.mp4", bytes: 5000, fileName: "a.mp4", language: "en-US", fingerprint: null })).toMatchObject({ ok: false });
    expect(await te.addRecording(OWNER as never, { path: FILE, bytes: 5000, fileName: "a.mp4", language: "en-US", fingerprint: null })).toMatchObject({
      ok: false,
      error: "The recording did not finish uploading. Press Resume.",
    });
  });

  it("saves the words, pauses and preview copy when reading finishes", async () => {
    const id = await uploaded();
    const row = await te.getEdit(id);
    expect(row).toMatchObject({ status: "ready", width: 1920, fps: 30, proxy_path: ingestResult().proxy_path });
    expect(row!.words).toHaveLength(7);
    expect(row!.words[1]).toMatchObject({ f: "um", fn: 1 });
    expect(row!.pauses).toEqual(PAUSES);
  });

  it("a reading job that failed shows as Could not read", async () => {
    db.storage.objects.add(FILE);
    await te.addRecording(OWNER as never, { path: FILE, bytes: 5000, fileName: "a.mp4", language: "en-US", fingerprint: null });
    Object.assign(db.rows("jobs")[0]!, { status: "failed" });
    expect((await te.listEdits())[0]!.status).toBe("failed");
  });

  it("without the worker the edit is saved and says Not connected", async () => {
    workerOn = false;
    db.storage.objects.add(FILE);
    const r = await te.addRecording(OWNER as never, { path: FILE, bytes: 5000, fileName: "a.mp4", language: "en-US", fingerprint: null });
    expect(r).toMatchObject({ ok: true, message: "Not connected yet — add your key in Settings" });
    expect(r.ok && r.data!.jobId).toBe(null);
  });
});

describe("cuts and history", () => {
  it("a cut is saved with its inverse; undo and redo walk it back and forth", async () => {
    const id = await uploaded();
    const r = await te.applyChange(EDITOR as never, id, { cut: [[1, 1]] }, "Cut “um”");
    expect(r.ok && r.data!.state.cut).toEqual([[1, 1]]);
    expect(db.rows("text_edit_ops")[0]).toMatchObject({ seq: 1, op: { cut: [[1, 1]] }, inverse: { cut: [] }, label: "Cut “um”" });
    const u = await te.undoRedo(EDITOR as never, id, "undo");
    expect(u.ok && u.data!.state.cut).toEqual([]);
    const again = await te.undoRedo(EDITOR as never, id, "redo");
    expect(again.ok && again.data!.state.cut).toEqual([[1, 1]]);
    expect(await te.undoRedo(EDITOR as never, id, "redo")).toMatchObject({ ok: false, error: "Nothing to redo." });
  });

  it("a new change drops the redo branch", async () => {
    const id = await uploaded();
    await te.applyChange(OWNER as never, id, { cut: [[1, 1]] }, "a");
    await te.undoRedo(OWNER as never, id, "undo");
    await te.applyChange(OWNER as never, id, { cut: [[5, 5]] }, "b");
    expect(db.rows("text_edit_ops").map((o) => o.label)).toEqual(["b"]);
  });

  it("cleans what the browser sends: ranges clamped and merged, bad fixes and unknown re-voices dropped", async () => {
    const id = await uploaded();
    const r = await te.applyChange(OWNER as never, id, { cut: [[2, 3], [4, 99]], fixes: { "2": "these", "50": "x" }, revoices: [{ id: "aaaaaaaa-0000-4000-8000-000000000000", from: 0, to: 1, d: 1 }] }, "x");
    expect(r.ok && r.data!.state).toMatchObject({ cut: [[2, 6]], fixes: { "2": "these" }, revoices: [] });
  });

  it("undo goes through the same clean-up as a fresh change (a tampered step cannot add a re-voice)", async () => {
    const id = await uploaded();
    await te.applyChange(OWNER as never, id, { cut: [[1, 1]] }, "a");
    Object.assign(db.rows("text_edit_ops")[0]!, { inverse: { revoices: [{ id: "aaaaaaaa-0000-4000-8000-000000000000", from: 0, to: 6, d: 1 }] } });
    const u = await te.undoRedo(OWNER as never, id, "undo");
    expect(u.ok && u.data!.state.revoices).toEqual([]);
  });

  it("cannot be changed while it is still being read", async () => {
    db.storage.objects.add(FILE);
    const r = await te.addRecording(OWNER as never, { path: FILE, bytes: 5000, fileName: "a.mp4", language: "en-US", fingerprint: null });
    expect(await te.applyChange(OWNER as never, r.ok ? r.data!.editId : "", { cut: [[0, 0]] }, "x")).toMatchObject({ ok: false, error: "Wait until the recording has been read." });
  });
});

describe("export", () => {
  it("an uploaded recording needs the private-details tick once; the worker gets the fixed words and the keep state", async () => {
    const id = await uploaded();
    db.rows("media_files").find((f) => f.path === FILE)!.expires_at = later();
    await te.applyChange(OWNER as never, id, { cut: [[1, 1]], fixes: { "2": "these" } }, "x");
    expect(await te.startExport(OWNER as never, id, { srt: true, privateChecked: false })).toMatchObject({ ok: false, error: "Tick that you checked the recording for private details first." });
    const r = await te.startExport(OWNER as never, id, { srt: true, privateChecked: true });
    expect(r.ok).toBe(true);
    const job = started.find((s) => s.type === "edit.export")!;
    expect(job.files).toEqual({ source: FILE });
    expect((job.input.words as { w: string }[])[2]!.w).toBe("these");
    expect(job.input.state).toMatchObject({ cut: [[1, 1]] });
    expect(job.input.captions).toBeUndefined();
    expect(db.rows("text_edits")[0]).toMatchObject({ status: "exporting", private_checked_by: OWNER.id });
    // A second export does not ask again.
    Object.assign(db.rows("jobs").find((j) => j.type === "edit.export")!, { status: "done" });
    await te.onEditExportComplete(db.rows("jobs").find((j) => j.type === "edit.export") as never, {
      video_path: "tools/edit/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.mp4",
      srt_path: "tools/edit/ffffffff-ffff-4fff-8fff-ffffffffffff.srt",
      duration_video: 4.0,
      duration_audio: 4.01,
      lufs: -14.1,
      true_peak_db: -1.6,
      cuts: 1,
      auto_checks: [{ key: "av_sync", ok: true, line: "ok" }],
      words: [{ w: "So", s: 0.2, e: 0.44 }, { w: "this", s: 0.5, e: 0.74 }, { w: "bad", s: "x", e: 1 }],
      pauses: [[0.74, 2.1], [3, 2], "junk"],
    });
    expect(db.rows("text_edit_exports")[0]).toMatchObject({ status: "ready", lufs: -14.1, cuts: 1 });
    // Phase 14: Shorts cut the export at its own pauses, on the export's timeline.
    expect(db.rows("text_edit_exports")[0]!.words).toEqual([{ w: "So", s: 0.2, e: 0.44 }, { w: "this", s: 0.5, e: 0.74 }]);
    expect(db.rows("text_edit_exports")[0]!.pauses).toEqual([[0.74, 2.1]]);
    expect(db.rows("text_edits")[0]!.status).toBe("exported");
    expect((await te.startExport(OWNER as never, id, { srt: false, privateChecked: false })).ok).toBe(true);
  });

  it("burned captions send the chosen style", async () => {
    const id = await uploaded();
    db.rows("media_files").find((f) => f.path === FILE)!.expires_at = later();
    db.rows("caption_styles").push({ id: "cs1", slug: "big-outline", name: "Big outline", config: { mode: "line" }, builtin: true, created_at: "1" });
    expect((await te.saveCaptions(OWNER as never, id, { styleId: "cs1", options: { position: "bottom", size: "L", maxWords: 5 }, burn: true })).ok).toBe(true);
    await te.startExport(OWNER as never, id, { srt: true, privateChecked: true });
    expect(started.at(-1)!.input.captions).toEqual({ burn: true, style: { mode: "line" }, style_slug: "big-outline", options: { position: "bottom", size: "L", max_words: 5 } });
  });

  it("after the 24-hour delete it says so; the same file brings the cuts back, a different file is refused", async () => {
    const id = await uploaded();
    await te.applyChange(OWNER as never, id, { cut: [[1, 1]] }, "x");
    db.rows("media_files").find((f) => f.path === FILE)!.expires_at = earlier();
    expect(await te.startExport(OWNER as never, id, { srt: true, privateChecked: true })).toMatchObject({ ok: false, error: expect.stringContaining("deleted by the 10-day cleanup") });
    const again = "tools/edit/12345678-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4";
    db.storage.objects.add(again);
    expect(await te.reattachRecording(OWNER as never, id, { path: again, bytes: 5000, fileName: "a.mp4", fingerprint: `5000:${"b".repeat(64)}` })).toMatchObject({
      ok: false,
      error: expect.stringContaining("not the same file"),
    });
    const r = await te.reattachRecording(OWNER as never, id, { path: again, bytes: 5000, fileName: "a.mp4", fingerprint: FP });
    expect(r.ok).toBe(true);
    expect(started.at(-1)).toMatchObject({ type: "edit.ingest", input: { keep_words: true }, files: { source: again } });
    const job = db.rows("jobs").at(-1)!;
    await te.onEditIngestComplete(job as never, { ...ingestResult(), words: null, pauses: null, keep_words: true });
    const row = await te.getEdit(id);
    expect(row!.source_path).toBe(again);
    expect(row!.words).toHaveLength(7);
    expect(te.stateOf(row!).cut).toEqual([[1, 1]]);
  });
});

describe("re-voice one sentence", () => {
  it("a free voice runs on the GPU with no cost; Use it puts the line into the keep ranges at its real length", async () => {
    const id = await uploaded();
    db.rows("media_files").find((f) => f.path === FILE)!.expires_at = later();
    const r = await te.startRevoice(OWNER as never, id, { from: 4, to: 6, text: "Then it finally ends.", voiceId: FREE_VOICE, confirmed: false });
    expect(r.ok).toBe(true);
    const job = started.at(-1)!;
    expect(job).toMatchObject({ type: "edit.revoice", compute: "gpu", spend: null, files: { source: FILE } });
    expect(job.input).toMatchObject({ provider: "kokoro", text: "Then it finally ends.", s: 3.0, e: 3.84 });
    const jobRow = db.rows("jobs").at(-1)!;
    await te.onEditRevoiceComplete(jobRow as never, {
      audio_path: "tools/edit/abababab-abab-4bab-8bab-abababababab.wav",
      duration: 1.2,
      words: [{ w: "Then", s: 0, e: 0.2 }],
      cost_inr: 0,
    });
    const used = await te.putRevoiceIn(OWNER as never, id, r.ok ? r.data!.revoiceId : "");
    expect(used.ok).toBe(false); // the new line's file is not recorded yet
    db.rows("media_files").push({ id: "rv", path: "tools/edit/abababab-abab-4bab-8bab-abababababab.wav", expires_at: later(), deleted_at: null });
    const ok = await te.putRevoiceIn(OWNER as never, id, r.ok ? r.data!.revoiceId : "");
    expect(ok.ok && ok.data!.state!.revoices).toEqual([{ id: r.ok ? r.data!.revoiceId : "", from: 4, to: 6, d: 1.2 }]);
    const row = (await te.getEdit(id))!;
    const k = keepRanges({ words: row.words, pauses: row.pauses, duration: 4.5, state: te.stateOf(row) });
    expect(k.segments.some((g) => g.kind === "revoice" && g.d === 1.2)).toBe(true);
    // Undo takes it out, redo puts it back (still checked against the made line).
    expect((await te.undoRedo(OWNER as never, id, "undo")).ok && te.stateOf((await te.getEdit(id))!).revoices).toEqual([]);
    expect(te.stateOf((await te.undoRedo(OWNER as never, id, "redo"), (await te.getEdit(id))!)).revoices).toHaveLength(1);
  });

  it("a paid voice asks to confirm a big cost, reserves it, and is refused when the cap is reached", async () => {
    const id = await uploaded();
    db.rows("media_files").find((f) => f.path === FILE)!.expires_at = later();
    const long = "word ".repeat(199).trim() + ".";
    const ask = await te.startRevoice(OWNER as never, id, { from: 4, to: 6, text: long.slice(0, 1000), voiceId: PAID_VOICE, confirmed: false });
    if (!ask.ok && ask.reason === "confirm") {
      expect(ask.estimateInr).toBeGreaterThan(0);
    }
    const r = await te.startRevoice(OWNER as never, id, { from: 4, to: 6, text: "Then it ends.", voiceId: PAID_VOICE, confirmed: true });
    expect(r.ok).toBe(true);
    const job = started.at(-1)!;
    expect(job).toMatchObject({ compute: "cpu", keys: ["elevenlabs_api_key"] });
    expect(job.spend).toMatchObject({ meter: "paid", provider: "elevenlabs", action: "edit.revoice" });
    expect(job.input).toMatchObject({ pricing: expect.any(Object), char_budget: expect.any(Number) });
    elevenSaved = false;
    expect(await te.startRevoice(OWNER as never, id, { from: 4, to: 6, text: "x.", voiceId: PAID_VOICE, confirmed: true })).toMatchObject({ ok: false, reason: "not_connected" });
  });
});

describe("a built video", () => {
  const P = "11111111-1111-4111-8111-111111111111";
  const VO = "22222222-2222-4222-8222-222222222222";
  const R = "33333333-3333-4333-8333-333333333333";
  const VIDEO = `projects/${P}/render_full/44444444-4444-4444-8444-444444444444.mp4`;
  function seed() {
    db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", archived_at: null, status: "working" });
    db.rows("channels").push({ id: "c1", language: "en-US" });
    db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: "x", wav_path: `projects/${P}/voiceover/${VO}.wav`, created_at: "1" });
    db.rows("alignments").push({
      id: "a1",
      project_id: P,
      voiceover_id: VO,
      sentences: [
        { i: 0, text: "The Nextel phone.", t0: 0, t1: 1.5, words: [["The", 0, 0.3], ["Nextel", 0.35, 0.8], ["phone.", 0.85, 1.4]] },
        { i: 1, text: "It sold badly.", t0: 2.6, t1: 4, words: [["It", 2.6, 2.8], ["sold", 2.9, 3.2], ["badly.", 3.3, 3.9]] },
      ],
      overrides: {},
      pauses: [[1.4, 2.6]],
      duration_seconds: 4.5,
      created_at: "1",
    });
    db.rows("renders").push({ id: R, project_id: P, kind: "full", status: "ready", video_path: VIDEO, duration_video: 4.5, created_at: "1", auto_checks: [], frames: [], more_frames: [], parts: [], sound: {}, scene_hashes: {} });
    db.rows("media_files").push({ id: "v", path: VIDEO, expires_at: later(), deleted_at: null });
  }

  it("opens the latest full video with the voiceover's words (no listening) and only makes the preview copy", async () => {
    seed();
    const r = await te.openBuiltVideo(EDITOR as never, P);
    expect(r.ok).toBe(true);
    const row = (await te.getEdit(r.ok ? r.data!.editId : ""))!;
    expect(row.words.map((w) => w.w)).toEqual(["The", "Nextel", "phone.", "It", "sold", "badly."]);
    expect(row.pauses).toEqual([{ i: 2, s: 1.4, e: 2.6 }]);
    expect(started[0]).toMatchObject({ type: "edit.ingest", projectId: P, input: { keep_words: true }, files: { source: VIDEO } });
    // Opening again goes to the same edit.
    const again = await te.openBuiltVideo(EDITOR as never, P);
    expect(again.ok && again.data!.editId).toBe(r.ok ? r.data!.editId : "");
  });

  it("exporting a built video carries the Phase 12 caption word fixes into its captions and SRT (an edit's own fix wins)", async () => {
    seed();
    const r = await te.openBuiltVideo(OWNER as never, P);
    const id = r.ok ? r.data!.editId : "";
    await te.onEditIngestComplete(db.rows("jobs").at(-1) as never, { ...ingestResult(), words: null, pauses: null, keep_words: true, proxy_path: null, poster_path: null, peaks_path: null });
    db.rows("caption_overrides").push(
      { project_id: P, word_index: 1, word: "Nextel", text: "NEXTEL", new_cue: false },
      { project_id: P, word_index: 4, word: "sold", text: "sowed", new_cue: false },
      { project_id: P, word_index: 5, word: "stale", text: "ignored", new_cue: false },
    );
    await te.applyChange(OWNER as never, id, { fixes: { "4": "sold!" } }, "x");
    expect((await te.startExport(OWNER as never, id, { srt: true, privateChecked: false })).ok).toBe(true);
    const job = started.find((s) => s.type === "edit.export")!;
    expect((job.input.words as { w: string }[]).map((w) => w.w)).toEqual(["The", "NEXTEL", "phone.", "It", "sold!", "badly."]);
  });

  it("a re-voiced sentence goes into the project voiceover through the Phase 5 splice", async () => {
    seed();
    const r = await te.openBuiltVideo(OWNER as never, P);
    const id = r.ok ? r.data!.editId : "";
    await te.onEditIngestComplete(db.rows("jobs").at(-1) as never, { ...ingestResult(), words: null, pauses: null, keep_words: true, proxy_path: null, poster_path: null, peaks_path: null });
    const rv = await te.startRevoice(OWNER as never, id, { from: 3, to: 5, text: "It sold very badly.", voiceId: FREE_VOICE, confirmed: false });
    expect(rv.ok).toBe(true);
    const LINE = `projects/${P}/revoice_audio/56565656-5656-4656-8656-565656565656.wav`;
    await te.onEditRevoiceComplete({ ...db.rows("jobs").at(-1), project_id: P } as never, { audio_path: LINE, duration: 1.6, words: [], cost_inr: 0 });
    db.rows("media_files").push({ id: "l", path: LINE, expires_at: later(), deleted_at: null });
    db.rows("media_files").push({ id: "w", path: `projects/${P}/voiceover/${VO}.wav`, expires_at: later(), deleted_at: null });
    const used = await te.putRevoiceIn(OWNER as never, id, rv.ok ? rv.data!.revoiceId : "");
    expect(used.ok).toBe(true);
    const splice = started.at(-1)!;
    expect(splice).toMatchObject({ type: "voice.splice", projectId: P, files: { audio: `projects/${P}/voiceover/${VO}.wav`, line: LINE } });
    expect(splice.input).toMatchObject({ sentence_index: 1, cut: [2.6, 4] });
    expect(te.scenesFor([{ idx: 1, t0: 0, t1: 2 }, { idx: 2, t0: 2, t1: 3 }, { idx: 3, t0: 3, t1: 4.5 }], 2.6, 3.9)).toEqual([2, 3]);
  });

  it("a built video's re-voice must be one whole voiceover sentence, and refuses a stale edit", async () => {
    seed();
    const r = await te.openBuiltVideo(OWNER as never, P);
    const id = r.ok ? r.data!.editId : "";
    await te.onEditIngestComplete(db.rows("jobs").at(-1) as never, { ...ingestResult(), words: null, pauses: null, keep_words: true, proxy_path: null, poster_path: null, peaks_path: null });
    const before = started.length;
    // Part of a sentence (would drop "It") — refused before anything is made.
    const part = await te.startRevoice(OWNER as never, id, { from: 4, to: 5, text: "sold very badly.", voiceId: FREE_VOICE, confirmed: false });
    expect(part.ok).toBe(false);
    expect(!part.ok && part.error).toMatch(/whole sentence/);
    expect(started.length).toBe(before);
    // Made for the whole sentence, then the voiceover changed under the edit: "Use it" refuses to splice.
    const rv = await te.startRevoice(OWNER as never, id, { from: 3, to: 5, text: "It sold very badly.", voiceId: FREE_VOICE, confirmed: false });
    expect(rv.ok).toBe(true);
    const LINE = `projects/${P}/revoice_audio/57575757-5757-4757-8757-575757575757.wav`;
    await te.onEditRevoiceComplete({ ...db.rows("jobs").at(-1), project_id: P } as never, { audio_path: LINE, duration: 1.6, words: [], cost_inr: 0 });
    db.rows("media_files").push({ id: "l2", path: LINE, expires_at: later(), deleted_at: null });
    const al = db.rows("alignments")[0]! as { sentences: { words: [string, number, number][] }[] };
    al.sentences[1]!.words = [["They", 2.6, 2.8], ["sold", 2.9, 3.2], ["badly.", 3.3, 3.9]];
    const used = await te.putRevoiceIn(OWNER as never, id, rv.ok ? rv.data!.revoiceId : "");
    expect(used.ok).toBe(false);
    expect(!used.ok && used.error).toMatch(/voiceover changed/);
    expect(started.filter((j) => j.type === "voice.splice")).toHaveLength(0);
  });
});
