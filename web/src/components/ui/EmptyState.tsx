import type { ReactNode } from "react";
import { cn } from "./cn";

export function EmptyState({ icon, text, action, className }: { icon?: ReactNode; text: string; action?: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400",
        className,
      )}
    >
      {icon}
      <p>{text}</p>
      {action}
    </div>
  );
}
