import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

// Phase 14 — the Shorts cutter on the app side: sources from a built video and from an Edit-by-text export, found
// moments only on pauses (rule 17), Claude's pick with its cost first and the cap checked, Adjust and titles, the
// make job's input, results with their own paths only, the zip and the tall still.

let db: FakeDb;
let jobSeq = 0;
let workerOn = true;
let claudeOn = true;
let capReached = false;
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: unknown; projectId: string | null; keys?: string[] }[] = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/research", () => ({ claudeConnected: vi.fn(async () => claudeOn) }));
vi.mock("@/lib/channels", () => ({ getChannelById: vi.fn(async () => ({ id: "c1", name: "Handset Graveyard" })) }));
vi.mock("@/lib/claude-money", () => ({
  claudeMeter: vi.fn(async () => ({ prices: { model: "m", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 } })),
  quoteClaude: vi.fn(async (action: string) =>
    capReached
      ? { ok: false, reason: "cap_reached", message: "This would go over your Claude credit limit, so it was stopped. The owner can raise the limit in Settings." }
      : { ok: true, usd: 0.02, inr: 1.9, line: "About ₹2", spend: { meter: "claude", provider: "anthropic", action, amountInr: 1.9, amountUsd: 0.02 }, prices: { model: "m", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10 } },
  ),
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: unknown; projectId: string | null; keys?: string[] }) => {
    if (!workerOn) return { ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" };
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, files: req.files, spend: req.spend, projectId: req.projectId, keys: req.keys });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId ?? null, status: "running", input: req.input, result: null, percent: 10, title: "t", created_at: "", attempt: 1, created_by: "m1" });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const sh = await import("@/lib/shorts");

const P = "11111111-1111-4111-8111-111111111111";
const R = "33333333-3333-4333-8333-333333333333";
const STYLE = "55555555-5555-4555-8555-555555555555";
const VIDEO = `projects/${P}/render_full/44444444-4444-4444-8444-444444444444.mp4`;
const later = () => new Date(Date.now() + 20 * 3600_000).toISOString();
const earlier = () => new Date(Date.now() - 3600_000).toISOString();

/** 12 sentences of 9 s with 1 s pauses between them: 120 s of voice. */
function alignment() {
  const sentences = [];
  const pauses: [number, number][] = [];
  for (let k = 0; k < 12; k++) {
    const t0 = k * 10 + 0.5;
    const t1 = t0 + 9;
    sentences.push({ i: k, para: 0, chapter_no: null, text: k === 4 ? "But why did nobody buy it?" : `Sentence number ${k} is here.`, t0, t1, matched: true, words: [[`w${k}a`, t0, t0 + 4], [`w${k}b.`, t0 + 4.5, t1]] });
    pauses.push([t1, t1 + 1]);
  }
  pauses.unshift([0, 0.5]);
  return { sentences, pauses };
}

function seed() {
  const a = alignment();
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", archived_at: null, look: "doodle", burn_captions: false });
  db.rows("alignments").push({ id: "a1", project_id: P, voiceover_id: "vo", sentences: a.sentences, overrides: {}, pauses: a.pauses, duration_seconds: 120.5, created_at: "1" });
  db.rows("chapters").push({ id: "ch", project_id: P, no: 2, title: "Two", sentence_index: 4, t0: 40.5, source: "heading" });
  db.rows("caption_overrides").push({ project_id: P, word_index: 0, word: "w0a", text: "Wow", new_cue: false });
  db.rows("caption_styles").push({ id: STYLE, slug: "bold-pop", name: "Bold pop", config: { mode: "pop" }, builtin: true, created_at: "1" });
  db.rows("renders").push({ id: R, project_id: P, kind: "full", status: "ready", look: "doodle", plan_id: "plan1", video_path: VIDEO, duration_video: 120.5, created_at: "1", auto_checks: [], frames: [], more_frames: [], parts: [], sound: {}, scene_hashes: {} });
  db.rows("scenes").push({ id: "s1", plan_id: "plan1", idx: 1, t0: 0, t1: 50, spec: { hi: "a" } }, { id: "s2", plan_id: "plan1", idx: 2, t0: 50, t1: 120.5, spec: {} });
  db.rows("media_files").push({ id: "v", path: VIDEO, expires_at: later(), deleted_at: null });
}

async function opened(): Promise<string> {
  const r = await sh.openFromRender(OWNER as never, R);
  if (!r.ok) throw new Error(r.error);
  return r.data!.sourceId;
}

beforeEach(() => {
  db = new FakeDb();
  started.length = 0;
  workerOn = true;
  claudeOn = true;
  capReached = false;
  seed();
});

describe("sources", () => {
  it("a built video becomes a source with its sentences, pauses, fixed caption words, scenes and channel; opening again reuses it", async () => {
    const id = await opened();
    const src = db.rows("short_sources")[0]!;
    expect(src).toMatchObject({ id, project_id: P, render_id: R, look: "doodle", channel_name: "Handset Graveyard", duration_seconds: 120.5 });
    expect((src.sentences as unknown[]).length).toBe(12);
    expect((src.sentences as { chapter_start?: boolean }[])[4]!.chapter_start).toBe(true);
    expect((src.words as { w: string }[])[0]!.w).toBe("Wow");
    expect((src.scenes as unknown[]).length).toBe(2);
    expect(await opened()).toBe(id);
    expect(db.rows("short_sources")).toHaveLength(1);
  });

  it("a deleted video cannot be opened", async () => {
    db.rows("media_files")[0]!.expires_at = earlier();
    const r = await sh.openFromRender(OWNER as never, R);
    expect(r).toMatchObject({ ok: false, error: "This video was deleted by the 10-day cleanup. Rebuild it to cut Shorts." });
  });

  it("an Edit-by-text export uses its own words and pauses", async () => {
    const X = "66666666-6666-4666-8666-666666666666";
    const path = "tools/edit/77777777-7777-4777-8777-777777777777.mp4";
    db.rows("text_edits").push({ id: "e1", name: "My talk", project_id: null, source_kind: "upload" });
    db.rows("text_edit_exports").push({ id: X, edit_id: "e1", status: "ready", video_path: path, duration_seconds: 40, burn_captions: true, words: [{ w: "Hello", s: 0.2, e: 0.6 }, { w: "world.", s: 0.7, e: 1.2 }], pauses: [[1.2, 2]] });
    db.rows("media_files").push({ id: "x", path, expires_at: later(), deleted_at: null });
    const r = await sh.openFromExport(OWNER as never, X);
    expect(r.ok).toBe(true);
    expect(db.rows("short_sources").at(-1)).toMatchObject({ text_edit_export_id: X, look: "recording", has_burned_captions: true, project_id: null, sentences: [{ text: "Hello world.", t0: 0.2, t1: 1.2 }] });
  });
});

describe("finding moments", () => {
  it("Find moments is free and sends the timings; found moments are kept only on pauses and without overlaps", async () => {
    const id = await opened();
    const r = await sh.startFind(OWNER as never, id, 3);
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ type: "shorts.find", spend: undefined, projectId: P, input: { source_id: id, count: 3, duration: 120.5 } });
    expect(db.rows("short_sources")[0]!.find_status).toBe("finding");
    // Starts: 0.25 s before the voice comes back in a pause; ends 0.3 s after it stops.
    await sh.onShortsFindComplete(db.rows("jobs")[0] as never, {
      moments: [
        { t0: 40.25, t1: 79.8, score: 80, reason: "starts with a question", first_line: "But why did nobody buy it?", last_line: "x", title: "But why did nobody buy it?" },
        { t0: 50.25, t1: 89.8, score: 70, reason: "overlaps" },
        { t0: 12.0, t1: 49.8, score: 60, reason: "not on a pause" },
        { t0: 0.25, t1: 39.8, score: 50, reason: "fine" },
      ],
    });
    const rows = db.rows("shorts");
    expect(rows.map((x) => x.t0)).toEqual([40.25, 0.25]);
    expect(rows[0]).toMatchObject({ picked_by: "auto", title: "But why did nobody buy it?", rank: 1 });
    expect(db.rows("short_sources")[0]!.find_status).toBe("found");
  });

  it("a second Find replaces unticked suggestions but keeps ticked ones", async () => {
    const id = await opened();
    await sh.startFind(OWNER as never, id, 5);
    db.rows("jobs")[0]!.status = "done";
    await sh.onShortsFindComplete(db.rows("jobs")[0] as never, { moments: [{ t0: 0.25, t1: 39.8 }, { t0: 40.25, t1: 79.8 }] });
    db.rows("shorts")[0]!.selected = true;
    db.rows("shorts").forEach((r) => (r.status = "suggested"));
    await sh.startFind(OWNER as never, id, 5);
    await sh.onShortsFindComplete(db.rows("jobs")[1] as never, { moments: [{ t0: 20.25, t1: 59.8 }, { t0: 80.25, t1: 119.8 }] });
    expect(db.rows("shorts").map((r) => r.t0).sort((a, b) => Number(a) - Number(b))).toEqual([0.25, 80.25]);
  });

  it("Claude's pick shows its cost first, reserves it on the Claude meter and is refused over the limit or without a key", async () => {
    const id = await opened();
    claudeOn = false;
    expect(await sh.startPick(OWNER as never, id, 5)).toMatchObject({ ok: false, reason: "not_connected" });
    claudeOn = true;
    capReached = true;
    expect(await sh.startPick(OWNER as never, id, 5)).toMatchObject({ ok: false, reason: "cap_reached" });
    expect(started).toHaveLength(0);
    capReached = false;
    const r = await sh.startPick(OWNER as never, id, 4);
    expect(r).toMatchObject({ ok: true, message: "About ₹2" });
    expect(started[0]).toMatchObject({ type: "llm.shorts_pick", keys: ["anthropic_api_key"], spend: { meter: "claude", amountInr: 1.9 }, input: { count: 4, channel: { name: "Handset Graveyard" } } });
    // A title that breaks the content rules is not kept (the first line is used instead).
    await sh.onShortsPickComplete(db.rows("jobs")[0] as never, { moments: [{ t0: 40.25, t1: 79.8, reason: "Strong hook", first_line: "But why did nobody buy it?", title: "Casino night", content_labels: ["gambling"], picked_by: "claude" }] });
    expect(db.rows("shorts")[0]).toMatchObject({ picked_by: "claude", reason: "Strong hook", title: "But why did nobody buy it?" });
  });
});

describe("changing moments", () => {
  async function withMoment(): Promise<{ id: string; shortId: string }> {
    const id = await opened();
    const r = await sh.addManual(OWNER as never, id, 41, 79);
    if (!r.ok) throw new Error(r.error);
    return { id, shortId: r.data!.id };
  }

  it("Add my own snaps to the nearest pauses and keeps 15–60 s", async () => {
    const { shortId } = await withMoment();
    expect(db.rows("shorts")[0]).toMatchObject({ id: shortId, t0: 40.25, t1: 79.8, picked_by: "manual", selected: true, first_line: "But why did nobody buy it?" });
    const id = db.rows("short_sources")[0]!.id as string;
    expect((await sh.addManual(OWNER as never, id, 1, 100)).ok).toBe(false);
  });

  it("Adjust only takes edges on pauses; titles are content-checked", async () => {
    const { shortId } = await withMoment();
    expect(await sh.updateMoment(OWNER as never, shortId, { t0: 45 })).toMatchObject({ ok: false, error: "Start and end must sit on a pause in the voice." });
    expect((await sh.updateMoment(OWNER as never, shortId, { t0: 30.25, t1: 89.8 })).ok).toBe(true);
    expect(db.rows("shorts")[0]).toMatchObject({ t0: 30.25, t1: 89.8 });
    expect(await sh.updateMoment(OWNER as never, shortId, { t1: 99.8 })).toMatchObject({ ok: false, error: "A Short must be 15 to 60 seconds." });
    const bad = await sh.updateMoment(OWNER as never, shortId, { title: "Best casino bonus" });
    expect(bad.ok).toBe(false);
    expect((await sh.updateMoment(OWNER as never, shortId, { title: "  Why it failed  ", focus: 0.3 })).ok).toBe(true);
    expect(db.rows("shorts")[0]).toMatchObject({ title: "Why it failed", focus: 0.3 });
  });
});

describe("making the Shorts", () => {
  it("one job for the ticked moments with the Look, caption words of the windows and the video; results keep only their own paths", async () => {
    const id = await opened();
    const a = await sh.addManual(OWNER as never, id, 41, 79);
    const b = await sh.addManual(OWNER as never, id, 0, 39);
    expect(a.ok && b.ok).toBe(true);
    await sh.saveLook(OWNER as never, id, { framing: "fill", styleId: STYLE, size: "L", showChannelName: false });
    const r = await sh.makeShorts(OWNER as never, id);
    expect(r).toMatchObject({ ok: true, data: { count: 2 } });
    const job = started.at(-1)!;
    expect(job).toMatchObject({ type: "shorts.render", projectId: P, files: { source: VIDEO }, spend: undefined, input: { look: "doodle", channel_name: "Handset Graveyard" } });
    const shorts = job.input.shorts as Record<string, unknown>[];
    expect(shorts).toHaveLength(2);
    expect(shorts[0]).toMatchObject({ framing: "fill", show_channel_name: false, captions: { style: { mode: "pop" }, style_slug: "bold-pop", options: { size: "L", position: "bottom" } } });
    const words = job.input.words as { s: number }[];
    expect(words.every((w) => (w.s >= 40 && w.s <= 80) || w.s <= 40)).toBe(true);
    expect(words.some((w) => w.s > 80)).toBe(false);
    expect(db.rows("shorts").every((x) => x.status === "making")).toBe(true);

    const jobRow = db.rows("jobs").find((j) => j.type === "shorts.render")!;
    jobRow.status = "done";
    await sh.onShortsRenderComplete(jobRow as never, {
      shorts: [
        { id: a.ok ? a.data!.id : "", ok: true, video_path: `projects/${P}/short_video/88888888-8888-4888-8888-888888888888.mp4`, duration: 39.55, lufs: -14.1, true_peak_db: -1.6, auto_checks: [{ key: "loudness", ok: true, line: "-14.1 LUFS" }] },
        { id: b.ok ? b.data!.id : "", ok: true, video_path: "projects/99999999-9999-4999-8999-999999999999/x.mp4" },
      ],
    });
    const rows = db.rows("shorts");
    expect(rows.find((x) => x.id === (a.ok && a.data!.id))).toMatchObject({ status: "ready", lufs: -14.1, duration_seconds: 39.55 });
    expect(rows.find((x) => x.id === (b.ok && b.data!.id))).toMatchObject({ status: "failed" });
  });

  it("refuses when the video is gone, nothing is ticked, or the worker is missing", async () => {
    const id = await opened();
    expect(await sh.makeShorts(OWNER as never, id)).toMatchObject({ ok: false, error: "Tick the moments to make first." });
    await sh.addManual(OWNER as never, id, 41, 79);
    workerOn = false;
    expect(await sh.makeShorts(OWNER as never, id)).toMatchObject({ ok: false, reason: "not_connected" });
    workerOn = true;
    db.rows("media_files")[0]!.expires_at = earlier();
    expect(await sh.makeShorts(OWNER as never, id)).toMatchObject({ ok: false, error: "This video was deleted by the 10-day cleanup. Rebuild it to cut Shorts." });
  });

  it("a failed make job leaves its Shorts red on the page", async () => {
    const id = await opened();
    await sh.addManual(OWNER as never, id, 41, 79);
    await sh.makeShorts(OWNER as never, id);
    db.rows("jobs").at(-1)!.status = "failed";
    const page = await sh.shortsPageData(id);
    expect(page!.shorts[0]!.status).toBe("failed");
  });

  it("Download all zips the made Shorts; the tall still is a render.scene_stills job", async () => {
    const id = await opened();
    const a = await sh.addManual(OWNER as never, id, 41, 79);
    const path = `projects/${P}/short_video/88888888-8888-4888-8888-888888888888.mp4`;
    Object.assign(db.rows("shorts")[0]!, { status: "ready", video_path: path, title: "Why" });
    db.rows("media_files").push({ id: "s", path, expires_at: later(), deleted_at: null });
    const z = await sh.startZip(OWNER as never, id);
    expect(z.ok).toBe(true);
    expect(started.at(-1)).toMatchObject({ type: "shorts.zip", files: { [`s_${a.ok && a.data!.id}`]: path }, input: { items: [{ title: "Why" }] } });
    const zj = db.rows("jobs").at(-1)!;
    await sh.onShortsZipComplete(zj as never, { zip_path: `projects/${P}/shorts_zip/abcdefab-abcd-4abc-8abc-abcdefabcdef.zip` });
    expect(db.rows("short_sources")[0]!.zip_path).toMatch(/shorts_zip/);

    const s = await sh.startStill(OWNER as never, a.ok ? a.data!.id : "", { framing: "fit", styleId: STYLE, size: "L", showChannelName: true });
    expect(s.ok).toBe(true);
    expect(started.at(-1)).toMatchObject({ type: "render.scene_stills", input: { variant: "shorts.still", t0: 40.25, t1: 79.8, framing: "fit", show_channel_name: true, look: "doodle" }, files: { source: VIDEO } });
  });
});
