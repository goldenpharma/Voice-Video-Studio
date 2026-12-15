import { describe, expect, it } from "vitest";
import { bytesLine, nearPairs, readImageSize, sizeLine, thumbProblem, thumbsReady, thumbExt, wordsWarning } from "@/lib/upload/thumbs";
import { alteredFor, canContinue, packSections, sectionsDoneCount, stepPasses, type PackState } from "@/lib/upload/pack-core";

function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return b;
}

function jpeg(w: number, h: number): Uint8Array {
  // SOI, an APP0 segment of 16 bytes, then SOF0 with height and width.
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof]);
}

describe("thumbnails (rule 13)", () => {
  it("reads the real size from a PNG and a JPEG header", () => {
    expect(readImageSize(png(1280, 720))).toEqual({ width: 1280, height: 720, format: "png" });
    expect(readImageSize(jpeg(1024, 576))).toEqual({ width: 1024, height: 576, format: "jpeg" });
    expect(readImageSize(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("accepts only exactly 1280 × 720 and names the real size", () => {
    expect(sizeLine({ width: 1280, height: 720 })).toEqual({ ok: true, text: "1280 × 720 — correct" });
    expect(sizeLine({ width: 1024, height: 576 }).text).toBe("1024 × 576 — must be exactly 1280 × 720");
    expect(thumbProblem({ width: 1280, height: 720, bytes: 300_000, format: "png" })).toBeNull();
    expect(thumbProblem({ width: 1280, height: 720, bytes: 300_000, format: "webp" })).toBe("Upload a JPG or PNG picture.");
  });

  it("refuses files over YouTube's 2 MB limit", () => {
    const b = bytesLine(Math.round(2.4 * 1024 * 1024));
    expect(b.ok).toBe(false);
    expect(b.text).toBe("Too big for YouTube (2.4 MB). Save it as JPG and upload again.");
    expect(thumbExt("x.JPEG")).toBe("jpg");
    expect(thumbExt("x.gif")).toBeNull();
  });

  it("warns when two thumbnails are nearly the same picture, and about long words on a thumbnail", () => {
    expect(nearPairs([{ slot: "A", phash: "ffffffffffffffff" }, { slot: "B", phash: "fffffffffffffff0" }, { slot: "C", phash: "0000000000000000" }])).toEqual([
      "A and B look almost the same. A/B tests need clearly different pictures.",
    ]);
    expect(wordsWarning("one two three four five six")).toBeNull();
    expect(wordsWarning("one two three four five six seven")).toBe("More than about six words is hard to read at this size.");
  });

  it("step 8 needs A plus both ticks; B and C are only recommended", () => {
    const ticks = { spelling: true, readable: true };
    const onlyA = thumbsReady([{ slot: "A", ok: true, gone: false }], ticks);
    expect(onlyA.ok).toBe(true);
    expect(onlyA.notes).toEqual(["Add B and C for the A/B test."]);
    expect(thumbsReady([{ slot: "A", ok: true, gone: false }], { spelling: false, readable: true }).ok).toBe(false);
    expect(thumbsReady([{ slot: "A", ok: true, gone: true }], ticks).problems[0]).toBe("Thumbnail A was deleted by the 10-day cleanup. Upload it again.");
    expect(thumbsReady([{ slot: "A", ok: false, gone: false }], ticks).ok).toBe(false);
  });
});

describe("altered content (rule 10, A15.5)", () => {
  const base = { voiceSource: null, narrationMarkedAi: false, usesAi: false, ownerValue: null } as const;
  it("English channels are always Yes and cannot be switched", () => {
    expect(alteredFor("yes", base)).toMatchObject({ value: true, text: "Yes", switchable: false });
  });
  it("Tamil channels: Yes if the narration is AI, otherwise No; the owner can override", () => {
    expect(alteredFor("if_ai_narration", { ...base, voiceSource: "take" })).toMatchObject({ value: true, text: "Yes — narration is AI", auto: true });
    expect(alteredFor("if_ai_narration", { ...base, voiceSource: "upload" })).toMatchObject({ value: false, text: "No — narration is a real recording" });
    expect(alteredFor("if_ai_narration", { ...base, voiceSource: "upload", narrationMarkedAi: true }).value).toBe(true);
    expect(alteredFor("if_ai_narration", { ...base, voiceSource: "upload", usesAi: true }).value).toBe(true);
    expect(alteredFor("if_ai_narration", { ...base, voiceSource: "take", ownerValue: false })).toMatchObject({ value: false, auto: false });
  });
});

describe("pack sections and steps 8–10", () => {
  const good: PackState = {
    thumbs: [{ slot: "A", ok: true, gone: false }],
    ticks: { spelling: true, readable: true },
    titles: [
      { slot: "A", title: "Why the Nokia N-Gage Failed So Badly" },
      { slot: "B", title: "The Phone That Tried to Be a Game Console" },
      { slot: "C", title: "Taco Phone: Inside a Famous Flop" },
    ],
    preferred: "A",
    titleRules: { maxChars: 90, mustInclude: [] },
    hook: "Nokia bet big on gaming.\nIt did not go well.",
    cta: "Watch the next one.",
    subscribeLine: "Subscribe for more.",
    chapters: [
      { title: "Intro", t0: 0, seconds: 30 },
      { title: "Launch", t0: 30, seconds: 40 },
      { title: "End", t0: 70, seconds: 20 },
    ],
    missingCredits: 0,
    description: "Nokia bet big.\n\n0:00 Intro\n0:30 Launch\n1:10 End",
    tags: ["nokia", "n-gage", "phones", "dead phones", "gaming", "history", "tech", "flop"],
    pinned: "Did you own one?",
    transcript: "Words.",
  };

  it("a full pack ticks every section and steps 8, 9 and 10", () => {
    const s = packSections(good);
    expect(sectionsDoneCount(s)).toBe(7);
    expect(stepPasses(s)).toEqual({ 8: true, 9: true, 10: true });
  });

  it("step 10 needs description, tags and pinned comment; chapters and credits are checked", () => {
    const s = packSections({ ...good, tags: good.tags.slice(0, 5), chapters: null, missingCredits: 2 });
    expect(s.tags.done).toBe(false);
    expect(s.description.problems).toContain("Mark chapter starts in Script → Timings first.");
    expect(s.description.problems.some((p) => p.includes("2 photos have no credit line"))).toBe(true);
    expect(stepPasses(s)[10]).toBe(false);
    const short = packSections({ ...good, chapters: [{ title: "Intro", t0: 0, seconds: 5 }, ...good.chapters!.slice(1)] });
    expect(short.description.done).toBe(false);
  });

  it("step 9 needs a preferred title", () => {
    expect(stepPasses(packSections({ ...good, preferred: null }))[9]).toBe(false);
  });

  it("Continue to scheduling opens when steps 7–10 are done or skipped", () => {
    expect(canContinue({ 7: "done", 8: "done", 9: "done", 10: "skipped" })).toBe(true);
    expect(canContinue({ 7: "done", 8: "done", 9: "todo", 10: "done" })).toBe(false);
  });
});
