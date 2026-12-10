import { describe, expect, it } from "vitest";
import {
  applyStatePatch,
  checkEditFile,
  cutFillers,
  fillerCounts,
  fillerDefs,
  findWords,
  inverseOf,
  paragraphs,
  readState,
  sentences,
  shortenPauses,
  summaryLine,
  voiceoverSentenceFor,
  wholeSentence,
  wordsFromTimings,
} from "@/lib/text-edits-core";
import { EMPTY_STATE, keepRanges, markFillers } from "@/lib/text-edit-ranges";
import { blocksOf } from "@/components/text-edit/Transcript";
import { whereIs } from "@/components/text-edit/Player";

// Phase 13 — the pure pieces behind the editor screen and its dialogs.

const W = markFillers(
  [
    { w: "So", s: 0.2, e: 0.44 },
    { w: "um", s: 0.5, e: 0.74 },
    { w: "this", s: 0.8, e: 1.04 },
    { w: "works.", s: 1.1, e: 1.34 },
    { w: "Then", s: 3.0, e: 3.24 },
    { w: "you", s: 3.3, e: 3.54 },
    { w: "know", s: 3.6, e: 3.84 },
    { w: "like", s: 3.9, e: 4.1 },
    { w: "it", s: 4.15, e: 4.3 },
    { w: "ends.", s: 5.4, e: 5.7 },
  ],
  fillerDefs("en-US"),
);
const P = [
  { i: 3, s: 1.4, e: 3.0 },
  { i: 8, s: 4.35, e: 5.4 },
];

describe("files", () => {
  it("takes video and sound files up to 2 GB", () => {
    expect(checkEditFile("take.MOV", 10)).toEqual({ ok: true, ext: "mov" });
    expect(checkEditFile("take.m4a", 10)).toEqual({ ok: true, ext: "m4a" });
    expect(checkEditFile("take.avi", 10)).toMatchObject({ ok: false });
    expect(checkEditFile("take.mp4", 2 * 1024 ** 3 + 1)).toMatchObject({ ok: false, error: expect.stringContaining("2 GB") });
  });
});

describe("reading the transcript", () => {
  it("starts a new paragraph after a pause over 1.2 s; sentences end at . ? !", () => {
    expect(paragraphs(W, P)).toEqual([
      [0, 3],
      [4, 9],
    ]);
    expect(sentences(W, P)).toEqual([
      [0, 3],
      [4, 9],
    ]);
    expect(wholeSentence([9, 4], sentences(W, P))).toEqual([4, 9]);
    expect(wholeSentence([4, 8], sentences(W, P))).toBeNull();
  });

  it("finds words and phrases", () => {
    expect(findWords(W, "you kn")).toEqual([[5, 6]]);
    expect(findWords(W, "WORKS")).toEqual([[3, 3]]);
  });

  it("blocks keep paragraphs whole", () => {
    const paras: [number, number][] = Array.from({ length: 50 }, (_, k) => [k * 250, k * 250 + 249]);
    const b = blocksOf(paras, 300);
    expect(b.every((x) => x.paragraphs.length >= 1)).toBe(true);
    expect(b[0]).toMatchObject({ first: 0, last: 499 });
    expect(b.at(-1)!.last).toBe(12_499);
  });
});

describe("filler words and pauses", () => {
  it("counts the fillers still in, with like unticked by default; removing cuts each whole phrase", () => {
    const counts = fillerCounts(W, EMPTY_STATE, fillerDefs("en-US"));
    expect(counts).toEqual([
      { name: "um", count: 1, ticked: true },
      { name: "you know", count: 1, ticked: true },
      { name: "like", count: 1, ticked: false },
    ]);
    const r = cutFillers(W, EMPTY_STATE, ["um", "you know"]);
    expect(r).toEqual({ cut: [[1, 1], [5, 6]], removed: 2 });
    expect(fillerCounts(W, { ...EMPTY_STATE, cut: r.cut }, fillerDefs("en-US"))).toEqual([{ name: "like", count: 1, ticked: false }]);
    expect(fillerDefs("ta")).toEqual([]);
  });

  it("shortening pauses says how many and the time saved", () => {
    const r = shortenPauses(W, P, 6, EMPTY_STATE, 0.8, 0.4);
    expect(r.count).toBe(2);
    expect(r.short).toEqual({ "3": 0.4, "8": 0.4 });
    expect(r.saved).toBeCloseTo(1.6 - 0.4 + (1.05 - 0.4), 3);
    expect(keepRanges({ words: W, pauses: P, duration: 6, state: { ...EMPTY_STATE, short: r.short } }).total).toBeCloseTo(6 - r.saved, 3);
    expect(shortenPauses(W, P, 6, { ...EMPTY_STATE, short: r.short }, 0.8, 0.4).count).toBe(0);
  });

  it("the summary line", () => {
    expect(summaryLine(1300, 1085, 143)).toBe("Original 21:40 → Now 18:05 · 143 cuts");
    expect(summaryLine(65, 64, 1)).toBe("Original 1:05 → Now 1:04 · 1 cut");
  });
});

describe("history patches", () => {
  it("a patch and its inverse take the state there and back", () => {
    const s0 = { ...EMPTY_STATE, cut: [[1, 1]] as [number, number][] };
    const patch = { cut: [[1, 1], [5, 6]] as [number, number][], fixes: { "2": "these" } };
    const inv = inverseOf(s0, patch);
    const s1 = applyStatePatch(s0, patch);
    expect(applyStatePatch(s1, inv)).toEqual(s0);
  });

  it("reads a stored state safely", () => {
    expect(readState({ cut: [[3, 1], ["x"]], short: { "2": 0.4, bad: 1, "5": -1 }, fixes: { "1": " hi ", "99": "x" }, revoices: [{ id: "a", from: 0, to: 1, d: 1 }, { id: "b", from: 1, to: 2, d: 1 }] }, 10)).toEqual({
      cut: [[1, 3]],
      short: { "2": 0.4 },
      fixes: { "1": "hi" },
      revoices: [{ id: "a", from: 0, to: 1, d: 1 }],
    });
  });
});

describe("built videos and playback", () => {
  it("takes the words and pauses from the voiceover timings", () => {
    const r = wordsFromTimings(
      [{ words: [["One", 0, 0.3], ["two.", 0.4, 0.7]] }, { words: [["Three", 1.5, 1.8]] }],
      [[0.7, 1.5]],
    );
    expect(r.words.map((w) => w.w)).toEqual(["One", "two.", "Three"]);
    expect(r.pauses).toEqual([{ i: 1, s: 0.7, e: 1.5 }]);
  });

  it("the player knows when it is in a removed part and where the next kept part starts", () => {
    const k = keepRanges({ words: W, pauses: P, duration: 6, state: { ...EMPTY_STATE, cut: [[1, 1]] } });
    expect(whereIs(k.segments, 0.6)).toEqual({ inside: null, next: k.segments[1] });
    expect(whereIs(k.segments, 0.3).inside).toBe(k.segments[0]);
  });
});

describe("voiceoverSentenceFor (built videos re-voice exactly one voiceover sentence)", () => {
  const S = [
    { words: [["The", 0, 0.3], ["phone.", 0.4, 0.9]] as [string, number, number][] },
    { words: [["It", 1.5, 1.7], ["sold", 1.8, 2], ["badly.", 2.1, 2.5]] as [string, number, number][] },
  ];
  const W = [{ w: "The" }, { w: "phone." }, { w: "It" }, { w: "sold" }, { w: "badly." }];
  it("finds the whole sentence", () => {
    expect(voiceoverSentenceFor(S, W, 2, 4)).toEqual({ ok: true, index: 1 });
    expect(voiceoverSentenceFor(S, W, 0, 1)).toEqual({ ok: true, index: 0 });
  });
  it("refuses part of a sentence or a selection across two", () => {
    expect(voiceoverSentenceFor(S, W, 3, 4).ok).toBe(false);
    expect(voiceoverSentenceFor(S, W, 1, 2).ok).toBe(false);
    expect(voiceoverSentenceFor(S, W, 9, 9).ok).toBe(false);
  });
  it("refuses when the voiceover's words no longer match the edit's words", () => {
    const stale = [{ w: "The" }, { w: "phone." }, { w: "They" }, { w: "sold" }, { w: "badly." }];
    const r = voiceoverSentenceFor(S, stale, 2, 4);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/changed/);
  });
});
