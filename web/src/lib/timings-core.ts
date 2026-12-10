/**
 * Sentence timings and chapters (Phase 5): pure helpers shared by the server, the Timings panel and tests.
 * Rule 12: first chapter at 0:00, at least three chapters, each at least 10 seconds, times from the real audio.
 * Rule 17: every cut lands on a pause in the voice (nudges move a start to the previous or next pause).
 */
import { formatDuration } from "@/lib/format";

export type TimedWord = [string, number, number];
export type Sentence = {
  i: number;
  para: number;
  chapter_no: number | null;
  text: string;
  t0: number;
  t1: number;
  matched: boolean;
  match?: number;
  in_pause?: boolean;
  /** Script words with start and end (seconds). */
  words?: TimedWord[];
  /** True when the start was moved by hand. */
  nudged?: boolean;
};

export type ChapterRow = { id?: string; no: number; title: string; sentence_index: number; t0: number; source: "heading" | "manual" };
export type ChapterSeed = { title: string; sentence_index: number; source: "heading" | "manual" };

export const MIN_CHAPTERS = 3;
export const MIN_CHAPTER_SECONDS = 10;
/** Same as the worker: the cut goes 0.12 s before speech resumes. */
export const CUT_LEAD = 0.12;
export const MIN_SENTENCE = 0.05;

/** Attaches each timed word to its sentence (words carry the sentence index `i`). */
export function sentencesWithWords(sentences: Sentence[], words: { w: string; s: number; e: number; i: number }[]): Sentence[] {
  const by = new Map<number, TimedWord[]>();
  for (const w of words) {
    if (typeof w?.i !== "number") continue;
    const list = by.get(w.i) ?? [];
    list.push([String(w.w), Number(w.s), Number(w.e)]);
    by.set(w.i, list);
  }
  return sentences.map((s) => ({ ...s, words: by.get(s.i) ?? [] }));
}

/** Sentences with the manual start times applied; still tiling the audio (each ends where the next starts). */
export function effectiveSentences(sentences: Sentence[], overrides: Record<string, number> | null | undefined): Sentence[] {
  if (!sentences.length) return [];
  const ov = overrides ?? {};
  const end = sentences[sentences.length - 1]!.t1;
  const starts = sentences.map((s, k) => {
    const o = ov[String(s.i)];
    return k > 0 && typeof o === "number" && Number.isFinite(o) ? o : s.t0;
  });
  for (let k = 1; k < starts.length; k++) starts[k] = Math.max(starts[k]!, starts[k - 1]! + MIN_SENTENCE);
  return sentences.map((s, k) => ({
    ...s,
    t0: round3(starts[k]!),
    t1: round3(k + 1 < starts.length ? starts[k + 1]! : end),
    nudged: k > 0 && typeof ov[String(s.i)] === "number",
  }));
}

/**
 * Rule 17: true when this sentence's cut is not on a pause — the worker found no pause near its first word
 * (`in_pause === false`) and nobody has moved it by hand to one since. The first sentence has no cut.
 */
export function cutOffPause(s: Pick<Sentence, "i" | "in_pause" | "nudged">): boolean {
  return s.i !== 0 && s.in_pause === false && !s.nudged;
}

/** The Timings card's summary line about cuts and pauses. */
export function pauseLine(sentences: Pick<Sentence, "i" | "in_pause" | "nudged">[]): string {
  const n = sentences.filter(cutOffPause).length;
  if (n === 0) return "Every cut lands on a pause in the voice.";
  return n === 1 ? "1 cut is not on a pause yet." : `${n} cuts are not on a pause yet.`;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** The cut point inside each pause (0.12 s before speech resumes, never before the pause starts). */
export function cutPoints(pauses: [number, number][]): number[] {
  return pauses.map(([a, b]) => round3(Math.max(a, b - CUT_LEAD))).sort((x, y) => x - y);
}

/**
 * Nudge: moves sentence k's start to the cut point of the previous or next pause, staying between its neighbours.
 * Returns the new start, or null when there is no pause to move to.
 */
export function nudgeTarget(sentences: Sentence[], k: number, dir: -1 | 1, pauses: [number, number][]): number | null {
  if (k <= 0 || k >= sentences.length) return null;
  const cur = sentences[k]!.t0;
  const lo = sentences[k - 1]!.t0 + MIN_SENTENCE;
  const hi = sentences[k]!.t1 - MIN_SENTENCE;
  const cuts = cutPoints(pauses).filter((c) => c > lo && c < hi);
  const pick = dir < 0 ? [...cuts].reverse().find((c) => c < cur - 0.005) : cuts.find((c) => c > cur + 0.005);
  return pick ?? null;
}

/** Keeps chapter starts set by hand when their sentence is still in the new timing map (matched by its text). */
export function carryManualChapters(heading: ChapterSeed[], previous: ChapterRow[], prevSentences: Sentence[], next: Sentence[]): ChapterSeed[] {
  const out = heading.filter((c) => Number.isInteger(c.sentence_index) && c.sentence_index >= 0 && c.sentence_index < next.length);
  const taken = new Set(out.map((c) => c.sentence_index));
  for (const c of previous) {
    if (c.source !== "manual") continue;
    const text = prevSentences[c.sentence_index]?.text;
    if (!text) continue;
    const idx = next.findIndex((s) => s.text === text && !taken.has(s.i));
    if (idx >= 0) {
      out.push({ title: c.title, sentence_index: idx, source: "manual" });
      taken.add(idx);
    }
  }
  return out.sort((a, b) => a.sentence_index - b.sentence_index);
}

/** Chapter times and lengths from the effective sentences. */
export function chapterSpans(chapters: Pick<ChapterRow, "title" | "sentence_index">[], sentences: Sentence[], duration: number): { title: string; sentence_index: number; t0: number; seconds: number }[] {
  const sorted = [...chapters].filter((c) => sentences[c.sentence_index]).sort((a, b) => a.sentence_index - b.sentence_index);
  return sorted.map((c, k) => {
    const t0 = c.sentence_index === 0 ? 0 : sentences[c.sentence_index]!.t0;
    const next = sorted[k + 1];
    const t1 = next ? sentences[next.sentence_index]!.t0 : duration;
    return { title: c.title, sentence_index: c.sentence_index, t0, seconds: Math.max(0, t1 - t0) };
  });
}

export type ChapterCheck = { ok: boolean; line: string; problems: string[]; fix: string | null };

/** Rule 12 check line: "9 chapters. First is 0:00. Shortest is 0:41." with a Fix hint when it fails. */
export function chapterCheck(chapters: Pick<ChapterRow, "title" | "sentence_index">[], sentences: Sentence[], duration: number): ChapterCheck {
  return validateChapters(chapterSpans(chapters, sentences, duration));
}

/**
 * The rule 12 validator shared by the Timings panel (Phase 5) and the upload pack (Phase 15): first chapter at 0:00,
 * at least three, each at least 10 seconds. Spans are in order with their real start (t0) and length (seconds).
 */
export function validateChapters(spans: { title: string; t0: number; seconds: number }[]): ChapterCheck {
  const problems: string[] = [];
  let fix: string | null = null;
  if (!spans.length) {
    return {
      ok: false,
      line: "No chapters yet.",
      problems: [`YouTube needs at least ${MIN_CHAPTERS} chapters.`],
      fix: "Add heading lines (starting with # or Chapter) to the script, or press “Make this a chapter start” on a sentence.",
    };
  }
  const first = spans[0]!;
  const shortest = spans.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  const line = `${spans.length} chapter${spans.length === 1 ? "" : "s"}. First is ${formatDuration(first.t0)}. Shortest is ${formatDuration(shortest.seconds)}.`;
  if (first.t0 > 0.001) {
    problems.push("The first chapter must start at 0:00.");
    fix = "Make the first sentence a chapter start.";
  }
  if (spans.length < MIN_CHAPTERS) {
    problems.push(`YouTube needs at least ${MIN_CHAPTERS} chapters.`);
    fix ??= `Add ${MIN_CHAPTERS - spans.length} more chapter start${MIN_CHAPTERS - spans.length === 1 ? "" : "s"}.`;
  }
  const short = spans.filter((s) => s.seconds < MIN_CHAPTER_SECONDS);
  if (short.length) {
    problems.push(`${short.length === 1 ? "One chapter is" : `${short.length} chapters are`} under ${MIN_CHAPTER_SECONDS} seconds.`);
    const s = short[0]!;
    const isLast = spans[spans.length - 1] === s;
    fix ??= isLast ? `Merge “${s.title}” with the chapter before it.` : `Merge “${s.title}” with the next chapter.`;
  }
  return { ok: problems.length === 0, line, problems, fix };
}

/** The match line under the timings table (Assumed A5.6: information only). */
export function matchLine(matchPercent: number | null): { line: string; low: boolean } {
  if (matchPercent === null || !Number.isFinite(matchPercent)) return { line: "Not matched yet.", low: false };
  const p = Math.round(matchPercent);
  if (p < 40) return { line: `Low match (${p}% of words). Check that this is the right script.`, low: true };
  return { line: `Matched ${p}% of words — good enough to time every sentence.`, low: false };
}

/** YouTube description chapter lines ("0:00 Intro"). */
export function chapterLines(chapters: Pick<ChapterRow, "title" | "sentence_index">[], sentences: Sentence[], duration: number): string[] {
  return chapterSpans(chapters, sentences, duration).map((c) => `${formatDuration(c.t0)} ${c.title}`);
}
