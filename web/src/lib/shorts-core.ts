/**
 * Shorts cutter rules without any wiring (Phase 14). Pure — safe for the browser and tests.
 *
 * Cut points (rule 17, every cut lands on a pause in the voice) mirror worker/studio_worker/shorts/moments.py and are
 * checked against the same shared/shorts-vectors.json: a Short starts LEAD seconds before the speech comes back in a
 * pause (or at the pause's start) and ends TAIL seconds after the speech stops (or at the pause's end); the video's very
 * start and end also count.
 */
import { formatDuration } from "@/lib/format";

export const LEAD = 0.25;
export const TAIL = 0.3;
export const HARD_MIN = 15;
export const HARD_MAX = 60;
export const TARGET_MIN = 30;
export const TARGET_MAX = 60;
export const DEFAULT_COUNT = 5;
export const MAX_COUNT = 10;
export const MAX_PICKED = 10;
export const TITLE_MAX = 60;

export type Pause = [number, number];
export type SourceSentence = { text: string; t0: number; t1: number; chapter_start?: boolean };
export type ShortWord = { w: string; s: number; e: number };

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function startCut(a: number, b: number): number {
  return r3(Math.max(a, b - LEAD));
}

export function endCut(a: number, b: number): number {
  return r3(Math.min(b, a + TAIL));
}

function cleanPauses(pauses: unknown): Pause[] {
  if (!Array.isArray(pauses)) return [];
  const out: Pause[] = [];
  for (const p of pauses) {
    const a = Number(Array.isArray(p) ? p[0] : (p as { s?: unknown })?.s);
    const b = Number(Array.isArray(p) ? p[1] : (p as { e?: unknown })?.e);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) out.push([a, b]);
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

export function startPoints(pauses: unknown, duration: number): number[] {
  const set = new Set<number>([0]);
  for (const [a, b] of cleanPauses(pauses)) if (a < duration) set.add(startCut(a, b));
  return [...set].filter((p) => p >= 0 && p < duration).sort((x, y) => x - y);
}

export function endPoints(pauses: unknown, duration: number): number[] {
  const set = new Set<number>([r3(duration)]);
  for (const [a, b] of cleanPauses(pauses)) if (b > 0) set.add(endCut(a, b));
  return [...set].filter((p) => p > 0 && p <= duration).sort((x, y) => x - y);
}

/** Nearest point (the earlier one on a tie), or null when there are none. */
export function snapTo(t: number, points: number[]): number | null {
  let best: number | null = null;
  for (const p of points) if (best === null || Math.abs(p - t) < Math.abs(best - t) - 1e-9 || (Math.abs(Math.abs(p - t) - Math.abs(best - t)) <= 1e-9 && p < best)) best = p;
  return best;
}

export function snapStart(t: number, pauses: unknown, duration: number): number | null {
  return snapTo(t, startPoints(pauses, duration));
}

export function snapEnd(t: number, pauses: unknown, duration: number): number | null {
  return snapTo(t, endPoints(pauses, duration));
}

/** The next / previous allowed point from `t` (Adjust's arrow buttons). */
export function stepPoint(t: number, points: number[], dir: 1 | -1): number | null {
  if (dir > 0) return points.find((p) => p > t + 1e-6) ?? null;
  for (let k = points.length - 1; k >= 0; k--) if (points[k]! < t - 1e-6) return points[k]!;
  return null;
}

export type LengthState = "ok" | "amber" | "bad";

/** 30–60 s is the target; 15–30 s is allowed but amber; outside 15–60 s cannot be made (A14.2). */
export function lengthState(seconds: number): LengthState {
  if (!(seconds >= HARD_MIN - 0.01) || seconds > HARD_MAX + 0.001) return "bad";
  return seconds < TARGET_MIN - 0.01 ? "amber" : "ok";
}

/** The words on a moment's length pill: what is wrong, in plain words (null when the length is fine). */
export function lengthPill(seconds: number): string | null {
  const st = lengthState(seconds);
  if (st === "ok") return null;
  if (st === "amber") return "Under 30 s";
  return seconds > HARD_MAX ? `Over ${HARD_MAX} s` : `Under ${HARD_MIN} s`;
}

/** "3:12–3:54 · 42 s" */
export function rangeLine(t0: number, t1: number): string {
  return `${formatDuration(t0)}–${formatDuration(t1)} · ${Math.round(t1 - t0)} s`;
}

/** The first sentence, shortened to 60 characters at a word (the title box's starting text). */
export function shortTitle(first: string, limit = TITLE_MAX): string {
  const t = first.replace(/\s+/g, " ").trim().replace(/\.+$/, "");
  if (t.length <= limit) return t;
  let cut = t.slice(0, limit - 1);
  if (cut.includes(" ")) cut = cut.slice(0, cut.lastIndexOf(" "));
  return cut.replace(/[,;:—\- ]+$/, "") + "…";
}

/** Sentences for a source that only has words (an Edit-by-text export): split at . ? ! and at pauses of 1.2 s. */
export function sentencesFromWords(words: ShortWord[], pauses: unknown = [], splitPause = 1.2): SourceSentence[] {
  const gaps = cleanPauses(pauses);
  const out: SourceSentence[] = [];
  let cur: ShortWord[] = [];
  words.forEach((w, k) => {
    cur.push(w);
    const next = words[k + 1];
    const longGap = Boolean(next) && gaps.some(([a, b]) => a <= w.e + 0.05 && b >= next!.s - 0.05 && b - a >= splitPause);
    if (!next || /[.?!]["')\]]*$/.test(w.w) || longGap) {
      out.push({ text: cur.map((x) => x.w).join(" "), t0: r3(cur[0]!.s), t1: r3(cur[cur.length - 1]!.e) });
      cur = [];
    }
  });
  return out;
}

/** The first and last sentence inside a window (a hand-added or adjusted moment's card lines). */
export function linesFor(sentences: SourceSentence[], t0: number, t1: number): { first: string; last: string } {
  const inside = sentences.filter((s) => s.t1 > t0 + 0.05 && s.t0 < t1 - 0.05);
  return { first: inside[0]?.text ?? "", last: inside[inside.length - 1]?.text ?? "" };
}

/** Parses "1:05", "65" or "1:05.5" (seconds); null when it is not a time. */
export function parseTime(v: string): number | null {
  const s = v.trim();
  const m = /^(?:(\d{1,3}):)?(\d{1,4}(?:\.\d+)?)$/.exec(s);
  if (!m) return null;
  const secs = Number(m[2]);
  if (m[1] !== undefined && secs >= 60) return null;
  return (m[1] ? Number(m[1]) * 60 : 0) + secs;
}

/** A moment the member typed or dragged, snapped onto pauses; or the reason it cannot be used. */
export function snapWindow(t0: number, t1: number, pauses: unknown, duration: number): { ok: true; t0: number; t1: number } | { ok: false; error: string } {
  if (!(duration > 0)) return { ok: false, error: "This video has no length yet." };
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return { ok: false, error: "The end must be after the start." };
  const a = snapStart(Math.max(0, t0), pauses, duration);
  const b = snapEnd(Math.min(duration, t1), pauses, duration);
  if (a === null || b === null || b <= a) return { ok: false, error: "There is no pause near those times. Try other times." };
  const st = lengthState(b - a);
  if (st === "bad") return { ok: false, error: `On the nearest pauses this is ${Math.round(b - a)} s. A Short must be 15 to 60 seconds.` };
  return { ok: true, t0: a, t1: b };
}

// ---------------------------------------------------------------- the Look panel

export type Framing = "fit" | "fill";
export type CaptionSize = "S" | "M" | "L";
export type LookOptions = { framing: Framing; styleId: string | null; size: CaptionSize; showChannelName: boolean };
export const DEFAULT_STYLE_SLUG = "bold-pop";

/** Fit is the default for drawn looks (doodle, cards, maps); painted videos and recordings start on Fill (A14.3). */
export function defaultFraming(look: string | null | undefined): Framing {
  return look === "painted" || look === "recording" ? "fill" : "fit";
}

export function readLook(v: unknown, defaultStyleId: string | null, look?: string | null): LookOptions {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    framing: o.framing === "fill" || o.framing === "fit" ? o.framing : defaultFraming(look ?? "doodle"),
    styleId: typeof o.styleId === "string" && o.styleId ? o.styleId : defaultStyleId,
    size: o.size === "S" || o.size === "M" ? o.size : "L",
    showChannelName: o.showChannelName !== false,
  };
}

/** What the Fit background will be for a look (shown in the panel). */
export function fitBackgroundLabel(look: string): string {
  if (look === "doodle") return "paper";
  if (look === "cards") return "cards paper";
  if (look === "maps") return "dark";
  return "a blurred copy of the video";
}

export type MomentStatus = "suggested" | "making" | "ready" | "failed";
