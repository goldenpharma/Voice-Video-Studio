"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, EmptyState, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobCardView } from "@/components/jobs/JobView";
import { retryJob, stopJob } from "@/components/jobs/api";
import { usePoll } from "@/components/jobs/usePoll";
import { POLL_MS, isActive, type JobView } from "@/lib/jobs-core";

type Filter = "running" | "failed" | "all";
const CHIPS: { id: Filter; label: string }[] = [
  { id: "running", label: "Running" },
  { id: "failed", label: "Failed" },
  { id: "all", label: "All (last 7 days)" },
];
const EMPTY: Record<Filter, string> = {
  running: "Nothing is running.",
  failed: "Nothing has failed in the last 7 days.",
  all: "Nothing is running. Jobs appear here when you make a voice or build a video.",
};

export function JobsList({ filter, initial }: { filter: Filter; initial: JobView[] }) {
  const toast = useToast();
  const [jobs, setJobs] = useState(initial);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/jobs?filter=${filter}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { ok: boolean; jobs?: JobView[] };
    if (data.ok && data.jobs) setJobs(data.jobs);
  }, [filter]);

  usePoll(load, POLL_MS, jobs.some((j) => isActive(j.status)));

  const refresh = async () => {
    setLoading(true);
    try {
      await load();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Show" className="flex flex-wrap gap-2">
          {CHIPS.map((c) => (
            <Link
              key={c.id}
              href={`/jobs?filter=${c.id}`}
              aria-current={c.id === filter ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-4 text-sm",
                c.id === filter
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-zinc-200 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800",
              )}
            >
              {c.label}
            </Link>
          ))}
        </nav>
        <Button onClick={refresh} loading={loading}>
          <RefreshCw className="h-4 w-4" aria-hidden />
          Refresh
        </Button>
      </div>

      {jobs.length === 0 ? (
        <EmptyState text={EMPTY[filter]} />
      ) : (
        <div className="grid gap-3">
          {jobs.map((job) => (
            <JobCardView
              key={job.id}
              job={job}
              showMeta
              onStop={async () => {
                const r = await stopJob(job.id);
                if (!r.ok) toast(r.error ?? "Could not stop the job.", "error");
                else toast("Stopped.");
                await load();
              }}
              onRetry={async () => {
                const r = await retryJob(job.id);
                if (!r.ok) toast(r.error ?? "Could not start the job again.", "error");
                else toast("Started again.");
                await load();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
