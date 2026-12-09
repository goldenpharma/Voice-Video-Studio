"use client";

import Link from "next/link";
import { cn } from "./cn";

export type TabItem = { id: string; label: string; href?: string };

/** Tab strip. On phones it becomes a scrollable chip row inside its own box. */
export function Tabs({
  items,
  active,
  onChange,
  label,
}: {
  items: TabItem[];
  active: string;
  onChange?: (id: string) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {items.map((t) => {
        const selected = t.id === active;
        const cls = cn(
          "inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium transition-colors",
          selected
            ? "bg-indigo-600 text-white"
            : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700",
        );
        return t.href ? (
          <Link key={t.id} href={t.href} role="tab" aria-selected={selected} className={cls}>
            {t.label}
          </Link>
        ) : (
          <button key={t.id} type="button" role="tab" aria-selected={selected} className={cls} onClick={() => onChange?.(t.id)}>
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
