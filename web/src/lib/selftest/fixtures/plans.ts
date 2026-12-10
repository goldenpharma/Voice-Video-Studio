/**
 * Self-test canned scene plans (Phase 17), one per look, used in pretend mode instead of asking Claude.
 * One scene per paragraph; each scene starts in the pause before its paragraph, so every cut lands on a pause in the
 * voice (rule 17). The on-screen words come from the paragraph itself. Photos are the bundled test patterns (no real
 * product is shown, so rule 2 is not in play); AI pictures are painted by the worker's free mock in pretend mode.
 */
import { needsFor } from "@/lib/scenes/needs";
import type { SelftestLook } from "./scripts";

/** One paragraph of the voiceover with its measured times. */
export type ParagraphSlot = {
  chapterNo: number;
  /** Paragraph number inside its chapter, from 0. */
  inChapter: number;
  text: string;
  sentenceFrom: number;
  sentenceTo: number;
  t0: number;
  t1: number;
};

export type CannedScene = { kind: string; description: string; spec: Record<string, unknown> };

function words(text: string, n: number): string {
  const w = text.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
  return w.slice(0, n).join(" ") || "Next";
}

const DOODLE_SPRITES = ["signal", "tower", "phone", "clock", "gear", "lightbulb", "document", "globe"];

function doodle(p: ParagraphSlot, k: number): CannedScene {
  const short = words(p.text, 3);
  // A test photo in chapters 1 and 3 (second paragraph), so the photo step is tested in the quick suite too.
  if (p.inChapter === 1 && p.chapterNo % 2 === 1) return { kind: "photo_full", description: "Test photo with a slow push-in", spec: { photo_query: "abstract test pattern", move: "push_in" } };
  if (k % 3 === 1) return { kind: "text_card", description: `Big text: ${short}`, spec: { text: [{ text: short, role: "big", emphasis: "red" }] } };
  const sprite = DOODLE_SPRITES[k % DOODLE_SPRITES.length]!;
  if (k % 3 === 2) {
    const other = DOODLE_SPRITES[(k + 3) % DOODLE_SPRITES.length]!;
    return { kind: "doodle", description: `Two doodles: ${sprite} and ${other}`, spec: { layout: "two_up", items: [{ type: "sprite", name: sprite, slot: 0, anim: "draw" }, { type: "sprite", name: other, slot: 1, anim: "pop" }], sfx: [{ name: "pop", at: 0.3 }] } };
  }
  return { kind: "doodle", description: `${sprite} doodle with ${short}`, spec: { layout: "left_right", items: [{ type: "sprite", name: sprite, slot: 0, anim: "pop" }, { type: "text", text: short, slot: 1, emphasis: "blue" }], sfx: [{ name: "pop", at: 0.2 }] } };
}

function cards(p: ParagraphSlot): CannedScene {
  const short = words(p.text, 4);
  switch (p.inChapter) {
    case 0:
      return { kind: "title", description: `Title card: ${short}`, spec: { big: short, sub: "Same question, two runs" } };
    case 1:
      return { kind: "clip", description: "Run A's recording", spec: { side: "A", section: "Answer", title: "Run A" } };
    case 2:
      return { kind: "clip", description: "Run B's recording", spec: { side: "B", section: "Answer", title: "Run B" } };
    case 3:
      return { kind: "split", description: "Both runs side by side", spec: { a: { side: "A", section: "Answer" }, b: { side: "B", section: "Answer" }, top: short } };
    case 4:
      return { kind: "list", description: "What to watch for", spec: { title: short, items: ["Structure", "Drawings", "Key idea"] } };
    case 5:
      return { kind: "meter", description: "A meter filling to seventy percent", spec: { pct: 70, label: short } };
    default:
      return { kind: "prompt", description: "The question both runs were given", spec: { title: "The question", text: "Explain how a lighthouse lens throws its light so far." } };
  }
}

function maps(p: ParagraphSlot): CannedScene {
  const short = words(p.text, 4);
  if (p.inChapter === 0) return { kind: "map_route", description: "The route drawn from Venice to Alexandria", spec: { stops: [{ place: "Venice" }, { place: "Alexandria" }], view_from: "europe", view_to: "fit" } };
  if (p.inChapter === 1) return { kind: "map_region", description: p.chapterNo % 2 ? "Italy lights up" : "Egypt lights up", spec: { regions: [p.chapterNo % 2 ? "Italy" : "Egypt"], label: short, view_from: "europe", view_to: "fit" } };
  if (p.inChapter === 2 && p.chapterNo % 2 === 1) return { kind: "photo_full", description: "Test photo with a slow pan", spec: { photo_query: "abstract test pattern", move: "pan_left" } };
  if (p.inChapter % 2 === 0) return { kind: "date_card", description: `Date card: ${short}`, spec: { date: "Spring", label: short } };
  return { kind: "title_card", description: `Title: ${short}`, spec: { big: short, sub: "The long crossing" } };
}

function painted(p: ParagraphSlot, k: number): CannedScene {
  const short = words(p.text, 4);
  if (k % 2 === 1) return { kind: "text_card", description: `Big text: ${short}`, spec: { text: [{ text: short, role: "big" }] } };
  return { kind: "ai_picture", description: `Painted scene: ${short.toLowerCase()}`, spec: { style: "dusk-cinema", prompt: `a painted scene of a tall wooden pendulum clock in a quiet room, ${short.toLowerCase()}, warm light` } };
}

/** The scene for paragraph number `k` (counted over the whole video). */
export function cannedScene(look: SelftestLook, p: ParagraphSlot, k: number): CannedScene {
  if (look === "doodle") return doodle(p, k);
  if (look === "cards") return cards(p);
  if (look === "maps") return maps(p);
  return painted(p, k);
}

/**
 * The plan rows for `saveTestPlan`: scene k runs from the middle of the pause before its paragraph to the middle of
 * the next one (the first from 0:00, the last to the end of the voice).
 */
export function cannedPlan(look: SelftestLook, slots: ParagraphSlot[], pauses: [number, number][], duration: number): Record<string, unknown>[] {
  const cutAt = (t: number): number => {
    // The pause that ends at (or just after) the paragraph's first word.
    const p = pauses.filter(([a, b]) => b >= t - 0.6 && a <= t + 0.05).sort((x, y) => Math.abs(x[1] - t) - Math.abs(y[1] - t))[0];
    return p ? Math.round(((p[0] + p[1]) / 2) * 1000) / 1000 : t;
  };
  const starts = slots.map((s, k) => (k === 0 ? 0 : cutAt(s.t0)));
  return slots.map((s, k) => {
    const c = cannedScene(look, s, k);
    return {
      chapter_no: s.chapterNo,
      t0: starts[k],
      t1: k + 1 < slots.length ? starts[k + 1] : Math.round(duration * 1000) / 1000,
      sentence_from: s.sentenceFrom,
      sentence_to: s.sentenceTo,
      kind: c.kind,
      description: c.description,
      spec: c.spec,
      needs: needsFor(c.kind, c.spec),
      prompt: c.kind === "ai_picture" ? String(c.spec.prompt ?? "") : null,
    };
  });
}
