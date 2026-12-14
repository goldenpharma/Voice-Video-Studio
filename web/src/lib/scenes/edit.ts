/**
 * Scene list edits without any wiring (Phase 7): split at a pause, merge with the next scene, add a scene by hand,
 * a plain hand-made plan (one text scene per sentence), and the chapters sent to the planner. Pure; used by the
 * server and by tests. Every new start is a cut point of a pause (rule 17), so edits never move a cut off a pause.
 */
import { CHARS_PER_TOKEN } from "@/lib/claude-core";
import { cutPoints } from "@/lib/timings-core";
import { needsFor } from "@/lib/scenes/needs";
import type { Look } from "@/lib/scenes/schema";

export type EditScene = {
  id?: string;
  idx: number;
  chapter_no: number;
  t0: number;
  t1: number;
  sentence_from: number;
  sentence_to: number;
  kind: string;
  description: string;
  spec: Record<string, unknown>;
  needs: string[];
  prompt: string | null;
  asset_ids?: string[];
  style_slug?: string | null;
};

export type TimedSentence = { i: number; text: string; t0: number; t1: number };
export type PlanChapter = { no: number; title: string; t0: number; t1: number; sentences: TimedSentence[] };

/** A split leaves at least this much on each side. */
export const MIN_PART_SECONDS = 0.5;

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** The plain text kind of each look (hand-added scenes and fallbacks). */
export function textKind(look: Look): { kind: string; spec: (words: string) => Record<string, unknown> } {
  const short = (w: string) => w.split(/\s+/).filter(Boolean).slice(0, 8).join(" ").slice(0, 80) || "…";
  if (look === "cards") return { kind: "title", spec: (w) => ({ big: short(w) }) };
  if (look === "maps") return { kind: "title_card", spec: (w) => ({ big: short(w) }) };
  return { kind: "text_card", spec: (w) => ({ text: [{ text: short(w), role: "big" }] }) };
}

/** Sentence numbers spoken in [t0, t1). */
export function sentenceRange(sentences: TimedSentence[], t0: number, t1: number): { from: number; to: number } {
  const sorted = [...sentences].sort((a, b) => a.t0 - b.t0);
  let from = sorted[0]?.i ?? 0;
  let to = from;
  for (const s of sorted) {
    if (s.t0 <= t0 + 0.05) from = s.i;
    if (s.t0 < t1 - 0.05) to = s.i;
  }
  return { from, to: Math.max(from, to) };
}

/** The words spoken in a scene (from its sentence numbers). */
export function wordsFor(sentences: TimedSentence[], from: number, to: number): string {
  return sentences
    .filter((s) => s.i >= from && s.i <= to)
    .map((s) => s.text)
    .join(" ");
}

/** Places a scene may be cut: the cut point of every pause strictly inside it, nearest the target first. */
export function cutsInside(scene: Pick<EditScene, "t0" | "t1">, pauses: [number, number][], near?: number): number[] {
  const inside = cutPoints(pauses).filter((c) => c > scene.t0 + MIN_PART_SECONDS && c < scene.t1 - MIN_PART_SECONDS);
  const target = near ?? (scene.t0 + scene.t1) / 2;
  return inside.sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
}

function renumber(scenes: EditScene[]): EditScene[] {
  return [...scenes].sort((a, b) => a.t0 - b.t0).map((s, k) => ({ ...s, idx: k + 1 }));
}

export type EditResult = { ok: true; scenes: EditScene[]; message: string } | { ok: false; error: string };

/** Splits a scene at the pause nearest `near` (default: its middle). The second part copies the first. */
export function splitScene(scenes: EditScene[], idx: number, pauses: [number, number][], sentences: TimedSentence[], near?: number, second?: Pick<EditScene, "kind" | "spec" | "description">): EditResult {
  const s = scenes.find((x) => x.idx === idx);
  if (!s) return { ok: false, error: "That scene is not here." };
  const cut = cutsInside(s, pauses, near)[0];
  if (cut === undefined) return { ok: false, error: "There is no pause inside this scene to cut at." };
  const a = sentenceRange(sentences, s.t0, cut);
  const b = sentenceRange(sentences, cut, s.t1);
  const first: EditScene = { ...s, t1: r3(cut), sentence_from: a.from, sentence_to: a.to };
  const rest: EditScene = {
    ...s,
    id: undefined,
    t0: r3(cut),
    sentence_from: b.from,
    sentence_to: b.to,
    asset_ids: [],
    ...(second ? { kind: second.kind, spec: second.spec, description: second.description, prompt: null, needs: needsFor(second.kind, second.spec) } : {}),
  };
  const out = renumber([...scenes.filter((x) => x.idx !== idx), first, rest]);
  return { ok: true, scenes: out, message: `Scene ${idx} split at ${cut.toFixed(2)} s.` };
}

/** Joins a scene with the one after it; the first keeps its look and the time runs to the end of the second. */
export function mergeWithNext(scenes: EditScene[], idx: number): EditResult {
  const sorted = renumber(scenes);
  const k = sorted.findIndex((x) => x.idx === idx);
  if (k < 0) return { ok: false, error: "That scene is not here." };
  const next = sorted[k + 1];
  if (!next) return { ok: false, error: "This is the last scene. There is nothing after it to merge with." };
  const s = sorted[k]!;
  const merged: EditScene = { ...s, t1: next.t1, sentence_to: Math.max(s.sentence_to, next.sentence_to), chapter_no: s.chapter_no };
  const out = renumber([...sorted.slice(0, k), merged, ...sorted.slice(k + 2)]);
  return { ok: true, scenes: out, message: `Scenes ${idx} and ${idx + 1} merged.` };
}

/** Adds a plain text scene at the pause nearest `at` seconds, inside the scene playing then. */
export function addSceneAt(scenes: EditScene[], at: number, look: Look, pauses: [number, number][], sentences: TimedSentence[]): EditResult {
  const host = [...scenes].sort((a, b) => a.t0 - b.t0).find((s) => at >= s.t0 && at < s.t1) ?? scenes[scenes.length - 1];
  if (!host) return { ok: false, error: "Plan the scenes first, or press 'Start by hand'." };
  const tk = textKind(look);
  const cut = cutsInside(host, pauses, at)[0];
  if (cut === undefined) return { ok: false, error: "There is no pause near that time to start a scene at." };
  const range = sentenceRange(sentences, cut, host.t1);
  const r = splitScene(scenes, host.idx, pauses, sentences, at, { kind: tk.kind, spec: tk.spec(wordsFor(sentences, range.from, range.to)), description: "Added by hand — choose what to show." });
  return r.ok ? { ...r, message: `New scene added at ${cut.toFixed(2)} s.` } : r;
}

/** A plain plan made by hand: one text scene per sentence, cut where each sentence starts. */
export function handPlan(chapters: PlanChapter[], look: Look, duration: number): EditScene[] {
  const tk = textKind(look);
  const out: EditScene[] = [];
  const all = chapters.flatMap((c) => c.sentences.map((s) => ({ ...s, chapter_no: c.no }))).sort((a, b) => a.t0 - b.t0);
  all.forEach((s, k) => {
    const t0 = k === 0 ? 0 : s.t0;
    const t1 = all[k + 1]?.t0 ?? duration;
    if (t1 - t0 <= 0) return;
    const spec = tk.spec(s.text);
    out.push({ idx: 0, chapter_no: s.chapter_no, t0: r3(t0), t1: r3(t1), sentence_from: s.i, sentence_to: s.i, kind: tk.kind, description: "Added by hand — choose what to show.", spec, needs: needsFor(tk.kind, spec), prompt: null });
  });
  return renumber(out);
}

/** Chapters with their timed sentences, as the planner gets them. */
export function planChapters(chapters: { no?: number; title: string; sentence_index: number }[], sentences: TimedSentence[], duration: number, fallbackTitle: string): PlanChapter[] {
  const sorted = [...sentences].sort((a, b) => a.t0 - b.t0);
  const marks = [...chapters].filter((c) => sorted.some((s) => s.i === c.sentence_index)).sort((a, b) => a.sentence_index - b.sentence_index);
  if (!marks.length || marks[0]!.sentence_index !== (sorted[0]?.i ?? 0)) marks.unshift({ title: fallbackTitle, sentence_index: sorted[0]?.i ?? 0 });
  return marks.map((c, k) => {
    const next = marks[k + 1];
    const own = sorted.filter((s) => s.i >= c.sentence_index && (!next || s.i < next.sentence_index));
    const t0 = k === 0 ? 0 : (own[0]?.t0 ?? 0);
    const t1 = next ? (sorted.find((s) => s.i === next.sentence_index)?.t0 ?? duration) : duration;
    return { no: k + 1, title: c.title, t0: r3(t0), t1: r3(t1), sentences: own.map((s) => ({ i: s.i, text: s.text, t0: r3(s.t0), t1: r3(s.t1) })) };
  });
}

/** Fix 23: the worker plans a long chapter in even parts of at most 20 sentences (one Claude answer each). */
export const PART_SENTENCES = 20;

/** The sizes of the parts a chapter of this many sentences is planned in (same rule as the worker). */
export function partSizes(sentences: number): number[] {
  if (sentences <= PART_SENTENCES) return [Math.max(0, sentences)];
  const count = Math.ceil(sentences / PART_SENTENCES);
  const per = Math.ceil(sentences / count);
  const out: number[] = [];
  for (let left = sentences; left > 0; left -= per) out.push(Math.min(per, left));
  return out;
}

/** Output room for one answer: about 350 tokens a sentence, between 3,000 and 16,000 (same rule as the worker). */
export function partTokens(sentences: number): number {
  return Math.max(3000, Math.min(16000, 1500 + 350 * Math.max(0, sentences)));
}

/** The output limit sent for a chapter: room for its largest part. */
export function chapterMaxTokens(sentences: number): number {
  return Math.max(...partSizes(sentences).map(partTokens));
}

/** What an answer really uses: about 190 tokens a sentence plus 300 (the LG video's chapter 1: 25 sentences, about 4,800). */
export function expectedAnswerTokens(sentences: number): number {
  return 300 + 190 * Math.max(0, sentences);
}

export const PLAN_PROMPT_CHARS = 9500;
export const REDO_PROMPT_CHARS = 7600;
export const REDO_MAX_TOKENS = 1500;

/**
 * Cost estimate inputs for planning these chapters. Each part of a chapter is one Claude call, and a part often
 * needs a repair round (the answer does not fit its kinds' shape): the prompt goes again with the first answer. So
 * the quote counts the prompt twice plus half an answer as input, and one and a half answers as output, using what
 * an answer really uses (not the limit, which leaves room on purpose). Checked on 11/12/2026 against a real
 * one-chapter plan (13,306 tokens in, 8,214 out) and on 14/12/2026 (25 sentences: 13,689 in, 9,556 out).
 */
export function planEstimate(chapters: PlanChapter[], extraChars = 0): { promptChars: number; maxTokens: number; perChapter: number } {
  const parts = chapters.flatMap((c) => partSizes(c.sentences.length));
  const perChapter = Math.max(...parts.map(partTokens));
  const text = chapters.reduce((n, c) => n + c.sentences.reduce((m, s) => m + s.text.length + 30, 0), 0);
  const oneRound = parts.length * PLAN_PROMPT_CHARS + text + extraChars;
  const answers = parts.reduce((n, size) => n + expectedAnswerTokens(size), 0);
  return { promptChars: Math.round(2 * oneRound + 0.5 * answers * CHARS_PER_TOKEN), maxTokens: Math.round(1.5 * answers), perChapter };
}
