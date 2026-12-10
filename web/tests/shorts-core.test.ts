import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LEAD,
  TAIL,
  endPoints,
  lengthPill,
  lengthState,
  linesFor,
  parseTime,
  rangeLine,
  readLook,
  sentencesFromWords,
  shortTitle,
  snapEnd,
  snapStart,
  snapWindow,
  startPoints,
  stepPoint,
} from "@/lib/shorts-core";

const root = path.resolve(__dirname, "../..");
const vectors = JSON.parse(readFileSync(path.join(root, "shared/shorts-vectors.json"), "utf8")) as {
  lead: number;
  tail: number;
  cases: { name: string; pauses: [number, number][]; duration: number; starts: number[]; ends: number[]; snap_start: [number, number][]; snap_end: [number, number][] }[];
};

describe("cut points match the worker (shared vectors)", () => {
  it("same lead and tail", () => {
    expect(LEAD).toBe(vectors.lead);
    expect(TAIL).toBe(vectors.tail);
  });
  for (const c of vectors.cases) {
    it(c.name, () => {
      expect(startPoints(c.pauses, c.duration)).toEqual(c.starts);
      expect(endPoints(c.pauses, c.duration)).toEqual(c.ends);
      for (const [t, want] of c.snap_start) expect(snapStart(t, c.pauses, c.duration)).toBe(want);
      for (const [t, want] of c.snap_end) expect(snapEnd(t, c.pauses, c.duration)).toBe(want);
    });
  }
});

describe("moment rules", () => {
  it("length: 30–60 ok, 15–30 amber, outside 15–60 cannot be made", () => {
    expect(lengthState(42)).toBe("ok");
    expect(lengthState(60)).toBe("ok");
    expect(lengthState(20)).toBe("amber");
    expect(lengthState(15)).toBe("amber");
    expect(lengthState(14)).toBe("bad");
    expect(lengthState(61)).toBe("bad");
  });

  it("the length pill says which way it is wrong", () => {
    expect(lengthPill(42)).toBeNull();
    expect(lengthPill(20)).toBe("Under 30 s");
    expect(lengthPill(61)).toBe("Over 60 s");
    expect(lengthPill(14)).toBe("Under 15 s");
  });

  it("range line", () => {
    expect(rangeLine(192, 234)).toBe("3:12–3:54 · 42 s");
  });

  it("title is the first sentence shortened to 60 characters at a word", () => {
    expect(shortTitle("Why did this phone fail?")).toBe("Why did this phone fail?");
    const long = shortTitle("In two thousand and seven the company sold more phones than anyone else on the planet.");
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/ …$/);
  });

  it("parses typed times", () => {
    expect(parseTime("1:05")).toBe(65);
    expect(parseTime("65")).toBe(65);
    expect(parseTime("1:05.5")).toBe(65.5);
    expect(parseTime("1:75")).toBeNull();
    expect(parseTime("abc")).toBeNull();
  });

  it("a typed moment snaps onto pauses and must be 15–60 s", () => {
    const pauses: [number, number][] = [[9.8, 10.6], [49.6, 50.4], [90, 91]];
    const ok = snapWindow(10, 50, pauses, 120);
    expect(ok).toEqual({ ok: true, t0: 10.35, t1: 49.9 });
    const tooLong = snapWindow(10, 91, pauses, 120);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error).toMatch(/15 to 60 seconds/);
    expect(snapWindow(50, 10, pauses, 120).ok).toBe(false);
  });

  it("arrow steps move to the next allowed point", () => {
    const pts = [0, 10.35, 50.15, 90.75];
    expect(stepPoint(10.35, pts, 1)).toBe(50.15);
    expect(stepPoint(10.35, pts, -1)).toBe(0);
    expect(stepPoint(90.75, pts, 1)).toBeNull();
  });

  it("sentences from words split at full stops and long pauses", () => {
    const words = [
      { w: "Hello", s: 0, e: 0.4 },
      { w: "there.", s: 0.5, e: 0.9 },
      { w: "Next", s: 1.2, e: 1.5 },
      { w: "bit", s: 1.6, e: 1.9 },
      { w: "after", s: 4, e: 4.3 },
    ];
    const s = sentencesFromWords(words, [[1.9, 4]]);
    expect(s.map((x) => x.text)).toEqual(["Hello there.", "Next bit", "after"]);
    expect(linesFor(s, 1, 5)).toEqual({ first: "Next bit", last: "after" });
  });

  it("look defaults: Fit, size L, channel name on", () => {
    expect(readLook(null, "style-1")).toEqual({ framing: "fit", styleId: "style-1", size: "L", showChannelName: true });
    expect(readLook(null, null, "recording").framing).toBe("fill");
    expect(readLook(null, null, "maps").framing).toBe("fit");
    expect(readLook({ framing: "fill", showChannelName: false, size: "M", styleId: "x" }, "style-1")).toEqual({ framing: "fill", styleId: "x", size: "M", showChannelName: false });
  });
});
