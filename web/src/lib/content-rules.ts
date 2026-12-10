import rules from "@/lib/shared/content-rules.json";

/**
 * Content rules still in force for generated content (conventions C10): no gambling, alcohol, dating,
 * magic/fortune telling, idol stories, immodest images or riba products. Pure (safe for the browser).
 * The term list lives in shared/content-rules.json (copied to web/src/lib/shared and mirrored for the worker).
 * Matching is whole-word and case-insensitive; a hit inside an allowed phrase ("spirit level") is ignored.
 * Hits are shown to the member, never silently removed.
 */

export type ContentCategory = keyof typeof rules.categories;

export type ContentHit = {
  category: ContentCategory;
  /** Plain words for the screen ("gambling", "magic or fortune telling"). */
  label: string;
  /** The words as they appear in the text. */
  term: string;
  start: number;
  end: number;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A term's words may be split by spaces or a hyphen; letters and digits around it must not continue the word. */
const phrase = (t: string) => t.trim().split(/[\s-]+/).map(escape).join("[\\s-]+");
const wrap = (src: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, "giu");

type Compiled = { category: ContentCategory; label: string; re: RegExp };

const COMPILED: Compiled[] = (Object.keys(rules.categories) as ContentCategory[]).map((category) => {
  const c = rules.categories[category];
  // Longest first so "black magic" wins over "magic".
  const terms = [...c.terms].sort((a, b) => b.length - a.length);
  return { category, label: c.label, re: wrap(terms.map(phrase).join("|")) };
});

const ALLOW = wrap([...rules.allow].sort((a, b) => b.length - a.length).map(phrase).join("|"));

function allowedSpans(text: string): [number, number][] {
  const spans: [number, number][] = [];
  for (const m of text.matchAll(ALLOW)) spans.push([m.index!, m.index! + m[0].length]);
  return spans;
}

/** Every content-rule hit in the text, in reading order. */
export function findContentHits(text: string): ContentHit[] {
  if (!text) return [];
  const allowed = allowedSpans(text);
  const hits: ContentHit[] = [];
  for (const c of COMPILED) {
    for (const m of text.matchAll(c.re)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (allowed.some(([a, b]) => start >= a && end <= b)) continue;
      hits.push({ category: c.category, label: c.label, term: m[0], start, end });
    }
  }
  return hits.sort((a, b) => a.start - b.start || b.end - a.end);
}

export type LineHit = { line: string; lineIndex: number; labels: string[]; terms: string[] };

/** Groups hits by line, for the amber card ("This line mentions gambling"). Blank lines are skipped. */
export function contentHitsByLine(text: string): LineHit[] {
  const out: LineHit[] = [];
  text.split("\n").forEach((line, lineIndex) => {
    const hits = findContentHits(line);
    if (hits.length === 0) return;
    out.push({
      line: line.trim(),
      lineIndex,
      labels: [...new Set(hits.map((h) => h.label))],
      terms: [...new Set(hits.map((h) => h.term.toLowerCase()))],
    });
  });
  return out;
}

/** "This line mentions gambling" / "This line mentions alcohol and dating". */
export function mentionsSentence(labels: string[]): string {
  if (labels.length === 0) return "";
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `This line mentions ${list}.`;
}

export const CONTENT_RULE_LABELS: string[] = (Object.keys(rules.categories) as ContentCategory[]).map((k) => rules.categories[k].label);
