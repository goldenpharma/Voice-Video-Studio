import { describe, expect, it } from "vitest";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { FIXTURES, SELFTEST_LOOKS, chaptersFor, scriptText, spokenText, wordCount, estimatedSeconds } from "@/lib/selftest/fixtures/scripts";
import { cannedPlan, type ParagraphSlot } from "@/lib/selftest/fixtures/plans";
import { validateSpec, sceneSeconds } from "@/lib/scenes/schema";
import { checkHook, checkTags } from "@/lib/upload/description";

const FILES = path.resolve(__dirname, "../src/lib/selftest/fixtures/files");

/** Paragraph times as the mock voice makes them: 0.3 s a word, 0.6 s between paragraphs. */
function slotsFor(look: (typeof SELFTEST_LOOKS)[number], size: "full" | "quick") {
  const slots: ParagraphSlot[] = [];
  const pauses: [number, number][] = [];
  let t = 0.1;
  let sentence = 0;
  chaptersFor(FIXTURES[look], size).forEach((c, ci) =>
    c.paragraphs.forEach((p, pi) => {
      const len = wordCount(p) * 0.3;
      const n = p.split(/(?<=[.!?])\s+/).length;
      slots.push({ chapterNo: ci + 1, inChapter: pi, text: p, sentenceFrom: sentence, sentenceTo: sentence + n - 1, t0: t, t1: t + len });
      sentence += n;
      pauses.push([t + len, t + len + 0.6]);
      t += len + 0.6;
    }),
  );
  return { slots, pauses, duration: t };
}

describe("self-test fixtures", () => {
  it.each(SELFTEST_LOOKS)("%s: four chapters of short paragraphs, no digits, about 2½ minutes with a real voice", (look) => {
    const f = FIXTURES[look];
    expect(f.chapters).toHaveLength(4);
    for (const c of f.chapters) {
      expect(c.paragraphs.length).toBeGreaterThanOrEqual(7);
      for (const p of c.paragraphs) {
        expect(wordCount(p), p).toBeGreaterThanOrEqual(12);
        expect(wordCount(p), p).toBeLessThanOrEqual(17);
        expect(p).not.toMatch(/\d/);
      }
    }
    expect(estimatedSeconds(f, "full")).toBeGreaterThanOrEqual(140);
    expect(estimatedSeconds(f, "full")).toBeLessThanOrEqual(200);
    expect(scriptText(f, "quick").match(/^# /gm)).toHaveLength(4);
    expect(spokenText(f, "quick")).not.toContain("#");
    for (const fact of f.facts) expect(scriptText(f, "full")).toContain(fact.line);
    expect(f.facts).toHaveLength(2);
    expect(checkHook(f.hook).ok).toBe(true);
    expect(checkTags(f.tags).ok).toBe(true);
    expect(new Set(f.titles).size).toBe(3);
  });

  it.each(SELFTEST_LOOKS)("%s: the canned plan is valid for the look, cuts on pauses and keeps scene lengths", (look) => {
    for (const size of ["quick", "full"] as const) {
      const { slots, pauses, duration } = slotsFor(look, size);
      const plan = cannedPlan(look, slots, pauses, duration);
      expect(plan).toHaveLength(slots.length);
      const { min, max } = sceneSeconds(look);
      plan.forEach((s, k) => {
        expect(validateSpec(look, String(s.kind), s.spec), `${look} ${s.kind}`).toBeNull();
        const len = Number(s.t1) - Number(s.t0);
        expect(len).toBeGreaterThanOrEqual(min);
        expect(len).toBeLessThanOrEqual(max);
        if (k > 0) expect(pauses.some(([a, b]) => Number(s.t0) >= a && Number(s.t0) <= b)).toBe(true);
        expect(JSON.stringify(s)).not.toMatch(/ai[\s-]*(illustration|generated)/i);
      });
      expect(plan[0]!.t0).toBe(0);
    }
  });

  it("the comparison look uses both bundled recordings; doodle and maps use the test photos; painted paints", () => {
    const kinds = (look: (typeof SELFTEST_LOOKS)[number]) => {
      const { slots, pauses, duration } = slotsFor(look, "quick");
      return cannedPlan(look, slots, pauses, duration).map((s) => s.kind);
    };
    expect(kinds("cards")).toEqual(expect.arrayContaining(["title", "clip"]));
    expect(kinds("doodle")).toContain("photo_full");
    expect(kinds("maps")).toEqual(expect.arrayContaining(["map_route", "map_region", "photo_full"]));
    expect(kinds("painted")).toContain("ai_picture");
    expect(FIXTURES.cards.sides?.map((s) => s.slot)).toEqual(["A", "B"]);
  });

  it("bundled files exist and stay small", () => {
    for (const f of ["photo-1.jpg", "photo-2.jpg", "thumb-A.png", "thumb-B.png", "thumb-C.png", "side-a.mp4", "side-b.mp4"]) {
      const p = path.join(FILES, f);
      expect(existsSync(p), f).toBe(true);
      expect(statSync(p).size).toBeLessThan(2 * 1024 * 1024);
    }
  });
});
