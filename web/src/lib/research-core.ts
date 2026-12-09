/**
 * Research section rules without any wiring (pure, safe for the browser): session state, the "search first"
 * rule, script length against the channel minimum, and what Create video needs.
 */
import type { ResultRow } from "@/lib/youtube-core";
import type { LineHit } from "@/lib/content-rules";
import type { ClaudePrices } from "@/lib/claude-core";

export const RESEARCH_KINDS = ["search", "transcripts", "angles", "titles", "script_part", "rewrite_line", "similarity", "fact_list", "fact_check"] as const;
export type ResearchKind = (typeof RESEARCH_KINDS)[number];

/** A search counts for 24 hours (plan: angles, titles and script refuse to run without one). */
export const SEARCH_FRESH_MS = 24 * 60 * 60 * 1000;
export const SEARCH_FIRST_MESSAGE = "Search YouTube first";

export type Angle = { angle: string; why_not_covered: string; nearest_video_ids: string[]; content_labels: string[] };
export type TitleRow = { slot: "A" | "B" | "C"; title: string; content_labels: string[] };
export type FactDraft = { claim: string; line: string };
export type SimilarityMatch = { line_index: number; line: string; competitor_line: string; video_id: string; title: string; percent: number; run: number };

export type ResearchState = {
  step: number;
  results: ResultRow[];
  coverage: string;
  /** Normalised topic of the last search and when it ran. */
  searchedTopic: string;
  searchedAt: string | null;
  angles: Angle[];
  angle: string;
  titles: TitleRow[];
  preferred: "A" | "B" | "C" | null;
  why: string;
  targetMinutes: number;
  part1: string;
  part2: string;
  /** The script as the member last saved it (part 1 + part 2, edited). */
  script: string;
  facts: FactDraft[];
  similarity: { matches: SimilarityMatch[]; ignored: number[]; compared: number; checkedAt: string | null } | null;
  /** The newest job per kind (the page shows its progress). */
  jobs: Partial<Record<ResearchKind, string>>;
};

export const EMPTY_STATE: ResearchState = {
  step: 1,
  results: [],
  coverage: "",
  searchedTopic: "",
  searchedAt: null,
  angles: [],
  angle: "",
  titles: [],
  preferred: null,
  why: "",
  targetMinutes: 10,
  part1: "",
  part2: "",
  script: "",
  facts: [],
  similarity: null,
  jobs: {},
};

export function readState(v: unknown): ResearchState {
  const s = v && typeof v === "object" ? (v as Partial<ResearchState>) : {};
  return {
    ...EMPTY_STATE,
    ...s,
    results: Array.isArray(s.results) ? s.results : [],
    angles: Array.isArray(s.angles) ? s.angles : [],
    titles: Array.isArray(s.titles) ? s.titles : [],
    facts: Array.isArray(s.facts) ? s.facts : [],
    jobs: s.jobs && typeof s.jobs === "object" ? s.jobs : {},
    step: Math.min(7, Math.max(1, Number(s.step) || 1)),
    targetMinutes: Math.min(60, Math.max(1, Number(s.targetMinutes) || 10)),
  };
}

/** Same topic text, ignoring case, spacing and punctuation at the ends. */
export function topicKey(topic: string): string {
  return topic
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "")
    .trim();
}

export type SearchRun = { kind: string; status: string; created_at: string; input: unknown };

/** True when a finished YouTube search for this exact topic ran in the last 24 hours. */
export function hasRecentSearch(runs: SearchRun[], topic: string, now: Date = new Date()): boolean {
  const key = topicKey(topic);
  if (!key) return false;
  return runs.some((r) => {
    if (r.kind !== "search" || r.status !== "done") return false;
    const t = Date.parse(r.created_at);
    if (!Number.isFinite(t) || now.getTime() - t > SEARCH_FRESH_MS) return false;
    const input = (r.input ?? {}) as { topic_key?: unknown };
    return input.topic_key === key;
  });
}

/** Words that are spoken: chapter headings (lines starting with #) do not count. */
export function scriptWords(text: string): number {
  return text
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith("#"))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
}

export type LengthRules = { min_length_seconds: number; min_words: number | null; words_per_minute: number };

/** The channel minimum in words: the bigger of "at least N words" and the minimum length at the reading speed. */
export function minWordsFor(ch: LengthRules): number {
  const wpm = ch.words_per_minute > 0 ? ch.words_per_minute : 179;
  return Math.max(ch.min_words ?? 0, Math.ceil((Math.max(0, ch.min_length_seconds) / 60) * wpm));
}

export function minutesFor(words: number, wpm: number): number {
  return Math.round((words / (wpm > 0 ? wpm : 179)) * 10) / 10;
}

export function lengthLine(words: number, ch: LengthRules): string {
  return `${words.toLocaleString("en-IN")} words · about ${minutesFor(words, ch.words_per_minute)} minutes`;
}

/** Create video is allowed only when the script reaches the channel minimum; the reason shows the numbers. */
export function createVideoCheck(script: string, ch: LengthRules, titles: TitleRow[]): { ok: true } | { ok: false; reason: string } {
  const words = scriptWords(script);
  const need = minWordsFor(ch);
  if (!script.trim()) return { ok: false, reason: "Write the script first (step 5)." };
  if (words < need) return { ok: false, reason: `The script has ${words.toLocaleString("en-IN")} words; this channel needs at least ${need.toLocaleString("en-IN")}.` };
  if (!titles.some((t) => t.title.trim())) return { ok: false, reason: "Add at least one title first (step 4)." };
  return { ok: true };
}

export function joinParts(part1: string, part2: string): string {
  return [part1.trim(), part2.trim()].filter(Boolean).join("\n\n");
}

/** Similarity rows still to look at (not ignored). */
export function openMatches(s: ResearchState["similarity"]): SimilarityMatch[] {
  if (!s) return [];
  const ignored = new Set(s.ignored);
  return s.matches.filter((m) => !ignored.has(m.line_index));
}

export function similarityLine(s: ResearchState["similarity"]): { tone: "green" | "amber"; text: string } | null {
  if (!s) return null;
  const n = openMatches(s).length;
  if (n === 0) return { tone: "green", text: "0 lines are too close" };
  return { tone: "amber", text: n === 1 ? "1 line is too close to a competitor" : `${n} lines are too close to a competitor` };
}

/** Replaces one exact sentence of the script with its rewrite (first match only). */
export function replaceLine(script: string, oldLine: string, newLine: string): string {
  const i = script.indexOf(oldLine);
  if (i < 0 || !oldLine) return script;
  return script.slice(0, i) + newLine + script.slice(i + oldLine.length);
}

export const STEP_LABELS = ["Search YouTube", "Pick competitors", "Topic and angle", "Titles", "Script", "Similarity check", "Create video"] as const;

export type ContentHitsView = LineHit[];

// ---------------------------------------------------------------- cost tags before each Claude button

/** Rough prompt size the server will send: job input + rules and prompt text (same as the server's quote). */
const PROMPT_OVERHEAD = 6000;

export type ButtonCosts = { angles: number; titles: number; part1: number; part2: number; rewrite: number };

export function researchCosts(
  s: Pick<ResearchState, "results" | "script" | "part1" | "targetMinutes">,
  ch: { words_per_minute: number },
  transcriptChars: number,
  prices: ClaudePrices,
  est: (e: { promptChars: number; maxTokens: number; searches?: number }, p: ClaudePrices) => number,
  maxTokens: { angles: number; titles: number; rewrite: number; part: (words: number) => number },
): ButtonCosts {
  const results = JSON.stringify(s.results.slice(0, 25).map((r) => [r.id, r.title, r.channelTitle, r.views, r.publishedAt])).length;
  const words = Math.round(s.targetMinutes * (ch.words_per_minute || 179));
  const base = results + PROMPT_OVERHEAD;
  return {
    angles: est({ promptChars: base + transcriptChars, maxTokens: maxTokens.angles }, prices),
    titles: est({ promptChars: base, maxTokens: maxTokens.titles }, prices),
    part1: est({ promptChars: base + transcriptChars, maxTokens: maxTokens.part(words) }, prices),
    part2: est({ promptChars: base + transcriptChars + Math.max(s.part1.length, words * 3), maxTokens: maxTokens.part(words) }, prices),
    rewrite: est({ promptChars: PROMPT_OVERHEAD + Math.min(s.script.length, 3000) + 600, maxTokens: maxTokens.rewrite }, prices),
  };
}
