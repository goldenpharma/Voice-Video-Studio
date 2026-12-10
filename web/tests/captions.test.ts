import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { chunkWords, readOptions, sampleCss, toStored, validOptions, wordsPerCaption } from "@/lib/captions-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const startJob = vi.fn();
vi.mock("@/lib/jobs", () => ({ startJob: (...a: unknown[]) => startJob(...a), loadJob: async () => null }));

const { captionsView, saveCaptionChoice, startCaptionPreview, srtFor, plainTextFor, previewUrl } = await import("@/lib/captions");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const me = { id: "m1", display_name: "Faizan", email: "f@example.com", role: "editor" } as never;
const POP = { mode: "pop", sizes: { S: 58, M: 72, L: 90 }, color: "#FFFFFF", highlight: "#D03F2D", outline: { color: "#000000", width: 6 }, position: "middle", words_per_cue: 3, uppercase: true } as const;
const BAR = { mode: "line", sizes: { S: 40, M: 50, L: 62 }, color: "#FFFFFF", box: { color: "#18181C", opacity: 0.62, radius: 16 }, position: "bottom", words_per_cue: 8 } as const;

describe("caption rules", () => {
  it("clamps words like the worker (pop shows 2–4)", () => {
    expect(wordsPerCaption(POP, null)).toBe(3);
    expect(wordsPerCaption(POP, 8)).toBe(4);
    expect(wordsPerCaption(BAR, 5)).toBe(5);
    expect(wordsPerCaption(BAR, 12)).toBe(8);
  });

  it("reads stored options with style defaults", () => {
    expect(readOptions({}, POP)).toEqual({ position: "middle", size: "M", maxWords: 3 });
    expect(readOptions({ position: "top", size: "L", max_words: 6 }, BAR)).toEqual({ position: "top", size: "L", maxWords: 6 });
    expect(readOptions({ position: "side", max_words: 40 }, BAR)).toEqual({ position: "bottom", size: "M", maxWords: 8 });
    expect(toStored({ position: "top", size: "S", maxWords: 2 })).toEqual({ position: "top", size: "S", max_words: 2 });
    expect(validOptions({ position: "top", size: "S", maxWords: 9 })).toBe(false);
  });

  it("draws the browser sample in the style's look", () => {
    const css = sampleCss(BAR, "M", 320);
    expect(css.background).toBe("rgba(24, 24, 28, 0.62)");
    expect(String(sampleCss(POP, "L", 320).textShadow)).toContain("#000000");
    expect(chunkWords(["a", "b", "c", "d", "e"], 2)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
  });
});

describe("captions card (server)", () => {
  beforeEach(() => {
    db = new FakeDb();
    startJob.mockReset();
    db.rows("projects").push({ id: P, title: "T", archived_at: null, caption_style_id: null, burn_captions: false, caption_options: {} });
    db.rows("caption_styles").push({ id: "s1", slug: "clean-bar", name: "Clean bar", config: BAR, builtin: true, created_at: "1" }, { id: "s2", slug: "bold-pop", name: "Bold pop", config: POP, builtin: true, created_at: "2" });
    db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, wav_path: `projects/${P}/voiceover/a.wav`, original_path: `projects/${P}/voiceover/a.mp3`, created_at: "1" });
  });

  function align() {
    db.rows("alignments").push({
      id: "a1",
      project_id: P,
      voiceover_id: VO,
      script_version: 1,
      sentences: [
        { i: 0, para: 0, chapter_no: null, text: "One two.", t0: 0, t1: 6, matched: true, words: [["One", 0.2, 0.5], ["two.", 0.6, 0.9]] },
        { i: 1, para: 0, chapter_no: null, text: "Three.", t0: 6, t1: 14, matched: true, words: [["Three.", 12, 12.5]] },
      ],
      overrides: {},
      pauses: [],
      duration_seconds: 14,
      srt: "1\n00:00:00,200 --> 00:00:00,900\nOne two.\n",
      created_at: "1",
    });
  }

  it("says to check the voiceover first when there are no timings", async () => {
    const v = await captionsView(P);
    expect(v).toMatchObject({ ready: false, styleId: "s1", burn: false, options: { position: "bottom", size: "M", maxWords: 8 } });
    expect(await startCaptionPreview(me, P, { styleId: "s1", options: v!.options })).toEqual({ ok: false, error: "Check the voiceover first." });
    expect(await srtFor(P)).toBeNull();
  });

  it("saves the choice with burn-in off by default", async () => {
    const r = await saveCaptionChoice(me, P, { styleId: "s2", options: { position: "top", size: "L", maxWords: 3 }, burn: true });
    expect(r.ok).toBe(true);
    expect(db.rows("projects")[0]).toMatchObject({ caption_style_id: "s2", burn_captions: true, caption_options: { position: "top", size: "L", max_words: 3 } });
    expect(db.rows("project_activity").map((a) => a.text)).toEqual(["Faizan turned burned-in captions on for the long video."]);
    expect((await saveCaptionChoice(me, P, { styleId: "nope", options: { position: "top", size: "L", maxWords: 3 }, burn: false })).ok).toBe(false);
  });

  it("starts a free 10-second preview with only the first 10 seconds of words", async () => {
    align();
    startJob.mockResolvedValue({ ok: true, jobId: "j1", sent: true });
    const r = await startCaptionPreview(me, P, { styleId: "s2", options: { position: "middle", size: "M", maxWords: 3 } });
    expect(r).toEqual({ ok: true, data: { jobId: "j1" } });
    const req = startJob.mock.calls[0]![0] as { type: string; input: { words: unknown[]; seconds: number; style_slug: string }; files: { audio: string }; spend?: unknown };
    expect(req.type).toBe("captions.preview");
    expect(req.input.words).toEqual([
      { w: "One", s: 0.2, e: 0.5, i: 0 },
      { w: "two.", s: 0.6, e: 0.9, i: 0 },
    ]);
    expect(req.input.seconds).toBe(10);
    expect(req.files.audio).toContain("a.wav");
    expect(req.spend).toBeUndefined();
    expect(await srtFor(P)).toContain("00:00:00,200");
  });

  it("gives the plain text and only links a preview this video's job made", async () => {
    expect(await plainTextFor(P)).toBeNull();
    db.rows("subtitle_texts").push({ project_id: P, clean_text: "Clean words." });
    expect(await plainTextFor(P)).toBe("Clean words.");
    db.rows("jobs").push({ id: "j2", project_id: P, type: "captions.preview", status: "done", result: { preview_path: "projects/other/x.mp4" }, created_at: "1" });
    expect(await previewUrl(P, "j2")).toBeNull();
  });
});
