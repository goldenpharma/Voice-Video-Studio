"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { usePoll } from "./usePoll";

/** Sidebar link to the Jobs list with the number of running jobs. */
export function JobsBadge({ folded, onNavigate, active }: { folded: boolean; onNavigate?: () => void; active: boolean }) {
  const [count, setCount] = useState<number | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/jobs?count=running", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { ok: boolean; running?: number };
    if (data.ok && typeof data.running === "number") setCount(data.running);
  }, []);
  useEffect(() => {
    void load().catch(() => null);
  }, [load]);
  usePoll(load, 15_000, true);

  const label = count ? `Jobs, ${count} running` : "Jobs";
  return (
    <Link
      href="/jobs"
      onClick={onNavigate}
      title={folded ? label : undefined}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
        active && "bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100",
      )}
    >
      <Activity className="h-5 w-5" aria-hidden />
      {folded ? null : <span>Jobs</span>}
      {count ? (
        <span className="absolute -right-0.5 -top-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1 text-xs font-medium text-white">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
