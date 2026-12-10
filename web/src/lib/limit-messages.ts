/**
 * One set of limit messages for the whole app (Phase 17, rule 4): the banner under the top bar at 80% (amber,
 * dismissible for the day) and at 100% (red, not dismissible), for paid services on every screen and for the Claude
 * credit on screens that have Claude buttons. Pure — safe for the browser and tests.
 */
import { formatINR, formatUSD } from "@/lib/format";
import type { MeterReading } from "@/lib/budget-status";

export type LimitBanner = { meter: "paid" | "claude"; tone: "amber" | "red"; text: string; dismissible: boolean };

export function paidWarnText(capInr: number, percent = 80): string {
  return `You have used ${Math.min(99, Math.floor(percent))}% of this month's ${formatINR(capInr)} for paid services.`;
}
export function paidStopText(capInr: number): string {
  return `This month's ${formatINR(capInr)} limit is reached. Paid voices, AI pictures, AI clips and AI music are stopped. Free tools still work. The owner can raise the limit in Settings.`;
}
export function claudeWarnText(capUsd: number, percent = 80): string {
  return `You have used ${Math.min(99, Math.floor(percent))}% of this month's ${formatUSD(capUsd)} Claude credit.`;
}
export function claudeStopText(capUsd: number): string {
  return `This month's ${formatUSD(capUsd)} Claude credit is used up. Claude buttons are stopped. Everything else still works. The owner can raise the limit in Settings.`;
}

/** Screens with Claude buttons (research, fact check, scene plans, titles and description, Shorts picks). */
const CLAUDE_SCREENS = ["/research", "/projects/", "/shorts"];

export function hasClaudeButtons(pathname: string): boolean {
  return CLAUDE_SCREENS.some((p) => pathname === p.replace(/\/$/, "") || pathname.startsWith(p));
}

export function limitBanners(meters: { paid: MeterReading; claude: MeterReading } | null, pathname: string): LimitBanner[] {
  if (!meters) return [];
  const out: LimitBanner[] = [];
  const { paid, claude } = meters;
  if (paid.capInr !== null) {
    if (paid.level === "stopped") out.push({ meter: "paid", tone: "red", text: paidStopText(paid.capInr), dismissible: false });
    else if (paid.level === "warn") out.push({ meter: "paid", tone: "amber", text: paidWarnText(paid.capInr, paid.percent), dismissible: true });
  }
  if (claude.capInr !== null && hasClaudeButtons(pathname)) {
    const rate = claude.usdRate && claude.usdRate > 0 ? claude.usdRate : 95;
    const capUsd = Math.round((claude.capInr / rate) * 100) / 100;
    if (claude.level === "stopped") out.push({ meter: "claude", tone: "red", text: claudeStopText(capUsd), dismissible: false });
    else if (claude.level === "warn") out.push({ meter: "claude", tone: "amber", text: claudeWarnText(capUsd, claude.percent), dismissible: true });
  }
  return out;
}

/** "2026-12-16" in IST — an amber banner dismissed today comes back tomorrow. */
export function istDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export function dismissKey(meter: "paid" | "claude", now: Date = new Date()): string {
  return `dhamaka-limit-dismissed-${meter}-${istDay(now)}`;
}
