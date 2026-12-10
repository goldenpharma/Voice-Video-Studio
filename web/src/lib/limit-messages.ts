/**
 * The one set of limit messages (Phase 17): the banner under the top bar and the short note beside paid or Claude
 * buttons all use these words. Amber at the warning level (80% by default); red at the limit.
 */
import { formatINR, formatUSD } from "@/lib/format";
import type { BudgetLevel } from "@/lib/budget-status";

export type LimitLine = { tone: "amber" | "red"; text: string };

export function paidLimitLine(level: BudgetLevel, percent: number, capInr: number | null): LimitLine | null {
  if (capInr === null) return null;
  if (level === "stopped") {
    return {
      tone: "red",
      text: `This month's ${formatINR(capInr)} limit is reached. Paid voices, AI pictures, AI clips and AI music are stopped. Free tools still work. The owner can raise the limit in Settings.`,
    };
  }
  if (level === "warn") return { tone: "amber", text: `You have used ${Math.min(99, Math.floor(percent))}% of this month's ${formatINR(capInr)} for paid services.` };
  return null;
}

export function claudeLimitLine(level: BudgetLevel, percent: number, capUsd: number): LimitLine | null {
  if (level === "stopped") {
    return {
      tone: "red",
      text: `This month's ${formatUSD(capUsd)} Claude credit is used up. Claude buttons are stopped. Everything else still works. The owner can raise the limit in Settings.`,
    };
  }
  if (level === "warn") return { tone: "amber", text: `You have used ${Math.min(99, Math.floor(percent))}% of this month's ${formatUSD(capUsd)} Claude credit.` };
  return null;
}

/** Screens that have Claude buttons (research, fact check, scene plans, upload suggestions, Shorts picks). */
export function hasClaudeButtons(pathname: string): boolean {
  return pathname === "/research" || pathname.startsWith("/research/") || pathname.startsWith("/projects/") || pathname === "/shorts" || pathname.startsWith("/shorts/");
}
