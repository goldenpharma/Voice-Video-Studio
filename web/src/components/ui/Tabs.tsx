"use client";

import Link from "next/link";
import type { KeyboardEvent } from "react";
import { cn } from "./cn";

export type TabItem = { id: string; label: string; href?: string };

const chip = (selected: boolean) =>
  cn(
    "inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium transition-colors",
    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600",
    selected
      ? "bg-indigo-600 text-white"
      : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700",
  );

const strip = "-mx-1 flex gap-2 overflow-x-auto px-1 pb-1";

/**
 * Tab strip. On phones it becomes a scrollable chip row inside its own box.
 *
 * With `href`s the items open other pages, so they are plain links in a <nav> (the current one marked
 * aria-current="page"): Enter, a click from a screen reader or a script all follow the link. Without
 * `href`s they are real tabs (buttons): Enter, Space and clicks pick one; Left/Right/Home/End move between them.
 */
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
  if (items.length > 0 && items.every((t) => t.href)) {
    return (
      <nav aria-label={label}>
        <ul className={strip}>
          {items.map((t) => {
            const selected = t.id === active;
            return (
              <li key={t.id} className="shrink-0">
                <Link href={t.href!} aria-current={selected ? "page" : undefined} className={chip(selected)}>
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = items.findIndex((t) => t.id === active);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % items.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const target = items[next];
    if (target) onChange?.(target.id);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div role="tablist" aria-label={label} className={strip} onKeyDown={onKeyDown}>
      {items.map((t) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={chip(selected)}
            onClick={() => onChange?.(t.id)}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
