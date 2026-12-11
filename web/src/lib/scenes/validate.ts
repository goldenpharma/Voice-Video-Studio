/**
 * Scene plan checks (Phase 7). Run by the server after planning and on every edit; mirrored in the worker
 * (worker/studio_worker/scenes/validate.py) and checked against the same vectors (shared/scene-validate-vectors.json).
 * Pure (safe for the browser).
 *
 * Red items block sending the plan to the owner and approving it; amber items are shown only.
 * - Timing: scenes cover the whole voiceover with no gaps or overlaps.
 * - Rule 17: every cut lands on a pause in the voice (±0.05 s), and no still stays on screen longer than 12 s.
 * - Rule 5: AI clips in the plan ≤ the per-video cap.
 * - Content rules on every text and prompt; rule 2 (no AI picture or clip of a real product).
 * - Spelling of on-screen text against the script and the channel's brand spellings (amber).
 * No check exists for people, faces or animals.
 */
import { currentSpeller, type WordCheck } from "@/lib/spell";
import { checkContent } from "@/lib/content-check";
import { MOVING_KINDS, validateSpec, type Look } from "@/lib/scenes/schema";

export const MAX_STILL_SECONDS = 12;
export const PAUSE_TOLERANCE = 0.05;
const JOIN_TOLERANCE = 0.011;
const END_TOLERANCE = 0.1;

export type SceneLike = {
  idx: number;
  t0: number;
  t1: number;
  kind: string;
  spec: Record<string, unknown>;
  prompt?: string | null;
  description?: string;
};

export type ValidateContext = {
  look: Look;
  duration: number;
  pauses: [number, number][];
  aiClipCap: number;
  /** Real product names (rule 2): device list + brand spellings + script names. */
  products: string[];
  script: string;
  brandTerms: string[];
};

export type IssueCode = "cover" | "gap" | "overlap" | "pause" | "too_long" | "clip_cap" | "content" | "product" | "schema" | "spelling";
export type Issue = { code: IssueCode; level: "red" | "amber"; scenes: number[]; text: string };
export type CheckItem = { id: "long" | "pause" | "clips" | "content" | "timing" | "spelling"; level: "ok" | "red" | "amber"; text: string; scenes: number[] };

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function seconds(s: Pick<SceneLike, "t0" | "t1">): number {
  return r3(Number(s.t1) - Number(s.t0));
}

/** True when a cut at time t lands inside a pause (±0.05 s). The start of the video needs no pause. */
export function onPause(t: number, pauses: [number, number][]): boolean {
  if (t <= PAUSE_TOLERANCE) return true;
  return pauses.some(([a, b]) => t >= a - PAUSE_TOLERANCE && t <= b + PAUSE_TOLERANCE);
}

export function isStill(kind: string): boolean {
  return !(MOVING_KINDS as readonly string[]).includes(kind);
}

/** Every piece of text that will appear on screen in a scene (for content and spelling checks). */
export function onScreenTexts(spec: Record<string, unknown>): string[] {
  const out: string[] = [];
  const keys = new Set(["text", "caption", "amount", "label", "labels", "date", "title", "big", "sub", "chip", "items", "quote", "captions", "badges", "top", "head", "source_line", "source", "notes", "a", "b", "msgs", "points", "rows", "score", "user", "left", "right", "regions", "places", "move_from", "move_to", "arrows", "widgets", "small", "status", "quote_by", "note", "stops"]);
  const skip = new Set(["photo_query", "prompt", "src", "style", "layout", "mode", "move", "name", "type", "anim", "emphasis", "role", "hi", "who", "crop", "marks", "sfx", "side", "section", "kind", "view_from", "view_to", "colour", "a_query", "b_query"]);
  const walk = (v: unknown, key: string | null) => {
    if (key && skip.has(key)) return;
    if (typeof v === "string") {
      if (key === null || keys.has(key)) out.push(v);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x) => walk(x, key && keys.has(key) ? key : null));
      return;
    }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k);
  };
  for (const [k, v] of Object.entries(spec ?? {})) {
    if (k === "notes") continue; // planner notes are not drawn
    if (k === "items" && Array.isArray(v) && v.some((x) => x && typeof x === "object")) {
      for (const it of v as Record<string, unknown>[]) if (typeof it?.text === "string") out.push(it.text);
      continue;
    }
    walk(v, k);
  }
  return out.map((t) => t.trim()).filter(Boolean);
}

/** Every text a scene carries (on-screen text, description, photo words, prompt) with whether it is an AI prompt. */
export function sceneTexts(s: SceneLike): { where: string; text: string; ai: boolean }[] {
  const ai = s.kind === "ai_picture" || s.kind === "ai_clip";
  const spec = s.spec ?? {};
  const fields: { where: string; text: string; ai: boolean }[] = [];
  const prompt = (s.prompt ?? (typeof spec.prompt === "string" ? spec.prompt : "")) as string;
  if (prompt) fields.push({ where: `scene ${s.idx} prompt`, text: prompt, ai });
  for (const t of onScreenTexts(spec)) fields.push({ where: `scene ${s.idx} on-screen text`, text: t, ai: false });
  if (typeof spec.photo_query === "string" && spec.photo_query) fields.push({ where: `scene ${s.idx} photo words`, text: spec.photo_query, ai: false });
  if (s.description) fields.push({ where: `scene ${s.idx} description`, text: s.description, ai: false });
  return fields;
}

const COMMON_WORDS = new Set(
  "a an the and or but of to in on at by for with from as is are was were be been it its this that these those vs then than so not no yes up down out over under into one two three four five six seven eight nine ten first last new old more most less part chapter round".split(" "),
);
// Letters plus combining marks (\p{M}: Tamil and other Indic vowel signs), so "பணம்" stays one word.
const WORD_RE = /[\p{L}][\p{L}\p{M}'’&-]*/gu;
// Only words written wholly in Latin letters are judged by the English dictionary.
const LATIN_WORD = /^[\p{Script=Latin}'’&-]+$/u;

/**
 * Words on screen that look misspelt, and brand names written with the wrong capitals. A word is fine when it is
 * in the script, a brand spelling, a common word or the English dictionary (each part of a hyphenated word is
 * checked on its own). Words not written in Latin letters (Tamil and so on) are never judged by the English
 * dictionary. Until the dictionary has loaded (isWord null) only brand capitals are checked, so ordinary
 * words are never flagged by mistake.
 */
export function spellingProblems(texts: string[], script: string, brandTerms: string[], isWord: WordCheck | null = currentSpeller()): string[] {
  const vocab = new Set((script.match(WORD_RE) ?? []).map((w) => w.toLowerCase().replace(/’/g, "'")));
  const brands = new Map(brandTerms.filter(Boolean).map((b) => [b.toLowerCase(), b]));
  const known = (w: string): boolean => {
    const low = w.toLowerCase();
    if (COMMON_WORDS.has(low) || vocab.has(low) || vocab.has(low.replace(/'s$/, ""))) return true;
    if (!isWord || !LATIN_WORD.test(w)) return true;
    if (isWord(w) || isWord(w.replace(/'s$/i, ""))) return true;
    const parts = w.split(/[-&]/).filter(Boolean);
    return parts.length > 1 && parts.every((p) => p.length > 1 && (vocab.has(p.toLowerCase()) || isWord(p)));
  };
  const out: string[] = [];
  for (const t of texts) {
    for (const raw of t.match(WORD_RE) ?? []) {
      const w = raw.replace(/’/g, "'").replace(/^['-]+|['-]+$/g, "");
      if (!w) continue;
      const brand = brands.get(w.toLowerCase());
      if (brand) {
        if (w !== brand && w !== brand.toUpperCase()) out.push(`${w} → ${brand}`);
        continue;
      }
      if (!known(w)) out.push(w);
    }
  }
  return [...new Set(out)];
}

function names(nums: number[]): string {
  const list = nums.slice(0, 6).join(", ");
  return nums.length > 6 ? `${list} and ${nums.length - 6} more` : list;
}

/** All checks for a plan. */
export function validatePlan(scenes: SceneLike[], ctx: ValidateContext): { issues: Issue[]; checks: CheckItem[] } {
  const sorted = [...scenes].sort((a, b) => a.idx - b.idx);
  const issues: Issue[] = [];

  // Timing: whole voiceover, no gaps or overlaps.
  const gaps: number[] = [];
  const overlaps: number[] = [];
  for (let k = 1; k < sorted.length; k++) {
    const d = Number(sorted[k]!.t0) - Number(sorted[k - 1]!.t1);
    if (d > JOIN_TOLERANCE) gaps.push(sorted[k]!.idx);
    else if (d < -JOIN_TOLERANCE) overlaps.push(sorted[k]!.idx);
  }
  if (sorted.length === 0) issues.push({ code: "cover", level: "red", scenes: [], text: "There are no scenes yet." });
  else {
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    if (Number(first.t0) > PAUSE_TOLERANCE || Math.abs(Number(last.t1) - ctx.duration) > END_TOLERANCE) {
      issues.push({ code: "cover", level: "red", scenes: [first.idx, last.idx], text: "The scenes do not cover the whole voiceover from start to end." });
    }
  }
  if (gaps.length) issues.push({ code: "gap", level: "red", scenes: gaps, text: `Gap before scene ${names(gaps)}.` });
  if (overlaps.length) issues.push({ code: "overlap", level: "red", scenes: overlaps, text: `Scene ${names(overlaps)} starts before the one before it ends.` });

  // Rule 17.
  const offPause = sorted.filter((s, k) => k > 0 && !onPause(Number(s.t0), ctx.pauses)).map((s) => s.idx);
  if (offPause.length) issues.push({ code: "pause", level: "red", scenes: offPause, text: `Scene ${names(offPause)} does not start on a pause in the voice.` });
  const long = sorted.filter((s) => isStill(s.kind) && seconds(s) > MAX_STILL_SECONDS + 0.001).map((s) => s.idx);
  if (long.length) issues.push({ code: "too_long", level: "red", scenes: long, text: `Scene ${names(long)} is longer than ${MAX_STILL_SECONDS} seconds. Split it.` });

  // Rule 5.
  const clips = sorted.filter((s) => s.kind === "ai_clip").map((s) => s.idx);
  if (clips.length > ctx.aiClipCap) issues.push({ code: "clip_cap", level: "red", scenes: clips, text: `This plan has ${clips.length} AI clips; ${ctx.aiClipCap} ${ctx.aiClipCap === 1 ? "is" : "are"} allowed per video.` });

  // Schema, content rules, rule 2, spelling.
  const schemaBad: number[] = [];
  const contentBad: number[] = [];
  const productBad: number[] = [];
  const spelling = new Map<number, string[]>();
  for (const s of sorted) {
    if (validateSpec(ctx.look, s.kind, s.spec)) schemaBad.push(s.idx);
    let content = false;
    let product = false;
    for (const f of sceneTexts(s)) {
      const c = checkContent(f.text, { ai: f.ai, products: ctx.products });
      if (c.labels.length) content = true;
      if (c.products.length) product = true;
    }
    if (content) contentBad.push(s.idx);
    if (product) productBad.push(s.idx);
    const words = spellingProblems(onScreenTexts(s.spec ?? {}), ctx.script, ctx.brandTerms);
    if (words.length) spelling.set(s.idx, words);
  }
  if (schemaBad.length) issues.push({ code: "schema", level: "red", scenes: schemaBad, text: `Scene ${names(schemaBad)} is not filled in right. Open it and fix it.` });
  if (contentBad.length) issues.push({ code: "content", level: "red", scenes: contentBad, text: `Scene ${names(contentBad)} mentions something the studio does not make content about.` });
  if (productBad.length) issues.push({ code: "product", level: "red", scenes: productBad, text: `Scene ${names(productBad)} asks AI for a real product. Switch it to a real photo.` });
  if (spelling.size) {
    const all = [...new Set([...spelling.values()].flat())];
    issues.push({ code: "spelling", level: "amber", scenes: [...spelling.keys()], text: `Check the spelling on screen: ${all.slice(0, 8).join(", ")}${all.length > 8 ? " …" : ""}.` });
  }

  const has = (c: IssueCode) => issues.find((i) => i.code === c);
  const timing = issues.filter((i) => i.code === "cover" || i.code === "gap" || i.code === "overlap" || i.code === "schema");
  const checks: CheckItem[] = [
    { id: "long", level: long.length ? "red" : "ok", text: `${long.length} scene${long.length === 1 ? "" : "s"} longer than ${MAX_STILL_SECONDS} s`, scenes: long },
    { id: "pause", level: offPause.length ? "red" : "ok", text: `${offPause.length} cut${offPause.length === 1 ? "" : "s"} off a pause`, scenes: offPause },
    { id: "clips", level: clips.length > ctx.aiClipCap ? "red" : "ok", text: `AI clips ${clips.length} of ${ctx.aiClipCap} allowed`, scenes: clips },
    {
      id: "content",
      level: contentBad.length || productBad.length ? "red" : "ok",
      text: contentBad.length || productBad.length ? `Content check: ${[...new Set([...contentBad, ...productBad])].length} scene${[...new Set([...contentBad, ...productBad])].length === 1 ? "" : "s"} to change` : "Content check: clear",
      scenes: [...new Set([...contentBad, ...productBad])].sort((a, b) => a - b),
    },
  ];
  if (timing.length) checks.push({ id: "timing", level: "red", text: timing.map((t) => t.text).join(" "), scenes: [...new Set(timing.flatMap((t) => t.scenes))] });
  if (has("spelling")) checks.push({ id: "spelling", level: "amber", text: has("spelling")!.text, scenes: has("spelling")!.scenes });
  return { issues, checks };
}

/** Red items block sending for approval and approving; the reason names the scenes. */
export function blockingReason(issues: Issue[]): string | null {
  const red = issues.filter((i) => i.level === "red");
  return red.length ? `Fix these first: ${red.map((i) => i.text).join(" ")}` : null;
}
