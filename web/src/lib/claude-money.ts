import "server-only";
import { inPretend } from "@/lib/pretend";
import { getSettings } from "@/lib/settings";
import { monthSpend, capFor } from "@/lib/meters";
import type { SpendSpec } from "@/lib/job-types";
import { claudeCostLine, claudeState, creditPill, estimateClaudeInr, estimateClaudeUsd, wouldCross, type ClaudeEstimateInput, type ClaudePrices, type ClaudeState } from "@/lib/claude-core";

/** The Claude meter's money path (conventions C8): estimate → cost tag → reserve on `claude` → settle with real tokens. */

export async function loadClaudePrices(): Promise<ClaudePrices> {
  const s = await getSettings();
  return {
    model: s.claude_model,
    inPerMtok: s.claude_price_in_usd_per_mtok,
    outPerMtok: s.claude_price_out_usd_per_mtok,
    searchPer1000: s.claude_search_usd_per_1000,
    usdInrRate: s.usd_inr_rate,
  };
}

export type ClaudeMeter = ClaudeState & { spentInr: number; capInr: number; pill: string; confirmOverInr: number; prices: ClaudePrices };

/** The Claude credit as the screens show it: pill, amber/red line, and the prices for cost tags. */
export async function claudeMeter(): Promise<ClaudeMeter> {
  const s = await getSettings();
  const spentInr = await monthSpend("claude");
  const capInr = capFor("claude", s) ?? 0;
  return {
    ...claudeState(spentInr, capInr, s.budget_warn_percent, s.usd_inr_rate),
    spentInr,
    capInr,
    pill: creditPill(spentInr, capInr, s.usd_inr_rate),
    confirmOverInr: s.confirm_cost_over_inr,
    prices: {
      model: s.claude_model,
      inPerMtok: s.claude_price_in_usd_per_mtok,
      outPerMtok: s.claude_price_out_usd_per_mtok,
      searchPer1000: s.claude_search_usd_per_1000,
      usdInrRate: s.usd_inr_rate,
    },
  };
}

export type ClaudeQuote =
  | { ok: true; usd: number; inr: number; line: string; spend: SpendSpec; prices: ClaudePrices }
  | { ok: false; reason: "cap_reached"; message: string };

/** Works out the cost before a run and refuses one that would cross the Claude credit limit. */
export async function quoteClaude(action: string, e: ClaudeEstimateInput): Promise<ClaudeQuote> {
  const m = await claudeMeter();
  const usd = estimateClaudeUsd(e, m.prices);
  const inr = estimateClaudeInr(e, m.prices);
  if (!inPretend() && (m.level === "stopped" || wouldCross(m.spentInr, m.capInr, inr))) {
    return { ok: false, reason: "cap_reached", message: m.level === "stopped" ? "Claude credit limit reached. The owner can raise it in Settings." : "This would go over your Claude credit limit, so it was stopped. The owner can raise the limit in Settings." };
  }
  return { ok: true, usd, inr, line: claudeCostLine(inr, e.searches ?? 0), spend: { meter: "claude", provider: "anthropic", action, amountInr: inr, amountUsd: usd }, prices: m.prices };
}
