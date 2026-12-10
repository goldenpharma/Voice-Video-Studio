import { describe, expect, it } from "vitest";
import { buildSummary, countPlan, groupChapters, needsReapproval, MAX_SUMMARY_LINES, type SummaryInput, type SummaryScene } from "@/lib/scenes/summary";
import { needsFor } from "@/lib/scenes/needs";
import { checkSceneLine } from "@/lib/scenes/ui";

/** A plan with `chapters` chapters of `per` scenes of 4 s each, cuts inside pauses. */
function plan(chapters: number, per = 5, extra: Partial<SummaryInput> = {}): SummaryInput {
  const scenes: SummaryScene[] = [];
  const pauses: [number, number][] = [];
  let t = 0;
  let idx = 1;
  for (let c = 1; c <= chapters; c++) {
    for (let k = 0; k < per; k++) {
      const kind = k % 3 === 0 ? "photo_full" : "doodle";
      const spec: Record<string, unknown> = k % 3 === 1 ? { sfx: [{ name: "whoosh", at: 0 }] } : {};
      scenes.push({ idx: idx++, chapter_no: c, t0: t, t1: t + 4, kind, spec, needs: needsFor(kind, spec) });
      pauses.push([t + 3.8, t + 4.1]);
      t += 4;
    }
  }
  return {
    scenes,
    chapters: Array.from({ length: chapters }, (_, i) => ({ no: i + 1, title: `Chapter title ${i + 1}`, t0: i * per * 4 })),
    look: "doodle",
    characterStyle: "stick",
    musicOn: false,
    duration: t,
    pauses,
    usdInrRate: 95,
    ...extra,
  };
}

describe("scene plan summary (STOP 1)", () => {
  it.each([3, 9, 20])("never goes over 10 lines with %i chapters", (n) => {
    const { lines } = buildSummary(plan(n));
    expect(lines.length).toBeLessThanOrEqual(MAX_SUMMARY_LINES);
    const chapterLines = lines.filter((l) => l.startsWith("Ch "));
    expect(chapterLines.length).toBe(Math.min(n, 4));
    // Every chapter is covered by exactly one line.
    const counted = chapterLines.reduce((sum, l) => sum + Number(/: (\d+) scenes?/.exec(l)?.[1] ?? 0), 0);
    expect(counted).toBe(n * 5);
  });

  it("keeps the fixed order and plain words", () => {
    const { lines } = buildSummary(plan(3, 5, { scenes: [...plan(3).scenes.slice(0, 14), { idx: 15, chapter_no: 3, t0: 56, t1: 60, kind: "ai_clip", spec: { prompt: "x", seconds: 4 }, needs: ["ai"] }] }));
    expect(lines[0]).toBe("15 scenes for 1:00 — about one every 4 seconds.");
    expect(lines[1]).toBe("Look: Whiteboard doodle with stick figures.");
    expect(lines[2]).toMatch(/^Ch 1 “Chapter title 1”: 5 scenes, mostly doodles and photos\.$/);
    expect(lines[5]).toBe("6 scenes use real photos (6 still to find).");
    expect(lines[6]).toBe("1 AI clip (about ₹29) · 0 AI pictures.");
    expect(lines[7]).toBe("Sound: whooshes on 5 scenes. Music: off.");
    expect(lines[8]).toBe("Longest scene 4 s. Every change lands on a pause.");
  });

  it("leaves out lines that do not apply and names cuts off a pause", () => {
    const p = plan(2, 2, { look: "cards", musicOn: true, pauses: [] });
    p.scenes = p.scenes.map((s) => ({ ...s, kind: "title", spec: {}, needs: [] }));
    const { lines } = buildSummary(p);
    expect(lines).toContain("Look: Comparison cards.");
    expect(lines.some((l) => l.includes("real photos"))).toBe(false);
    expect(lines.some((l) => l.includes("AI clip"))).toBe(false);
    expect(lines).toContain("Sound: voice only. Music: on, quiet under the voice.");
    expect(lines[lines.length - 1]).toBe("Longest scene 4 s. 3 changes off a pause.");
  });

  it("groups chapters into at most four runs of neighbours", () => {
    const g = groupChapters(Array.from({ length: 9 }, (_, i) => i + 1));
    expect(g.length).toBe(4);
    expect(g.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("counts photos still to find and photo cards inside doodles", () => {
    const c = countPlan(
      [
        { idx: 1, chapter_no: 1, t0: 0, t1: 3, kind: "doodle", spec: { items: [{ type: "photo_card", name: "nokia" }] }, needs: ["photo"] },
        { idx: 2, chapter_no: 1, t0: 3, t1: 6, kind: "photo_full", spec: {}, needs: [] },
      ],
      { duration: 6, pauses: [[2.9, 3.1]], look: "doodle", chapters: [] },
    );
    expect(c).toMatchObject({ scenes: 2, photos: 2, photos_missing: 1, off_pause: 0, longest: 3 });
  });
});

describe("re-approval rule (A7.4)", () => {
  const base = countPlan(plan(3).scenes, { duration: 60, pauses: plan(3).pauses, look: "doodle", chapters: [] });

  it("does not ask again for small edits", () => {
    expect(needsReapproval(base, { ...base, sfx: base.sfx }, "doodle").again).toBe(false);
    const big = { ...base, scenes: 100 };
    expect(needsReapproval({ ...base, scenes: 95 }, big, "doodle").again).toBe(false);
  });

  it("asks again when a number moves by more than 10%", () => {
    expect(needsReapproval({ ...base, scenes: 100 }, { ...base, scenes: 111 }, "doodle")).toEqual({ again: true, why: "The number of scenes changed from 100 to 111." });
    expect(needsReapproval(base, { ...base, ai_clips: 1 }, "doodle").again).toBe(true);
  });

  it("asks again when the look changes", () => {
    expect(needsReapproval(base, { ...base, look: "cards" }, "doodle")).toEqual({ again: true, why: "The look changed." });
  });

  it("never asks before a first approval", () => {
    expect(needsReapproval(null, base, null).again).toBe(false);
  });
});

describe("check scene numbers on phones (tidy-up item 2)", () => {
  it("writes the scene numbers out unless the text already names them", () => {
    expect(checkSceneLine({ level: "red", text: "2 scenes longer than 12 s", scenes: [3, 7] })).toBe(" (scenes 3, 7)");
    expect(checkSceneLine({ level: "red", text: "1 cut off a pause", scenes: [4] })).toBe(" (scene 4)");
    expect(checkSceneLine({ level: "red", text: "x", scenes: [1, 2, 3, 4, 5, 6, 7] })).toBe(" (scenes 1, 2, 3, 4, 5, 6…)");
    expect(checkSceneLine({ level: "red", text: "Gap before scene 3.", scenes: [3] })).toBe("");
    expect(checkSceneLine({ level: "ok", text: "0 scenes longer than 12 s", scenes: [] })).toBe("");
  });
});
