import { formatINR } from "@/lib/format";

/**
 * Phase 11 — AI pictures and AI clips, the pure part (tested without a database).
 *
 * Prompt assembly (A11.7): style wording + ", " + the member's prompt + the fixed tail that keeps frames free of words
 * and labels (rule 3). Nothing is ever added about people, faces or animals — there is no such rule (build decisions).
 * Money (rule 4): every paint and clip shows its ₹ cost first, is reserved on the paid meter, warns at 80% and stops at
 * the cap. Clips (rule 5): per video, clips used in scenes ≤ the owner's limit, and paid attempts ≤ the attempts limit.
 */

export const PROMPT_TAIL = "16:9, no text, no captions, no watermark, no logo";
export const AI_SCENE_KINDS = ["ai_picture", "ai_clip"] as const;
export const AI_MOVES = [
  { value: "push_in", label: "Push-in" },
  { value: "pull_out", label: "Pull-out" },
  { value: "pan_left", label: "Pan left" },
  { value: "pan_right", label: "Pan right" },
  { value: "sway", label: "Still with sway" },
] as const;
export type AiMove = (typeof AI_MOVES)[number]["value"];
export const CLIP_SECONDS = { min: 4, max: 8, default: 5 } as const;
export const PICTURE_USD_DEFAULT = 0.005;
export const CLIP_USD_PER_SECOND_DEFAULT = 0.06;
export const PAST_RESULTS = 4;
export const PAINTING_LINE = "Painting — about 20 seconds";
export const STYLE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

export type StylePreset = {
  slug: string;
  name: string;
  wording: string;
  seed_wording: string;
  sample_path: string | null;
  enabled: boolean;
  sort: number;
};

/** The words sent to the picture / clip service. The member's prompt is kept as typed (trimmed). */
export function assemblePrompt(styleWording: string | null | undefined, prompt: string): string {
  const parts = [String(styleWording ?? "").trim().replace(/[,\s]+$/, ""), String(prompt ?? "").trim().replace(/[,\s]+$/, ""), PROMPT_TAIL].filter(Boolean);
  return parts.join(", ");
}

/** One picture's cost, rounded UP to 5 paise so the tag never shows less than it costs ($0.005 × ₹95 → ₹0.50). */
export function pictureCost(usd: number, rate: number): { inr: number; usd: number } {
  const u = Number.isFinite(usd) && usd >= 0 ? usd : PICTURE_USD_DEFAULT;
  return { inr: Math.ceil(u * rate * 20 - 1e-9) / 20, usd: u };
}

/** One clip's cost, rounded UP to a whole rupee (5 s × $0.06 × ₹95 = ₹28.50 → ₹29). */
export function clipCost(seconds: number, usdPerSecond: number, rate: number): { inr: number; usd: number } {
  const u = (Number.isFinite(usdPerSecond) && usdPerSecond >= 0 ? usdPerSecond : CLIP_USD_PER_SECOND_DEFAULT) * clipSeconds(seconds);
  return { inr: Math.ceil(u * rate - 1e-9), usd: Math.round(u * 10000) / 10000 };
}

export function clipSeconds(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return CLIP_SECONDS.default;
  return Math.min(CLIP_SECONDS.max, Math.max(CLIP_SECONDS.min, n));
}

/** Pictures an AI-painted video needs before it is planned: about one every 6 seconds (scenes run 3–12 s). */
export function estimatePictures(durationSeconds: number): number {
  return durationSeconds > 0 ? Math.max(1, Math.ceil(durationSeconds / 6)) : 0;
}

/** "About 120 pictures × ₹0.50 = ₹60. This month's budget left: ₹940." */
export function paintedEstimate(pictures: number, unitInr: number, leftInr: number | null): string {
  const n = Math.max(0, Math.round(pictures));
  const total = Math.round(n * unitInr * 100) / 100;
  const left = leftInr === null ? "" : ` This month's budget left: ${formatINR(Math.max(0, leftInr))}.`;
  return `About ${n} picture${n === 1 ? "" : "s"} × ${formatINR(unitInr)} = ${formatINR(total)}.${left}`;
}

/** How many of `count` items of `unitInr` fit in what is left of the month (null cap = all). */
export function batchFit(count: number, unitInr: number, leftInr: number | null): number {
  if (leftInr === null) return count;
  if (unitInr <= 0) return count;
  return Math.max(0, Math.min(count, Math.floor((leftInr + 1e-9) / unitInr)));
}

export type BudgetNote = { level: "ok" | "warn" | "stopped"; line: string | null };

/** The amber 80% note or the red stop line for AI buttons (rule 4). */
export function budgetNote(level: "ok" | "warn" | "stopped", percent: number): BudgetNote {
  if (level === "stopped") return { level, line: "This month's budget is used up, so AI pictures and clips are stopped. The owner can raise the limit in Settings." };
  if (level === "warn") return { level, line: `${Math.round(percent)}% of this month's budget is used.` };
  return { level, line: null };
}

/** Would this cost cross the cap? (The server's reserve is the real check; this keeps the button honest.) */
export function wouldCross(costInr: number, spentInr: number, capInr: number | null): boolean {
  return capInr !== null && spentInr + costInr > capInr + 1e-9;
}

export type ClipCapInput = {
  cap: number;
  /** Scenes of this video's current plan that use an AI clip, other than this scene. */
  usedElsewhere: number;
  /** Does this scene already use a clip? (making again replaces it, so it does not count twice) */
  usedHere: boolean;
  attempts: number;
  attemptCap: number;
};

export type ClipCapState = { canMake: boolean; usedLine: string; attemptsLeft: number; attemptsLine: string; reason: string | null };

/** Rule 5: clips used in scenes ≤ the per-video limit, plus a hard limit on paid attempts per video. */
export function clipCapState(i: ClipCapInput): ClipCapState {
  const cap = Math.max(0, Math.floor(i.cap));
  const used = i.usedElsewhere + (i.usedHere ? 1 : 0);
  const attemptsLeft = Math.max(0, Math.floor(i.attemptCap) - Math.max(0, i.attempts));
  const usedLine = `AI clips in this video: ${used} of ${cap} allowed`;
  const attemptsLine = `Attempts left: ${attemptsLeft}`;
  let reason: string | null = null;
  if (cap === 0) reason = "AI clips are switched off for videos (limit 0). Ask the owner to raise the limit.";
  else if (i.usedElsewhere >= cap) reason = `This video already has its ${cap} AI clip${cap === 1 ? "" : "s"}. Remove it or ask the owner to raise the limit.`;
  else if (attemptsLeft <= 0) reason = `This video has used its ${Math.floor(i.attemptCap)} paid clip attempts.`;
  return { canMake: reason === null, usedLine, attemptsLeft, attemptsLine, reason };
}

/** Paid clip attempts: generations that were sent (refused-before-sending ones cost nothing and do not count). */
export function countsAsAttempt(g: { kind: string; status: string; cost_inr: number | null }): boolean {
  if (g.kind !== "clip") return false;
  if (g.status === "queued" || g.status === "running" || g.status === "done") return true;
  return g.status === "failed" && Number(g.cost_inr) > 0;
}

/** Plain words for a style card: the slug as a name when the preset row is gone. */
export function styleName(presets: Pick<StylePreset, "slug" | "name">[], slug: string | null | undefined): string {
  if (!slug) return "";
  return presets.find((p) => p.slug === slug)?.name ?? slug.replace(/-/g, " ");
}

/** The style used for a scene: the scene's own, else the project's painted style, else the first enabled preset. */
export function pickStyle(presets: StylePreset[], sceneStyle: unknown, projectStyle: string | null): StylePreset | null {
  const on = presets.filter((p) => p.enabled).sort((a, b) => a.sort - b.sort);
  const want = [typeof sceneStyle === "string" ? sceneStyle : null, projectStyle].filter((x): x is string => Boolean(x));
  for (const w of want) {
    const hit = on.find((p) => p.slug === w || p.name.toLowerCase() === w.toLowerCase());
    if (hit) return hit;
  }
  return on[0] ?? null;
}

/** "AI pictures: 96 of 120 painted". */
export function paintedLine(ready: number, needed: number): string {
  return `AI pictures: ${ready} of ${needed} painted`;
}
