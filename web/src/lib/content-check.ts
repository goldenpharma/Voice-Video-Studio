/**
 * Content check v2 (Phase 7): one check for every prompt and on-screen text field. Pure (safe for the browser);
 * the server runs the same check again before saving or generating (lib/content-check-server.ts).
 *
 * - Content rules still in force (conventions C10): gambling, alcohol, dating, magic or fortune telling, idol
 *   stories, immodest images, interest-based (riba) products. A hit blocks Save/Generate until the text changes.
 * - Rule 2: an AI picture or AI clip prompt that names a real product or brand is blocked, with the offer to switch
 *   the scene to a real photo.
 * - There is NO check and no warning for people, faces or animals (removed by the owner on 09/12/2026).
 */
import devices from "@/lib/shared/device-brands.json";
import { findContentHits, type ContentHit } from "@/lib/content-rules";

export const CONTENT_RULES_LIST =
  "gambling, alcohol, dating, magic or fortune telling, idol stories, immodest images, interest-based (riba) products";

export const PRODUCT_MESSAGE = "Real products must be real photos, not AI. Switch this scene to a photo?";

export const DEVICE_TERMS: string[] = devices.terms;

export type ContentCheck = {
  /** Save/Generate must stay disabled. */
  blocked: boolean;
  hits: ContentHit[];
  labels: string[];
  /** Red line under the box, or null. */
  message: string | null;
  /** Real products named in an AI prompt (rule 2). */
  products: string[];
  /** Amber line for AI prompts that name a real product, or null. */
  productMessage: string | null;
};

function listLabels(labels: string[]): string {
  return labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** "This mentions alcohol. The studio does not make content about: …" */
export function contentMessage(labels: string[]): string {
  return `This mentions ${listLabels(labels)}. The studio does not make content about: ${CONTENT_RULES_LIST}.`;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const termRe = (t: string) => new RegExp(`(?<![\\p{L}\\p{N}])${t.trim().split(/[\s-]+/).map(escape).join("[\\s-]+")}(?![\\p{L}\\p{N}])`, "iu");

/**
 * Product names found in a script: words with a capital inside (iPhone, iDEN, BlackBerry), hyphenated names
 * (N-Gage, T-Mobile) and short model codes (N95, V3). Plan A7.6.
 */
export function scriptProducts(script: string): string[] {
  const out = new Set<string>();
  const patterns = [/(?<![\p{L}\p{N}])[a-z]+[A-Z][A-Za-z0-9]*(?![\p{L}\p{N}])/gu, /(?<![\p{L}\p{N}])[A-Z][A-Za-z]*-[A-Z][A-Za-z0-9]+(?![\p{L}\p{N}])/gu, /(?<![\p{L}\p{N}])[A-Z]{1,3}\d{1,4}[a-z]?(?![\p{L}\p{N}])/gu, /(?<![\p{L}\p{N}])[A-Z][a-z]+[A-Z][A-Za-z]+(?![\p{L}\p{N}])/gu];
  for (const re of patterns) for (const m of script.matchAll(re)) out.add(m[0]);
  return [...out].slice(0, 200);
}

/** Everything that counts as a real product for rule 2: bundled device list + channel brand spellings + script names. */
export function productTerms(brandTerms: string[] = [], script = ""): string[] {
  const all = [...DEVICE_TERMS, ...brandTerms.map((b) => b.trim()).filter((b) => b.length >= 2), ...scriptProducts(script)];
  const seen = new Set<string>();
  return all.filter((t) => {
    const k = t.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Real products named in the text (longest names first, each reported once). */
export function findProducts(text: string, terms: string[]): string[] {
  if (!text.trim()) return [];
  const found: string[] = [];
  for (const t of [...terms].sort((a, b) => b.length - a.length)) {
    if (termRe(t).test(text) && !found.some((f) => f.toLowerCase().includes(t.toLowerCase()))) found.push(t);
  }
  return found;
}

/**
 * The check for one text box. `ai` = this text is an AI picture/clip prompt (rule 2 applies).
 * People, faces and animals are never checked.
 */
export function checkContent(text: string, opts: { ai?: boolean; products?: string[] } = {}): ContentCheck {
  const hits = findContentHits(text ?? "");
  const labels = [...new Set(hits.map((h) => h.label === "riba (interest-based) products" ? "interest-based (riba) products" : h.label))];
  const products = opts.ai ? findProducts(text ?? "", opts.products ?? DEVICE_TERMS) : [];
  return {
    blocked: labels.length > 0 || products.length > 0,
    hits,
    labels,
    message: labels.length ? contentMessage(labels) : null,
    products,
    productMessage: products.length ? PRODUCT_MESSAGE : null,
  };
}

/** Checks several fields at once; the first problem in plain words, or null. */
export function firstProblem(fields: { where: string; text: string; ai?: boolean }[], products: string[]): { where: string; check: ContentCheck } | null {
  for (const f of fields) {
    const c = checkContent(f.text, { ai: f.ai, products });
    if (c.blocked) return { where: f.where, check: c };
  }
  return null;
}
