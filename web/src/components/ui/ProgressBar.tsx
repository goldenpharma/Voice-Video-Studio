import { cn } from "./cn";

/** Progress bar with a plain-words status line ("Making voice — paragraph 3 of 12"). */
export function ProgressBar({
  value,
  max = 100,
  label,
  tone = "indigo",
  className,
}: {
  value: number;
  max?: number;
  label?: string;
  tone?: "indigo" | "amber" | "red" | "green";
  className?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const bar = { indigo: "bg-indigo-600", amber: "bg-amber-500", red: "bg-accent", green: "bg-green-600" }[tone];
  return (
    <div className={className}>
      {label ? <p className="mb-1 text-sm text-zinc-600 dark:text-zinc-400">{label}</p> : null}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-label={label ?? "Progress"}
        className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
      >
        <div className={cn("h-full rounded-full transition-all", bar)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
