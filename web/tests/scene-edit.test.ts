import { describe, expect, it } from "vitest";
import { addSceneAt, chapterMaxTokens, cutsInside, expectedAnswerTokens, handPlan, mergeWithNext, partSizes, partTokens, planChapters, planEstimate, splitScene, textKind, type EditScene } from "@/lib/scenes/edit";
import { matchesFilter, parseClock, templateSpec, timeLabel } from "@/lib/scenes/ui";
import { validateSpec } from "@/lib/scenes/schema";
import { onPause } from "@/lib/scenes/validate";

const sentences = [
  { i: 0, text: "One two three.", t0: 0, t1: 3.8 },
  { i: 1, text: "Four five six.", t0: 4, t1: 8.7 },
  { i: 2, text: "Seven eight.", t0: 9, t1: 14.8 },
];
const pauses: [number, number][] = [
  [3.8, 4.1],
  [8.7, 9.1],
  [12, 12.6],
];
const scene = (idx: number, t0: number, t1: number): EditScene => ({ idx, chapter_no: 1, t0, t1, sentence_from: 0, sentence_to: 0, kind: "doodle", description: "", spec: {}, needs: [], prompt: null });

describe("scene edits stay on pauses", () => {
  it("splits at the pause nearest the middle and every new start is on a pause", () => {
    const r = splitScene([scene(1, 0, 3.98), scene(2, 3.98, 15)], 2, pauses, sentences);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scenes.map((s) => [s.idx, s.t0, s.t1])).toEqual([
      [1, 0, 3.98],
      [2, 3.98, 8.98],
      [3, 8.98, 15],
    ]);
    for (const s of r.scenes.slice(1)) expect(onPause(s.t0, pauses)).toBe(true);
    expect(r.scenes[2]).toMatchObject({ sentence_from: 2, sentence_to: 2 });
  });

  it("refuses a split with no pause inside", () => {
    expect(splitScene([scene(1, 0, 3.98)], 1, pauses, sentences)).toEqual({ ok: false, error: "There is no pause inside this scene to cut at." });
    expect(cutsInside({ t0: 0, t1: 4.2 }, pauses)).toEqual([]);
  });

  it("merges with the next scene and refuses the last one", () => {
    const r = mergeWithNext([scene(1, 0, 3.98), scene(2, 3.98, 8.98), scene(3, 8.98, 15)], 2);
    expect(r.ok && r.scenes.map((s) => [s.idx, s.t0, s.t1])).toEqual([
      [1, 0, 3.98],
      [2, 3.98, 15],
    ]);
    expect(mergeWithNext([scene(1, 0, 15)], 1)).toMatchObject({ ok: false });
  });

  it("adds a valid text scene by hand at the nearest pause", () => {
    const r = addSceneAt([scene(1, 0, 15)], 9.5, "doodle", pauses, sentences);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scenes[1]).toMatchObject({ t0: 8.98, kind: "text_card" });
    expect(validateSpec("doodle", r.scenes[1]!.kind, r.scenes[1]!.spec)).toBeNull();
  });

  it("a plan by hand covers the voiceover with one valid text scene per sentence, in every look", () => {
    for (const look of ["doodle", "cards", "maps", "painted"] as const) {
      const plan = handPlan(planChapters([], sentences, 15, "Video"), look, 15);
      expect(plan.map((s) => [s.t0, s.t1])).toEqual([
        [0, 4],
        [4, 9],
        [9, 15],
      ]);
      for (const s of plan) expect(validateSpec(look, s.kind, s.spec)).toBeNull();
      expect(plan[0]!.kind).toBe(textKind(look).kind);
    }
  });
});

describe("planner input and cost", () => {
  it("splits sentences into chapters, first at 0:00 and the last to the end", () => {
    const ch = planChapters([{ title: "Middle", sentence_index: 1 }], sentences, 15, "Start");
    expect(ch.map((c) => [c.no, c.title, c.t0, c.t1, c.sentences.length])).toEqual([
      [1, "Start", 0, 4, 1],
      [2, "Middle", 4, 15, 2],
    ]);
  });

  it("sizes the output by sentences and charges every chapter", () => {
    expect(chapterMaxTokens(1)).toBe(3000);
    expect(chapterMaxTokens(20)).toBe(8500);
    const e = planEstimate(planChapters([{ title: "Middle", sentence_index: 1 }], sentences, 15, "Start"));
    // Two chapters (1 and 2 sentences), each with room for one repair round: 1.5 answers out; the prompt twice plus half an answer in.
    expect(e.perChapter).toBe(3000);
    expect(e.maxTokens).toBe(Math.round(1.5 * (expectedAnswerTokens(1) + expectedAnswerTokens(2))));
    expect(e.promptChars).toBeGreaterThan(2 * 19000);
  });

  it("fix 23: plans long chapters in parts with room for each answer (the LG video)", () => {
    // 161 sentences with no chapter marked: 9 parts of at most 18, never one call for everything.
    expect(partSizes(161)).toEqual([18, 18, 18, 18, 18, 18, 18, 18, 17]);
    expect(partSizes(25)).toEqual([13, 12]);
    expect(partSizes(12)).toEqual([12]);
    // Chapter 2 (12 sentences) was sent with 2,720 tokens and cut off three times; chapter 1 (25) needed about 4,800.
    expect(chapterMaxTokens(12)).toBe(5700);
    expect(chapterMaxTokens(25)).toBe(6050);
    expect(partTokens(12)).toBeGreaterThan(2 * 2720);
    expect(expectedAnswerTokens(25)).toBeGreaterThan(4700);
    const lg = Array.from({ length: 161 }, (_, i) => ({ i, text: "LG built a phone.", t0: i * 3.7, t1: (i + 1) * 3.7 }));
    const e = planEstimate(planChapters([], lg, 602, "Every FAILED LG Phone"));
    expect(e.perChapter).toBeLessThanOrEqual(16000);
    expect(e.maxTokens).toBe(Math.round(1.5 * partSizes(161).reduce((n, s) => n + expectedAnswerTokens(s), 0)));
  });
});

describe("scene plan estimate matches a real run (11/12/2026)", () => {
  it("one doodle chapter quotes about what it really cost", async () => {
    const { estimateClaudeUsd } = await import("@/lib/claude-core");
    // The real run: one chapter, 5,600-token limit, about 13,600 prompt characters → 13,306 tokens in, 8,214 out = $0.1088.
    const e = { promptChars: Math.round(2 * 13_600 + 0.5 * 5_600 * 3), maxTokens: Math.round(1.5 * 5_600) };
    const usd = estimateClaudeUsd(e, { model: "claude-sonnet-5-5", inPerMtok: 2, outPerMtok: 10, searchPer1000: 10, usdInrRate: 95 });
    expect(usd).toBeGreaterThan(0.1);
    expect(usd).toBeLessThan(0.13);
  });
});

describe("tab helpers", () => {
  it("filters, labels and parses times", () => {
    const s = { kind: "photo_full", spec: {}, needs: ["photo"], t0: 0, t1: 11 };
    expect(["all", "needs", "photos", "ai", "long"].map((f) => matchesFilter(s, f as never))).toEqual([true, true, true, false, true]);
    expect(timeLabel(50, 54.1)).toBe("0:50–0:54 · 4.1 s");
    expect(parseClock("1:05")).toBe(65);
    expect(parseClock("125")).toBe(125);
    expect(parseClock("soon")).toBeNull();
  });

  it("starts valid details when the kind changes", () => {
    for (const kind of ["photo_full", "ai_picture", "ai_clip", "text_card"]) {
      expect(validateSpec("doodle", kind, templateSpec("doodle", kind, "The Nextel phone sold badly", { sfx: [{ name: "pop", at: 0 }] }))).toBeNull();
    }
  });
});
