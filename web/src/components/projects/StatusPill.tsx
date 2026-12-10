import { STATUS_LABELS, type ProjectStatus } from "@/lib/steps-core";
import { cn } from "@/components/ui/cn";

const STYLES: Record<ProjectStatus, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  working: "bg-indigo-600/15 text-indigo-700 dark:text-indigo-300",
  needs_approval: "bg-accent text-white",
  needs_attention: "bg-amber-500/20 text-amber-700 dark:text-amber-400",
  ready: "bg-green-600 text-white",
  scheduled: "bg-blue-600/15 text-blue-700 dark:text-blue-300",
  live: "border border-green-600 text-green-700 dark:text-green-400",
  done: "border border-zinc-400 text-zinc-600 dark:border-zinc-600 dark:text-zinc-400",
};

export function StatusPill({ status, className }: { status: ProjectStatus; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium", STYLES[status], className)}>
      {STATUS_LABELS[status]}
    </span>
  );
}
