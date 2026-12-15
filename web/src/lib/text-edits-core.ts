/**
 * Edit by text (Phase 13) — pure helpers shared by the server and the browser: file checks, the transcript's
 * paragraphs and sentences, filler and pause counts for the dialogs, the summary line and the edit history patches.
 * The keep ranges themselves live in text-edit-ranges.ts (mirrored in the worker).
 */

import { clock } from "@/lib/render-core";
import {
  EMPTY_STATE,
  addRange,
  cutMask,
  keepRanges,
  normWord,
  normaliseRanges,
  r3,
  type FillerDef,
  type RevoiceUse,
  type TextEditState,
  type TextPause,
  type TextWord,
} from "@/lib/text-edit-ranges";
import fillersJson from "@/lib/shared/fillers.json";

// ---------------------------------------------------------------- files

export const EDIT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
export const EDIT_ACCEPT = ".mp4,.mov,.webm,.mkv,.mp3,.wav,.m4a,video/*,audio/*";
/** A13.5: uploads up to 2 GB. */
export const EDIT_MAX_BYTES = 2 * 1024 ** 3;
/** The fingerprint reads the first MiB of the file (the worker uses the same rule). */
export const FINGERPRINT_BYTES = 1024 * 1024;

export function checkEditFile(name: string, bytes: number): { ok: true; ext: string } | { ok: false; error: string } {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (!(ext in EDIT_TYPES)) return { ok: false, error: "Choose an MP4, MOV, WebM or MKV video, or an MP3, WAV or M4A recording." };
  if (bytes <= 0) return { ok: false, error: "This file is empty." };
  if (bytes > EDIT_MAX_BYTES) return { ok: false, error: "This file is over 2 GB. Export a smaller copy and try again." };
  return { ok: true, ext };
}

/** "<bytes>:<sha256 of the first MiB>" — the same file uploaded again after the 10-day delete matches it. */
export function isFingerprint(v: unknown): v is string {
  return typeof v === "string" && /^\d{1,13}:[0-9a-f]{64}$/.test(v);
}

export const LANGUAGES = [
  { value: "en-US", label: "English (United States)" },
  { value: "ta", label: "Tamil" },
] as const;
export type EditLanguage = (typeof LANGUAGES)[number]["value"];

// ---------------------------------------------------------------- the state

export type EditStatus = "reading" | "ready" | "exporting" | "exported" | "failed";

/** A stored state, cleaned (bad pieces dropped) — never trusted as sent. */
export function readState(raw: unknown, n: number): TextEditState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cut = Array.isArray(r.cut) ? normaliseRanges((r.cut as unknown[]).filter((x): x is [number, number] => Array.isArray(x) && x.length === 2).map(([a, b]) => [Number(a), Number(b)] as [number, number]), n) : [];
  const short: Record<string, number> = {};
  if (r.short && typeof r.short === "object") {
    for (const [k, v] of Object.entries(r.short as Record<string, unknown>)) {
      const keep = Number(v);
      if (/^\d{1,6}$/.test(k) && Number.isFinite(keep) && keep >= 0 && keep <= 10) short[k] = r3(keep);
    }
  }
  const fixes: Record<string, string> = {};
  if (r.fixes && typeof r.fixes === "object") {
    for (const [k, v] of Object.entries(r.fixes as Record<string, unknown>)) {
      if (/^\d{1,6}$/.test(k) && Number(k) < n && typeof v === "string" && v.trim() && v.length <= 60) fixes[k] = v.trim();
    }
  }
  const revoices: RevoiceUse[] = [];
  if (Array.isArray(r.revoices)) {
    for (const x of r.revoices as Record<string, unknown>[]) {
      const from = Number(x?.from);
      const to = Number(x?.to);
      const d = Number(x?.d);
      if (typeof x?.id !== "string" || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= n || !(d > 0 && d < 120)) continue;
      if (revoices.some((o) => !(to < o.from || from > o.to))) continue;
      revoices.push({ id: x.id, from, to, d: r3(d) });
    }
  }
  return { cut, short, fixes, revoices };
}

export type StateKey = keyof TextEditState;
export const STATE_KEYS: StateKey[] = ["cut", "short", "fixes", "revoices"];
/** A history step: the new value of each key it changes (and, as its inverse, the old value). */
export type StatePatch = Partial<TextEditState>;

export function applyStatePatch(state: TextEditState, patch: StatePatch): TextEditState {
  const out = { ...state };
  for (const k of STATE_KEYS) if (patch[k] !== undefined) (out as Record<string, unknown>)[k] = patch[k];
  return out;
}

export function inverseOf(state: TextEditState, patch: StatePatch): StatePatch {
  const inv: StatePatch = {};
  for (const k of STATE_KEYS) if (patch[k] !== undefined) (inv as Record<string, unknown>)[k] = state[k];
  return inv;
}

export function samePatch(state: TextEditState, patch: StatePatch): boolean {
  return STATE_KEYS.every((k) => patch[k] === undefined || JSON.stringify(patch[k]) === JSON.stringify(state[k]));
}

// ---------------------------------------------------------------- reading the transcript

/** Paragraph starts: a new paragraph after a pause over 1.2 s (plan, screen 2). */
export const PARAGRAPH_PAUSE = 1.2;

export function paragraphs(words: Pick<TextWord, "s" | "e">[], pauses: TextPause[]): [number, number][] {
  const breaks = new Set<number>();
  for (const p of pauses) if (p.e - p.s > PARAGRAPH_PAUSE) breaks.add(p.i + 1);
  for (let i = 1; i < words.length; i++) if (words[i]!.s - words[i - 1]!.e > PARAGRAPH_PAUSE) breaks.add(i);
  const out: [number, number][] = [];
  let start = 0;
  for (let i = 1; i <= words.length; i++) {
    if (i === words.length || breaks.has(i)) {
      if (i > start) out.push([start, i - 1]);
      start = i;
    }
  }
  return out;
}

const SENTENCE_END = /[.?!।]["”’)\]]*$/;

/** Sentences as word ranges (a sentence ends at . ? ! or at a paragraph break). */
export function sentences(words: Pick<TextWord, "w" | "s" | "e">[], pauses: TextPause[]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of paragraphs(words, pauses)) {
    let start = a;
    for (let i = a; i <= b; i++) {
      if (i === b || SENTENCE_END.test(words[i]!.w)) {
        out.push([start, i]);
        start = i + 1;
      }
    }
  }
  return out;
}

/** The selection, if it is exactly one whole sentence (Re-voice works on one sentence at a time). */
export function wholeSentence(sel: [number, number] | null, list: [number, number][]): [number, number] | null {
  if (!sel) return null;
  const [a, b] = sel[0] <= sel[1] ? sel : [sel[1], sel[0]];
  const hit = list.find(([s, e]) => s === a && e === b);
  return hit ?? null;
}

/** Words of a range as text, with the hand fixes. */
export function textOf(words: Pick<TextWord, "w">[], fixes: Record<string, string>, a: number, b: number): string {
  const out: string[] = [];
  for (let i = a; i <= b && i < words.length; i++) out.push(fixes[String(i)] ?? words[i]!.w);
  return out.join(" ");
}

export function findWords(words: Pick<TextWord, "w">[], query: string): [number, number][] {
  const q = query.trim().split(/\s+/).map(normWord).filter(Boolean);
  if (!q.length) return [];
  const norm = words.map((w) => normWord(w.w));
  const out: [number, number][] = [];
  for (let i = 0; i + q.length <= norm.length; i++) {
    if (q.every((x, k) => (k === q.length - 1 ? norm[i + k]!.startsWith(x) : norm[i + k] === x))) out.push([i, i + q.length - 1]);
  }
  return out;
}

// ---------------------------------------------------------------- fillers and pauses

export function fillerDefs(language: string): FillerDef[] {
  const langs = (fillersJson as { languages: Record<string, FillerDef[]> }).languages;
  return langs[language] ?? [];
}

export type FillerCount = { name: string; count: number; ticked: boolean };

/** Fillers still in the edit (not already cut), counted by name, in the list's order. */
export function fillerCounts(words: Pick<TextWord, "f" | "fn">[], state: TextEditState, defs: FillerDef[]): FillerCount[] {
  const cut = cutMask(state.cut, words.length);
  const counts = new Map<string, number>();
  words.forEach((w, i) => {
    if (w.f && !cut[i]) counts.set(w.f, (counts.get(w.f) ?? 0) + 1);
  });
  return defs.map((d) => ({ name: d.name, count: counts.get(d.name) ?? 0, ticked: d.ticked })).filter((c) => c.count > 0);
}

/** The cut list after removing every filler of the ticked kinds (each filler's whole phrase). */
export function cutFillers(words: Pick<TextWord, "f" | "fn">[], state: TextEditState, names: string[]): { cut: [number, number][]; removed: number } {
  const want = new Set(names);
  const mask = cutMask(state.cut, words.length);
  let cut = state.cut;
  let removed = 0;
  words.forEach((w, i) => {
    if (w.f && want.has(w.f) && !mask[i]) {
      cut = addRange(cut, [i, i + Math.max(1, w.fn ?? 1) - 1], words.length);
      removed++;
    }
  });
  return { cut, removed };
}

/** A13.2: pauses over 0.8 s become 0.4 s. Returns the new pause settings, how many and the seconds saved. */
export function shortenPauses(
  words: Pick<TextWord, "s" | "e">[],
  pauses: TextPause[],
  duration: number,
  state: TextEditState,
  over: number,
  to: number,
): { short: Record<string, number>; count: number; saved: number } {
  const before = keepRanges({ words, pauses, duration, state }).total;
  const short = { ...state.short };
  const mask = cutMask(state.cut, words.length);
  let count = 0;
  for (const p of pauses) {
    if (p.e - p.s <= over || mask[p.i] || (p.i + 1 < words.length && mask[p.i + 1])) continue;
    const now = short[String(p.i)];
    if (now !== undefined && now <= to) continue;
    short[String(p.i)] = r3(to);
    count++;
  }
  const after = keepRanges({ words, pauses, duration, state: { ...state, short } }).total;
  return { short, count, saved: r3(Math.max(0, before - after)) };
}

// ---------------------------------------------------------------- lines on screen

export function summaryLine(duration: number, total: number, cuts: number): string {
  return `Original ${clock(duration)} → Now ${clock(total)} · ${cuts.toLocaleString("en-IN")} cut${cuts === 1 ? "" : "s"}`;
}

export function secondsText(s: number): string {
  if (s < 60) return `${s.toFixed(1)} s`;
  return clock(s);
}

export const STATUS_TEXT: Record<EditStatus, string> = {
  reading: "Reading",
  ready: "Ready to edit",
  exporting: "Exporting",
  exported: "Exported",
  failed: "Could not read",
};

export const NO_SPEECH_TEXT = "No speech found. Is this the right file?";
export const EXPIRED_TEXT = "This recording was deleted by the 10-day cleanup. Upload it again — your cuts are saved and will be re-applied if the file is the same.";
export const PRIVATE_TICK_TEXT = "I checked this recording for private details (emails, phone numbers, prices, keys).";
export const PHONE_LINE = "Cutting works on a wider screen.";

/** Words for the export: the hand fixes applied (captions and SRT only — the sound is never changed by a fix). */
export function fixedText(words: TextWord[], fixes: Record<string, string>): TextWord[] {
  return words.map((w, i) => (fixes[String(i)] ? { ...w, w: fixes[String(i)]! } : w));
}

/** The built video's words and pauses from the Phase 5 timings (no listening needed). */
export function wordsFromTimings(
  sentences: { words?: [string, number, number][] | null }[],
  pauseList: [number, number][],
): { words: TextWord[]; pauses: TextPause[] } {
  const words: TextWord[] = [];
  for (const s of sentences) for (const [w, a, b] of s.words ?? []) words.push({ w: String(w), s: r3(Number(a) || 0), e: r3(Number(b) || 0) });
  const pauses: TextPause[] = [];
  for (const [a, b] of pauseList) {
    const i = words.findIndex((w, k) => w.e <= a + 0.05 && (k + 1 >= words.length || words[k + 1]!.s >= b - 0.05) && (k + 1 >= words.length || words[k + 1]!.s > a));
    if (i >= 0 && i < words.length - 1 && b - a >= 0.3) pauses.push({ i, s: r3(Math.max(a, words[i]!.e)), e: r3(Math.min(b, words[i + 1]!.s)) });
  }
  return { words, pauses };
}

const wordKey = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, "");

/**
 * Which voiceover sentence a re-voice of a built video replaces. The selection must be exactly one whole sentence
 * (its first to its last word), and that sentence's words must still be the edit's saved words — so a stale edit
 * (the voiceover changed since it was opened) can never splice the wrong line. Returns the sentence's position, or
 * a plain reason.
 */
export function voiceoverSentenceFor(
  sentences: { words?: [string, number, number][] | null }[],
  editWords: Pick<TextWord, "w">[],
  from: number,
  to: number,
): { ok: true; index: number } | { ok: false; error: string } {
  let k = 0;
  for (let n = 0; n < sentences.length; n++) {
    const sw = sentences[n]!.words ?? [];
    const first = k;
    const last = k + sw.length - 1;
    k += sw.length;
    if (from > last || to < first) continue;
    if (from !== first || to !== last || sw.length === 0) return { ok: false, error: "Select one whole sentence of the voiceover (from its first word to its last)." };
    const same = sw.every(([w], j) => editWords[first + j] !== undefined && wordKey(String(w)) === wordKey(editWords[first + j]!.w));
    if (!same) return { ok: false, error: "The voiceover changed since this video was opened here. Open it again from the Build tab." };
    return { ok: true, index: n };
  }
  return { ok: false, error: "Select one whole sentence of the voiceover." };
}

/** Scenes a re-voiced sentence of a built video falls in (the re-time message names them). */
export function scenesFor(scenes: { idx: number; t0: number; t1: number }[], s: number, e: number): number[] {
  return scenes.filter((x) => x.t1 > s && x.t0 < e).map((x) => x.idx);
}

export { EMPTY_STATE };
