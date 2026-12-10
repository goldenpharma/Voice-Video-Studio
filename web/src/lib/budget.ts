import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { capFor, monthSpend } from "@/lib/meters";
import { computeBudgetStatus, type BudgetLevel } from "@/lib/budget-status";
import { createBudget, type Meter } from "@/lib/budget-core";

export type { Meter } from "@/lib/budget-core";

/** Studio-wired money helpers (conventions C8). Every paid action calls reserveSpend before it runs. */
const budget = () =>
  createBudget({
    async reserve(args) {
      const { data, error } = await studioDb().rpc("reserve_spend", args);
      if (error) return { error: { message: error.message } };
      return { id: String(data) };
    },
    async updateRow(id, patch, onlyIfStatus) {
      const { data, error } = await studioDb()
        .from("cost_ledger")
        .update(patch)
        .eq("id", id)
        .eq("status", onlyIfStatus)
        .select("id");
      if (error) throw new Error("Could not update the cost record");
      return (data ?? []).length;
    },
  });

export const reserveSpend: ReturnType<typeof createBudget>["reserveSpend"] = (input) => budget().reserveSpend(input);
export const settleSpend: ReturnType<typeof createBudget>["settleSpend"] = (id, real) => budget().settleSpend(id, real);
export const releaseSpend: ReturnType<typeof createBudget>["releaseSpend"] = (id) => budget().releaseSpend(id);

/** ok / warn (at the warning level, 80% by default) / stopped (cap reached) for one meter. */
export async function budgetStatus(meter: Meter): Promise<{ level: BudgetLevel; percent: number; spentInr: number; capInr: number | null }> {
  const settings = await getSettings();
  const spentInr = await monthSpend(meter);
  const capInr = capFor(meter, settings);
  return { ...computeBudgetStatus(spentInr, capInr, settings.budget_warn_percent), spentInr, capInr };
}
