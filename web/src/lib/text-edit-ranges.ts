/**
 * Edit by text (Phase 13) — the keep-range calculator. Pure, shared by the browser (live skip playback, the summary
 * line) and mirrored line for line in the worker (worker/studio_worker/edit/ranges.py), which uses it to cut the
 * original file. Both are checked against the same cases in shared/edit-vectors.json.
 *
 * The source timeline minus:
 * - cut word runs: from the middle of the pause before the first cut word to the middle of the pause after the last
 *   one, so the words left either side keep about one normal pause between them and every cut lands in a pause
 *   (rule 17). The worker then moves each cut point to the quietest spot within ±80 ms, never into a word;
 * - shortened pauses: the middle of the pause is removed, the kept length split evenly on both sides;
 * - re-voiced sentences: the sentence's span (same edges as a cut) is replaced by the new audio of length `d`.
 */

export type TextWord = { w: string; s: number; e: number; f?: string; fn?: number };
export type TextPause = { i: number; s: number; e: number };
export type RevoiceUse = { id: string; from: number; to: number; d: number; path?: string; words?: { w: string; s: number; e: number }[] };
export type TextEditState = {
  cut: [number, number][];
  short: Record<string, number>;
  fixes: Record<string, string>;
  revoices: RevoiceUse[];
};
export type Segment =
  | { kind: "src"; s: number; e: number; o: number }
  | { kind: "revoice"; id: string; s: number; e: number; d: number; o: number };
export type Snap = (t: number, lo: number, hi: number) => number;

/** Cut points may move this far to find the quietest spot (the worker does it with the real audio). */
export const SNAP_WINDOW = 0.08;

export const EMPTY_STATE: TextEditState = { cut: [], short: {}, fixes: {}, revoices: [] };

/** Milliseconds, rounded half up the same way in TypeScript and Python. */
export function r3(x: number): number {
  return Math.floor(x * 1000 + 0.5) / 1000;
}

/** Sorted, clamped, merged word-index ranges (touching ranges join: [2,4] + [5,6] = [2,6]). */
export function normaliseRanges(ranges: [number, number][], n: number): [number, number][] {
  const list = ranges
    .map(([a, b]) => [Math.max(0, Math.min(a, b)), Math.min(n - 1, Math.max(a, b))] as [number, number])
    .filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a <= b)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const [a, b] of list) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function addRange(ranges: [number, number][], r: [number, number], n: number): [number, number][] {
  return normaliseRanges([...ranges, r], n);
}

export function removeRange(ranges: [number, number][], [a, b]: [number, number], n: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [x, y] of normaliseRanges(ranges, n)) {
    if (y < a || x > b) out.push([x, y]);
    else {
      if (x < a) out.push([x, a - 1]);
      if (y > b) out.push([b + 1, y]);
    }
  }
  return out;
}

/** One flag per word: 1 = cut. */
export function cutMask(ranges: [number, number][], n: number): Uint8Array {
  const m = new Uint8Array(n);
  for (const [a, b] of normaliseRanges(ranges, n)) for (let i = a; i <= b; i++) m[i] = 1;
  return m;
}

type Hole = { s: number; e: number; revoice?: { id: string; d: number } };

function mergeHoles(list: { s: number; e: number }[]): { s: number; e: number }[] {
  const sorted = list.filter((h) => h.e > h.s).sort((x, y) => x.s - y.s || x.e - y.e);
  const out: { s: number; e: number }[] = [];
  for (const h of sorted) {
    const last = out[out.length - 1];
    if (last && h.s <= last.e) last.e = Math.max(last.e, h.e);
    else out.push({ s: h.s, e: h.e });
  }
  return out;
}

function subtract(holes: { s: number; e: number }[], blocks: { s: number; e: number }[]): { s: number; e: number }[] {
  let out = holes;
  for (const b of blocks) {
    const next: { s: number; e: number }[] = [];
    for (const h of out) {
      if (h.e <= b.s || h.s >= b.e) next.push(h);
      else {
        if (h.s < b.s) next.push({ s: h.s, e: b.s });
        if (h.e > b.e) next.push({ s: b.e, e: h.e });
      }
    }
    out = next;
  }
  return out;
}

/** Where a run of removed words [a..b] starts and ends on the source timeline (middle of the pauses either side). */
export function runEdges(words: Pick<TextWord, "s" | "e">[], a: number, b: number, duration: number, snap?: Snap): [number, number] {
  const n = words.length;
  let left = 0;
  if (a > 0) {
    const lo = words[a - 1]!.e;
    const hi = Math.max(lo, words[a]!.s);
    left = (lo + hi) / 2;
    if (snap) left = Math.min(hi, Math.max(lo, snap(left, Math.max(lo, left - SNAP_WINDOW), Math.min(hi, left + SNAP_WINDOW))));
  }
  let right = duration;
  if (b < n - 1) {
    const lo = words[b]!.e;
    const hi = Math.max(lo, words[b + 1]!.s);
    right = (lo + hi) / 2;
    if (snap) right = Math.min(hi, Math.max(lo, snap(right, Math.max(lo, right - SNAP_WINDOW), Math.min(hi, right + SNAP_WINDOW))));
  }
  return [left, Math.max(left, right)];
}

export type KeepResult = { segments: Segment[]; total: number; cuts: number; removed: number };

/** The edited film as segments of the source (and re-voiced lines), with their place on the new timeline. */
export function keepRanges(input: { words: Pick<TextWord, "s" | "e">[]; pauses: TextPause[]; duration: number; state: Partial<TextEditState> }, snap?: Snap): KeepResult {
  const { words, pauses, duration } = input;
  const n = words.length;
  const state = { ...EMPTY_STATE, ...input.state };
  const revoices = [...(state.revoices ?? [])].filter((r) => r.from >= 0 && r.to < n && r.from <= r.to && r.d > 0).sort((x, y) => x.from - y.from);

  // Re-voiced words are not cut runs of their own; a cut run stops at them.
  const replaced = new Uint8Array(n);
  for (const r of revoices) for (let i = r.from; i <= r.to; i++) replaced[i] = 1;
  const cuts: { s: number; e: number }[] = [];
  for (const [a, b] of normaliseRanges(state.cut ?? [], n)) {
    let i = a;
    while (i <= b) {
      if (replaced[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 <= b && !replaced[j + 1]) j++;
      const [s, e] = runEdges(words, i, j, duration, snap);
      cuts.push({ s, e });
      i = j + 1;
    }
  }
  for (const p of pauses) {
    const keep = Number(state.short?.[String(p.i)]);
    if (!Number.isFinite(keep) || keep < 0 || p.e - p.s <= keep) continue;
    cuts.push({ s: p.s + keep / 2, e: p.e - keep / 2 });
  }
  const blocks: Hole[] = revoices.map((r) => {
    const [s, e] = runEdges(words, r.from, r.to, duration, snap);
    return { s, e, revoice: { id: r.id, d: r.d } };
  });
  const removedHoles = subtract(mergeHoles(cuts), blocks);
  const holes: Hole[] = [...removedHoles, ...blocks].sort((x, y) => x.s - y.s || x.e - y.e);

  const segments: Segment[] = [];
  let cur = 0;
  let o = 0;
  const pushSrc = (s: number, e: number) => {
    const a = r3(s);
    const b = r3(e);
    if (b - a < 0.001) return;
    segments.push({ kind: "src", s: a, e: b, o: r3(o) });
    o += b - a;
  };
  for (const h of holes) {
    if (h.s > cur) pushSrc(cur, h.s);
    if (h.revoice) {
      segments.push({ kind: "revoice", id: h.revoice.id, s: r3(h.s), e: r3(h.e), d: r3(h.revoice.d), o: r3(o) });
      o += r3(h.revoice.d);
    }
    cur = Math.max(cur, h.e);
  }
  if (duration > cur) pushSrc(cur, duration);
  const removed = removedHoles.reduce((t, h) => t + (r3(h.e) - r3(h.s)), 0);
  return { segments, total: r3(o), cuts: removedHoles.length, removed: r3(removed) };
}

/** A source time on the edited timeline (null when it was cut). */
export function mapTime(segments: Segment[], t: number): number | null {
  for (const g of segments) {
    if (g.kind === "src" && t >= g.s - 0.0005 && t <= g.e + 0.0005) return r3(g.o + Math.min(g.e, Math.max(g.s, t)) - g.s);
  }
  return null;
}

/** Live skip playback: the next source time to play from when `t` falls in a removed part (null = the end). */
export function nextKept(segments: Segment[], t: number): number | null {
  for (const g of segments) {
    if (g.kind !== "src") continue;
    if (t < g.e - 0.02) return t < g.s ? g.s : t;
  }
  return null;
}

/** The picture under a re-voiced line of a different length (A13.3): stretched 0.8×–1.25×, else held or trimmed. */
export function retimePlan(srcSeconds: number, newSeconds: number): { mode: "stretch" | "hold" | "trim"; factor: number } {
  const f = srcSeconds > 0 ? newSeconds / srcSeconds : 1;
  if (f >= 0.8 && f <= 1.25) return { mode: "stretch", factor: r3(f) };
  return { mode: f > 1.25 ? "hold" : "trim", factor: r3(f) };
}

// ---------------------------------------------------------------- filler words (shared/fillers.json)

export type FillerDef = { name: string; words: string[]; patterns: string[]; ticked: boolean };

export function normWord(w: string): string {
  return w.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}']/gu, "").replace(/^'+|'+$/g, "");
}

function matchesOne(def: FillerDef, word: string, k: number): boolean {
  if (def.words[k] === word) return true;
  return def.words.length === 1 && def.patterns.some((p) => new RegExp(p).test(word));
}

/** Marks filler words: the first word of a filler gets `f` (its name) and `fn` (how many words it spans). */
export function markFillers<T extends { w: string }>(words: T[], defs: FillerDef[]): (T & { f?: string; fn?: number })[] {
  const norm = words.map((x) => normWord(x.w));
  const order = [...defs].sort((a, b) => b.words.length - a.words.length);
  const out: (T & { f?: string; fn?: number })[] = words.map((x) => {
    const c = { ...x } as T & { f?: string; fn?: number };
    delete c.f;
    delete c.fn;
    return c;
  });
  let i = 0;
  while (i < words.length) {
    const hit = order.find((d) => i + d.words.length <= words.length && d.words.every((_, k) => matchesOne(d, norm[i + k]!, k)));
    if (hit) {
      out[i]!.f = hit.name;
      out[i]!.fn = hit.words.length;
      i += hit.words.length;
    } else i++;
  }
  return out;
}
