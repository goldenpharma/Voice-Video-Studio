import { describe, expect, it } from "vitest";
import { carryManualChapters, chapterCheck, chapterLines, cutOffPause, cutPoints, effectiveSentences, matchLine, nudgeTarget, pauseLine, sentencesWithWords, type Sentence } from "@/lib/timings-core";

function s(i: number, t0: number, t1: number, text = `Sentence ${i}.`): Sentence {
  return { i, para: 0, chapter_no: null, text, t0, t1, matched: true };
}

const four = [s(0, 0, 20), s(1, 20, 45), s(2, 45, 70), s(3, 70, 100)];

describe("sentences", () => {
  it("attaches words to sentences", () => {
    const out = sentencesWithWords([s(0, 0, 1), s(1, 1, 2)], [
      { w: "Hi", s: 0.1, e: 0.3, i: 0 },
      { w: "there", s: 1.1, e: 1.4, i: 1 },
    ]);
    expect(out[1]!.words).toEqual([["there", 1.1, 1.4]]);
  });

  it("applies overrides and keeps the sentences tiling the audio", () => {
    const out = effectiveSentences(four, { "2": 47.5 });
    expect(out[1]!.t1).toBe(47.5);
    expect(out[2]!.t0).toBe(47.5);
    expect(out[2]!.nudged).toBe(true);
    expect(out[3]!.t1).toBe(100);
  });

  it("nudges a start to the cut of the previous or next pause", () => {
    const pauses: [number, number][] = [
      [18, 19.6],
      [40, 40.5],
      [44, 45.12],
      [52, 53],
    ];
    expect(cutPoints(pauses)).toEqual([19.48, 40.38, 45, 52.88]);
    expect(nudgeTarget(four, 2, -1, pauses)).toBe(40.38);
    expect(nudgeTarget(four, 2, 1, pauses)).toBe(52.88);
    expect(nudgeTarget(four, 0, 1, pauses)).toBeNull();
  });
});

describe("chapters", () => {
  it("passes rule 12 with three chapters from 0:00", () => {
    const chapters = [
      { title: "Intro", sentence_index: 0 },
      { title: "Launch", sentence_index: 1 },
      { title: "Fall", sentence_index: 3 },
    ];
    const check = chapterCheck(chapters, four, 100);
    expect(check.ok).toBe(true);
    expect(check.line).toBe("3 chapters. First is 0:00. Shortest is 0:20.");
    expect(chapterLines(chapters, four, 100)).toEqual(["0:00 Intro", "0:20 Launch", "1:10 Fall"]);
  });

  it("fails with a fix when there are too few or too short chapters", () => {
    const few = chapterCheck([{ title: "Intro", sentence_index: 0 }], four, 100);
    expect(few.ok).toBe(false);
    expect(few.fix).toBe("Add 2 more chapter starts.");
    const sentences = [s(0, 0, 20), s(1, 20, 25), s(2, 25, 60)];
    const short = chapterCheck(
      [
        { title: "A", sentence_index: 0 },
        { title: "B", sentence_index: 1 },
        { title: "C", sentence_index: 2 },
      ],
      sentences,
      60,
    );
    expect(short.problems).toContain("One chapter is under 10 seconds.");
    expect(short.fix).toBe("Merge “B” with the next chapter.");
    expect(chapterCheck([], four, 100).fix).toContain("Make this a chapter start");
  });

  it("carries manual chapters by sentence text", () => {
    const prev = [s(0, 0, 5, "Hello."), s(1, 5, 9, "The fall began.")];
    const next = [s(0, 0, 4, "Hello."), s(1, 4, 6, "New line."), s(2, 6, 9, "The fall began.")];
    const out = carryManualChapters([{ title: "Intro", sentence_index: 0, source: "heading" }], [{ no: 2, title: "Fall", sentence_index: 1, t0: 5, source: "manual" }], prev, next);
    expect(out).toEqual([
      { title: "Intro", sentence_index: 0, source: "heading" },
      { title: "Fall", sentence_index: 2, source: "manual" },
    ]);
  });

  it("describes the match", () => {
    expect(matchLine(null).line).toBe("Not matched yet.");
    expect(matchLine(31).low).toBe(true);
    expect(matchLine(88).line).toBe("Matched 88% of words — good enough to time every sentence.");
  });
});

describe("cuts that are not on a pause (rule 17)", () => {
  const off = (i: number, extra: Partial<Sentence> = {}): Sentence => ({ ...s(i, i * 10, i * 10 + 10), ...extra });

  it("keeps the usual sentence when every cut is on a pause", () => {
    expect(pauseLine([off(0, { in_pause: true }), off(1, { in_pause: true }), off(2)])).toBe("Every cut lands on a pause in the voice.");
  });

  it("counts cuts the worker could not put on a pause", () => {
    const list = [off(0), off(1, { in_pause: false }), off(2, { in_pause: true }), off(3, { in_pause: false })];
    expect(list.filter(cutOffPause).map((x) => x.i)).toEqual([1, 3]);
    expect(pauseLine(list)).toBe("2 cuts are not on a pause yet.");
    expect(pauseLine(list.slice(0, 2))).toBe("1 cut is not on a pause yet.");
  });

  it("a cut moved by hand no longer counts, and the first sentence never does", () => {
    expect(cutOffPause(off(0, { in_pause: false }))).toBe(false);
    expect(cutOffPause(off(2, { in_pause: false, nudged: true }))).toBe(false);
    // Through effectiveSentences: a manual start marks the sentence as nudged.
    const eff = effectiveSentences([off(0), off(1, { in_pause: false }), off(2, { in_pause: false })], { "1": 12 });
    expect(eff.map(cutOffPause)).toEqual([false, false, true]);
    expect(pauseLine(eff)).toBe("1 cut is not on a pause yet.");
  });
});
