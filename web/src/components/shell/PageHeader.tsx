import type { ReactNode } from "react";

/** Page heading with the one-line "what is this" under it, and an optional primary action. */
export function PageHeader({ title, line, action }: { title: string; line: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-heading text-3xl leading-tight">{title}</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{line}</p>
      </div>
      {action}
    </div>
  );
}
