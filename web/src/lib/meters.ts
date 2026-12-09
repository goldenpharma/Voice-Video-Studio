import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { computeBudgetStatus, type MeterReading } from "@/lib/budget-status";
import type { StudioSettings } from "@/lib/settings-schema";

export async function monthSpend(meter: "paid" | "claude" | "modal"): Promise<number> {
  const { data, error } = await studioDb().rpc("month_spend", { p_meter: meter });
  if (error) throw new Error("Could not read this month's spend");
  return Number(data ?? 0);
}

export function capFor(meter: "paid" | "claude" | "modal", s: StudioSettings): number | null {
  if (meter === "paid") return s.budget_cap_inr;
  if (meter === "claude") return s.claude_cap_usd * s.usd_inr_rate;
  return null;
}

/** Paid and Claude meters for the sidebar and the Budget tab. */
export async function readMeters(settings?: StudioSettings): Promise<{ paid: MeterReading; claude: MeterReading; modal: MeterReading }> {
  const s = settings ?? (await getSettings());
  const [paid, claude, modal] = await Promise.all([monthSpend("paid"), monthSpend("claude"), monthSpend("modal")]);
  const make = (meter: "paid" | "claude" | "modal", spentInr: number): MeterReading => {
    const capInr = capFor(meter, s);
    return { meter, spentInr, capInr, ...computeBudgetStatus(spentInr, capInr, s.budget_warn_percent), ...(meter === "claude" ? { usdRate: s.usd_inr_rate } : {}) };
  };
  return { paid: make("paid", paid), claude: make("claude", claude), modal: make("modal", modal) };
}
