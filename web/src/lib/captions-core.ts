/**
 * Captions (Phase 5): the four styles are data drawn by the worker's shared renderer (render/captions.py).
 * Pure helpers for the Captions card and tests: option rules (same clamps as the worker) and the in-browser look.
 */

export type CaptionPosition = "bottom" | "middle" | "top";
export type CaptionSize = "S" | "M" | "L";
export type CaptionOptions = { position: CaptionPosition; size: CaptionSize; maxWords: number };

export type CaptionStyleConfig = {
  mode?: "line" | "pop" | "typewriter";
  font?: string;
  sizes?: Partial<Record<CaptionSize, number>>;
  color?: string;
  highlight?: string | null;
  outline?: { color?: string; width?: number } | null;
  box?: { color?: string; opacity?: number; radius?: number } | null;
  position?: CaptionPosition;
  words_per_cue?: number;
  uppercase?: boolean;
};

export type CaptionStyleRow = { id: string; slug: string; name: string; config: CaptionStyleConfig; builtin: boolean };

export const POSITIONS: CaptionPosition[] = ["bottom", "middle", "top"];
export const SIZES: CaptionSize[] = ["S", "M", "L"];
export const MIN_WORDS = 2;
export const MAX_WORDS = 8;
/** Bold pop shows 2–4 words at a time. */
export const POP_MAX_WORDS = 4;
export const PREVIEW_SECONDS = 10;

export const STYLE_BLURB: Record<string, string> = {
  "clean-bar": "White text on a soft dark bar, at the bottom.",
  "bold-pop": "2–4 words at a time; the word being said turns red.",
  "big-outline": "Large white text with a black outline, centre-low.",
  typewriter: "Each line types on as it is said.",
};

const HEX = /^#[0-9a-f]{6}$/i;

/** The words per caption the worker will use for this style and choice (pop clamps to 2–4). */
export function wordsPerCaption(config: CaptionStyleConfig, maxWords: number | null | undefined): number {
  let words = Number(config.words_per_cue) || 8;
  if (maxWords != null && Number.isFinite(maxWords)) words = Math.max(MIN_WORDS, Math.min(MAX_WORDS, Math.round(maxWords)));
  if (config.mode === "pop") words = Math.max(MIN_WORDS, Math.min(POP_MAX_WORDS, words));
  return words;
}

/** Reads stored options (projects.caption_options) with safe defaults from the style. */
export function readOptions(raw: unknown, config: CaptionStyleConfig | null): CaptionOptions {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const position = POSITIONS.includes(o.position as CaptionPosition) ? (o.position as CaptionPosition) : (config?.position ?? "bottom");
  const size = SIZES.includes(o.size as CaptionSize) ? (o.size as CaptionSize) : "M";
  const n = Number(o.max_words);
  const maxWords = Number.isFinite(n) && n >= MIN_WORDS && n <= MAX_WORDS ? Math.round(n) : wordsPerCaption(config ?? {}, null);
  return { position, size, maxWords };
}

/** Stored shape (snake case, matches the worker's options). */
export function toStored(o: CaptionOptions): { position: CaptionPosition; size: CaptionSize; max_words: number } {
  return { position: o.position, size: o.size, max_words: o.maxWords };
}

export function validOptions(o: unknown): o is CaptionOptions {
  const x = o as CaptionOptions;
  return Boolean(x) && POSITIONS.includes(x.position) && SIZES.includes(x.size) && Number.isInteger(x.maxWords) && x.maxWords >= MIN_WORDS && x.maxWords <= MAX_WORDS;
}

/** Groups words into captions of n words (the browser's looping sample; the worker does the real cues). */
export function chunkWords(words: string[], n: number): string[][] {
  const out: string[][] = [];
  for (let k = 0; k < words.length; k += Math.max(1, n)) out.push(words.slice(k, k + Math.max(1, n)));
  return out;
}

function rgba(hex: string, alpha: number): string {
  const h = HEX.test(hex) ? hex : "#18181C";
  const n = parseInt(h.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, alpha))})`;
}

/** Inline CSS for the sample caption at a given card width (1920-wide frame scaled down). */
export function sampleCss(config: CaptionStyleConfig, size: CaptionSize, cardWidth: number): Record<string, string | number> {
  const scale = cardWidth / 1920;
  const px = Math.max(9, Math.round((config.sizes?.[size] ?? 50) * scale));
  const css: Record<string, string | number> = {
    color: HEX.test(config.color ?? "") ? config.color! : "#FFFFFF",
    fontSize: `${px}px`,
    lineHeight: 1.2,
    fontWeight: /ExtraBold/.test(config.font ?? "") ? 800 : /Bold/.test(config.font ?? "") ? 700 : /SemiBold/.test(config.font ?? "") ? 600 : 500,
    textTransform: config.uppercase ? "uppercase" : "none",
  };
  if (config.outline) {
    const w = Math.max(1, Math.round((config.outline.width ?? 4) * scale * 1.5));
    const c = HEX.test(config.outline.color ?? "") ? config.outline.color! : "#000000";
    css.textShadow = [`${w}px 0 ${c}`, `-${w}px 0 ${c}`, `0 ${w}px ${c}`, `0 -${w}px ${c}`, `${w}px ${w}px ${c}`, `-${w}px -${w}px ${c}`, `${w}px -${w}px ${c}`, `-${w}px ${w}px ${c}`].join(", ");
  }
  if (config.box) {
    css.background = rgba(config.box.color ?? "#18181C", config.box.opacity ?? 0.6);
    css.borderRadius = `${Math.max(2, Math.round((config.box.radius ?? 16) * scale * 1.5))}px`;
    css.padding = `${Math.max(2, Math.round(14 * scale * 1.5))}px ${Math.max(4, Math.round(26 * scale * 1.5))}px`;
  }
  return css;
}

export const SAMPLE_LINE = "In 2008 this phone sold out in a single weekend, then vanished.";
