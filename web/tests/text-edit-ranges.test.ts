import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRange, cutMask, keepRanges, mapTime, markFillers, nextKept, normaliseRanges, removeRange, retimePlan, type FillerDef, type TextPause } from "@/lib/text-edit-ranges";
import fillers from "@/lib/shared/fillers.json";

// Phase 13 task 3 — the same keep ranges as the worker's copy (shared/edit-vectors.json).
const V = JSON.parse(readFileSync(path.resolve(__dirname, "../../shared/edit-vectors.json"), "utf8")) as {
  words: { w: string; s: number; e: number }[];
  pauses: TextPause[];
  duration: number;
  cases: { name: string; state: Record<string, unknown>; expect: unknown }[];
  fillers: { words: { w: string; s: number; e: number }[]; expect: { i: number; f: string; fn: number }[] };
};

describe("keep ranges (shared cases)", () => {
  for (const c of V.cases) {
    it(c.name, () => {
      expect(keepRanges({ words: V.words, pauses: V.pauses, duration: V.duration, state: c.state })).toEqual(c.expect);
    });
  }

  it("marks the same filler words", () => {
    const marked = markFillers(V.fillers.words, (fillers.languages as Record<string, FillerDef[]>)["en-US"]!);
    expect(marked.flatMap((m, i) => (m.f ? [{ i, f: m.f, fn: m.fn }] : []))).toEqual(V.fillers.expect);
  });
});

describe("range helpers and live skipping", () => {
  it("adds, removes and masks word ranges", () => {
    expect(normaliseRanges([[5, 3], [6, 8], [20, 30]], 10)).toEqual([[3, 8]]);
    let r = addRange([], [2, 4], 10);
    r = addRange(r, [7, 8], 10);
    expect(removeRange(r, [3, 7], 10)).toEqual([[2, 2], [8, 8]]);
    expect(Array.from(cutMask([[1, 2]], 4))).toEqual([0, 1, 1, 0]);
  });

  it("skips over a cut while playing and maps times", () => {
    const k = keepRanges({ words: V.words, pauses: V.pauses, duration: V.duration, state: { cut: [[1, 1]] } });
    expect(nextKept(k.segments, 1.1)).toBe(1.4);
    expect(nextKept(k.segments, 0.3)).toBe(0.3);
    expect(nextKept(k.segments, 8.99)).toBeNull();
    expect(mapTime(k.segments, 1.1)).toBeNull();
    expect(mapTime(k.segments, 2)).toBeCloseTo(1.55, 3);
  });

  it("plans the picture under a re-voiced line", () => {
    expect(retimePlan(2, 2.4).mode).toBe("stretch");
    expect(retimePlan(2, 3).mode).toBe("hold");
    expect(retimePlan(2, 1.2).mode).toBe("trim");
  });
});
