import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { budgetStatus } from "@/lib/budget";
import type { SpendSpec } from "@/lib/job-types";
import { inrPerChar, planVoiceCost, PROVIDERS, budgetLine, type VoiceCostPlan, type VoicePrices, type VoiceProvider } from "@/lib/voice-core";

/** Money for paid voices (conventions C8): estimate → cost tag → reserve before sending → settle with real characters. */

const PRICE_KEYS = ["elevenlabs.tts", "google.chirp3", "sarvam.tts"] as const;

export async function loadVoicePrices(): Promise<VoicePrices> {
  const [{ data }, settings] = await Promise.all([
    studioDb().from("price_table").select("key, price_inr, price_usd, free_units_per_month").in("key", [...PRICE_KEYS]),
    getSettings(),
  ]);
  const rows = (data ?? []) as { key: string; price_inr: number | null; price_usd: number | null; free_units_per_month: number | null }[];
  const out: VoicePrices = {};
  for (const key of PRICE_KEYS) {
    const row = rows.find((r) => r.key === key);
    out[key] = { inrPerChar: inrPerChar(row, settings.usd_inr_rate), freeChars: Number(row?.free_units_per_month ?? 0) || 0 };
  }
  // Defaults when the price rows are missing (Assumed A4.2, A4.3).
  if (!rows.find((r) => r.key === "google.chirp3")) out["google.chirp3"] = { inrPerChar: 0.00003 * settings.usd_inr_rate, freeChars: 1_000_000 };
  if (!rows.find((r) => r.key === "sarvam.tts")) out["sarvam.tts"] = { inrPerChar: 0.0015, freeChars: 0 };
  return out;
}

/** Start of this IST calendar month (the budget month). */
export function istMonthStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600_000);
}

/** Google Chirp characters still free this month (1,000,000 minus characters already used, from the ledger's units). */
export async function googleFreeCharsLeft(prices: VoicePrices, now = new Date()): Promise<number> {
  const free = prices["google.chirp3"]?.freeChars ?? 0;
  if (free <= 0) return 0;
  const { data } = await studioDb()
    .from("cost_ledger")
    .select("units, status, created_at")
    .eq("meter", "paid")
    .eq("provider", "google_chirp")
    .in("status", ["reserved", "final"])
    .gte("created_at", istMonthStart(now).toISOString())
    .limit(5000);
  const used = ((data ?? []) as { units: number | null }[]).reduce((s, r) => s + (Number(r.units) || 0), 0);
  return Math.max(0, free - used);
}

export type VoiceMoney = {
  plan: VoiceCostPlan;
  /** Paid voice and the month's cap is reached: refuse before anything is reserved. */
  blocked: boolean;
  line: { tone: "red" | "amber"; text: string } | null;
  spend: SpendSpec | null;
};

/** Everything the screen and the server need before a paid voice runs. */
export async function voiceMoney(provider: VoiceProvider, chars: number, action: string): Promise<VoiceMoney> {
  const info = PROVIDERS[provider];
  const settings = await getSettings();
  if (!info.paid) {
    return { plan: planVoiceCost({ provider, chars, prices: {}, confirmOverInr: settings.confirm_cost_over_inr }), blocked: false, line: null, spend: null };
  }
  const prices = await loadVoicePrices();
  const freeLeft = provider === "google_chirp" ? await googleFreeCharsLeft(prices) : 0;
  const plan = planVoiceCost({ provider, chars, prices, freeCharsLeft: freeLeft, confirmOverInr: settings.confirm_cost_over_inr });
  const status = await budgetStatus("paid");
  const line = budgetLine(status.level, status.percent, status.capInr);
  return {
    plan,
    blocked: status.level === "stopped",
    line,
    spend: { meter: "paid", provider, action, amountInr: plan.reserveInr },
  };
}

/** What the Voice Studio screen needs to show cost tags and budget lines before anything runs. */
export type VoiceMoneyInfo = {
  prices: VoicePrices;
  googleFreeLeft: number;
  confirmOverInr: number;
  line: { tone: "red" | "amber"; text: string } | null;
  paidBlocked: boolean;
};

export async function voiceMoneyInfo(): Promise<VoiceMoneyInfo> {
  const [prices, settings, status] = await Promise.all([loadVoicePrices(), getSettings(), budgetStatus("paid")]);
  const googleFreeLeft = await googleFreeCharsLeft(prices);
  return {
    prices,
    googleFreeLeft,
    confirmOverInr: settings.confirm_cost_over_inr,
    line: budgetLine(status.level, status.percent, status.capInr),
    paidBlocked: status.level === "stopped",
  };
}
