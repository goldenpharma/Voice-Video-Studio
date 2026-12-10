import type { ReactNode } from "react";
import { cn } from "./cn";

export type PillTone = "grey" | "green" | "amber" | "red" | "indigo";

const tones: Record<PillTone, string> = {
  grey: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  green: "bg-green-600/15 text-green-700 dark:text-green-400",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  red: "bg-accent/15 text-accent",
  indigo: "bg-indigo-600/15 text-indigo-700 dark:text-indigo-300",
};

export function Pill({ tone = "grey", children, className }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone], className)}>
      {children}
    </span>
  );
}
