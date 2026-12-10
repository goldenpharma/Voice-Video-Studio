import { cn } from "./cn";
import type { LimitLine } from "@/lib/limit-messages";

/** The short amber/red limit note beside paid or Claude buttons (same words as the banner under the top bar). */
export function LimitNote({ line, className }: { line: LimitLine | null | undefined; className?: string }) {
  if (!line) return null;
  return (
    <p
      role="status"
      data-testid="limit-note"
      className={cn(
        "rounded-lg px-3 py-2 text-sm",
        line.tone === "red" ? "bg-accent/10 text-accent" : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
        className,
      )}
    >
      {line.text}
    </p>
  );
}
