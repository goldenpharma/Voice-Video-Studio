/**
 * Upload pack (Phase 15): the three titles A/B/C for YouTube's A/B test (set in Studio — rule 13). Pure.
 *
 * Checks: length against the channel's limit (default 90 — build decisions step 9), the channel's and the video's
 * "must include" words, United Kingdom spellings (always English (United States)), the content rules, and two titles
 * more than 80% alike ("Variants must be genuinely different to teach anything" — upload skill; a warning only, A15.3).
 */
import ukUs from "@/lib/shared/uk-us.json";
import { checkContent } from "@/lib/content-check";

export type Slot = "A" | "B" | "C";
export const SLOTS: readonly Slot[] = ["A", "B", "C"];
export const SIMILAR_OVER = 0.8;

const PAIRS: Record<string, string> = (ukUs as { pairs: Record<string, string> }).pairs;

/** UK spellings in a text, each with its US spelling ("colour" → "color"). */
export function ukSpellings(text: string): { uk: string; us: string }[] {
  const out: { uk: string; us: string }[] = [];
  for (const m of text.matchAll(/[\p{L}']+/gu)) {
    const w = m[0].toLowerCase().replace(/^'+|'+$/g, "");
    const us = PAIRS[w];
    if (us && !out.some((o) => o.uk === w)) out.push({ uk: w, us });
  }
  return out;
}

function bigrams(s: string): Map<string, number> {
  const t = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
  const m = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** How alike two titles are, 0–1 (Dice coefficient on letter pairs; case and punctuation ignored). */
export function similarity(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  const nx = [...x.values()].reduce((s, v) => s + v, 0);
  const ny = [...y.values()].reduce((s, v) => s + v, 0);
  if (!nx || !ny) return a.trim().toLowerCase() === b.trim().toLowerCase() && a.trim() ? 1 : 0;
  let both = 0;
  for (const [g, n] of x) both += Math.min(n, y.get(g) ?? 0);
  return (2 * both) / (nx + ny);
}

export type TitleInput = { slot: Slot; title: string };
export type TitleCheck = {
  slot: Slot;
  length: number;
  /** Red problems: the title is not ready. */
  problems: string[];
  /** Amber notes: worth a look, never blocking. */
  warnings: string[];
  ok: boolean;
};

export type TitleRules = { maxChars: number; mustInclude: string[] };

export function mustWords(channelWords: string[], projectWords: string[]): string[] {
  const out: string[] = [];
  for (const w of [...channelWords, ...projectWords].map((x) => x.trim()).filter(Boolean)) if (!out.some((o) => o.toLowerCase() === w.toLowerCase())) out.push(w);
  return out;
}

export function checkTitle(title: string, rules: TitleRules): Omit<TitleCheck, "slot" | "warnings"> {
  const t = title.trim();
  const problems: string[] = [];
  if (!t) problems.push("Write a title.");
  if (t.length > rules.maxChars) problems.push(`${t.length} characters — keep it to ${rules.maxChars}.`);
  for (const w of rules.mustInclude) if (t && !t.toLowerCase().includes(w.toLowerCase())) problems.push(`Title must include '${w}'.`);
  for (const s of ukSpellings(t)) problems.push(`Use US spelling: '${s.uk}' → '${s.us}'.`);
  const c = checkContent(t);
  if (c.labels.length) problems.push(`Content rule: ${c.hits.map((h) => `'${h.term}'`).join(", ")} (${c.labels.join(", ")}).`);
  return { length: t.length, problems, ok: problems.length === 0 };
}

/** All three titles: each checked, plus "B is almost the same as A" for pairs more than 80% alike. */
export function checkTitles(titles: TitleInput[], rules: TitleRules): TitleCheck[] {
  const by = new Map(titles.map((t) => [t.slot, t.title]));
  return SLOTS.map((slot, k) => {
    const title = by.get(slot) ?? "";
    const base = checkTitle(title, rules);
    const warnings: string[] = [];
    for (const other of SLOTS.slice(0, k)) {
      const o = by.get(other) ?? "";
      if (title.trim() && o.trim() && similarity(title, o) > SIMILAR_OVER) warnings.push(`${slot} is almost the same as ${other}. A/B tests need clearly different titles.`);
    }
    return { slot, ...base, warnings };
  });
}

/** Step 9: all three titles valid and one preferred. */
export function titlesReady(checks: TitleCheck[], preferred: Slot | null): boolean {
  return checks.length === 3 && checks.every((c) => c.ok) && preferred !== null;
}
