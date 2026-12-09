import { formatINR } from "@/lib/format";
import type { MeterReading } from "@/lib/budget-status";
import { ProgressBar } from "@/components/ui";
import { cn } from "@/components/ui/cn";

export function meterTone(level: MeterReading["level"]): "indigo" | "amber" | "red" {
  return level === "stopped" ? "red" : level === "warn" ? "amber" : "indigo";
}

export function BudgetMeter({ reading, label, small = false }: { reading: MeterReading; label: string; small?: boolean }) {
  const cap = reading.capInr ?? 0;
  return (
    <div className={cn(small ? "text-xs" : "text-sm")}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-zinc-500 dark:text-zinc-400">{label}</span>
        <span
          className={cn(
            "tabular-nums",
            reading.level === "stopped" && "text-accent",
            reading.level === "warn" && "text-amber-600 dark:text-amber-400",
          )}
        >
          {formatINR(reading.spentInr)} of {formatINR(cap)}
        </span>
      </div>
      <ProgressBar value={reading.spentInr} max={cap || 1} tone={meterTone(reading.level)} />
      {reading.level === "stopped" ? <p className="mt-1 text-xs font-medium text-accent">Paid actions stopped</p> : null}
    </div>
  );
}
