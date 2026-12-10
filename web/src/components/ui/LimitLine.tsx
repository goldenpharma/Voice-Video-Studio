import { cn } from "./cn";

/**
 * The in-place money line beside a paid or Claude button (red at the limit, amber at the warning level). One look for
 * every screen; the screen-wide message is the banner under the top bar.
 */
export function LimitLine({ tone, text, className }: { tone: "red" | "amber"; text: string; className?: string }) {
  return (
    <p
      role="status"
      data-testid="limit-line"
      className={cn("rounded-lg px-3 py-2 text-sm", tone === "red" ? "bg-accent/10 text-accent" : "bg-amber-500/15 text-amber-800 dark:text-amber-300", className)}
    >
      {text}
    </p>
  );
}
