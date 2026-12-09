/** Pure budget meter logic, used by the shell meters and by reserveSpend. */

export type BudgetLevel = "ok" | "warn" | "stopped";

export type MeterReading = {
  meter: "paid" | "claude" | "modal";
  spentInr: number;
  capInr: number | null;
  level: BudgetLevel;
  percent: number;
  /** Rupees per dollar (the Claude credit is set and shown in dollars). */
  usdRate?: number;
};

export function computeBudgetStatus(spentInr: number, capInr: number | null, warnPercent: number): { level: BudgetLevel; percent: number } {
  if (capInr === null) return { level: "ok", percent: 0 };
  if (capInr <= 0) return { level: "stopped", percent: 100 };
  const percent = (spentInr / capInr) * 100;
  if (spentInr >= capInr) return { level: "stopped", percent: 100 };
  if (percent >= warnPercent) return { level: "warn", percent };
  return { level: "ok", percent };
}
