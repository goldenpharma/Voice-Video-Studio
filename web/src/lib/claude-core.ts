/**
 * Claude money rules without any wiring (pure, safe for the browser). The owner's Claude API credit has its own
 * meter (`claude`), separate from the ₹1,000 cap for other paid services (build decisions).
 *
 * Estimate before a run = ((prompt characters ÷ 4 + web searches × 3,000) × input price)
 * + (max output tokens × output price) + (web searches × search price), converted at the ₹/$ rate.
 * Each web search feeds its results back in as input (about 3,000 tokens), so a search run is not under-quoted.
 */
import { computeBudgetStatus, type BudgetLevel } from "@/lib/budget-status";
import { formatINR, formatUSD } from "@/lib/format";

export type ClaudePrices = {
  model: string;
  inPerMtok: number;
  outPerMtok: number;
  searchPer1000: number;
  usdInrRate: number;
};

export type ClaudeEstimateInput = { promptChars: number; maxTokens: number; searches?: number };

/** Input tokens allowed for the results each web search feeds back into the answer. */
export const SEARCH_INPUT_TOKENS = 3000;

/** Characters per token for estimates. Sonnet 5.5's tokenizer and our JSON-heavy prompts give about 3 (11/12/2026:
 *  a scene plan estimated at 4 came in at nearly twice the estimate). Real costs are always settled from usage. */
export const CHARS_PER_TOKEN = 3;

export function estimateClaudeUsd(e: ClaudeEstimateInput, p: ClaudePrices): number {
  const inTokens = Math.max(0, e.promptChars) / CHARS_PER_TOKEN + Math.max(0, e.searches ?? 0) * SEARCH_INPUT_TOKENS;
  const usd = (inTokens * p.inPerMtok) / 1e6 + (Math.max(0, e.maxTokens) * p.outPerMtok) / 1e6 + (Math.max(0, e.searches ?? 0) * p.searchPer1000) / 1000;
  return Math.round(usd * 1e6) / 1e6;
}

export function estimateClaudeInr(e: ClaudeEstimateInput, p: ClaudePrices): number {
  return Math.round(estimateClaudeUsd(e, p) * p.usdInrRate * 100) / 100;
}

/** "About ₹38 from your Claude credit" (+ " — 12 web searches" when the run searches the web). */
export function claudeCostLine(inr: number, searches = 0): string {
  const base = `About ${formatINR(Math.max(inr, 0.01))} from your Claude credit`;
  return searches > 0 ? `${base} — ${searches} web search${searches === 1 ? "" : "es"}` : base;
}

/** "$3.20 of $100 used" for the Claude credit pill. */
export function creditPill(spentInr: number, capInr: number, usdInrRate: number): string {
  const rate = usdInrRate > 0 ? usdInrRate : 95;
  return `${formatUSD(spentInr / rate)} of ${formatUSD(capInr / rate)} used`;
}

export type ClaudeState = {
  level: BudgetLevel;
  percent: number;
  /** Amber at the warning level, red when the credit limit is reached. */
  line: { tone: "amber" | "red"; text: string } | null;
};

export const CLAUDE_LIMIT_REACHED = "Claude credit limit reached. The owner can raise it in Settings.";

export function claudeState(spentInr: number, capInr: number, warnPercent: number): ClaudeState {
  const s = computeBudgetStatus(spentInr, capInr, warnPercent);
  if (s.level === "stopped") return { ...s, line: { tone: "red", text: CLAUDE_LIMIT_REACHED } };
  if (s.level === "warn") return { ...s, line: { tone: "amber", text: `You have used ${Math.floor(s.percent)}% of your Claude credit this month.` } };
  return { ...s, line: null };
}

/** True when this run would go over the credit limit (the server refuses it before anything is sent). */
export function wouldCross(spentInr: number, capInr: number, estimateInr: number): boolean {
  return spentInr + estimateInr > capInr;
}

/** Default output room per Claude job (also used for the estimate). */
export const CLAUDE_MAX_TOKENS = {
  "llm.angles": 2500,
  "llm.titles": 800,
  "llm.rewrite_line": 600,
  "llm.fact_list": 4000,
  "llm.fact_check": 3000,
  "llm.key_test": 5,
  "llm.shorts_pick": 1200,
  "llm.description_bits": 1200,
} as const;

/** Output room for one script part: about half the words × 1.6 tokens + room for the facts list. */
export function scriptPartMaxTokens(targetWords: number): number {
  return Math.min(16000, Math.round((targetWords / 2) * 1.6) + 2500);
}

/** Output room for a whole automatic script (Phase A2): the words × 1.6 tokens + room for the facts list. */
export function autoScriptMaxTokens(targetWords: number): number {
  return Math.min(24000, Math.round(Math.max(0, targetWords) * 1.6) + 2500);
}

/** Fact check: batches of 4 facts, one answer of up to 3,000 tokens each, up to 3 searches per fact. */
export function factCheckPlan(facts: number): { batches: number; maxTokens: number; searches: number } {
  const batches = Math.ceil(Math.max(0, facts) / 4);
  return { batches, maxTokens: batches * CLAUDE_MAX_TOKENS["llm.fact_check"], searches: facts * 3 };
}
