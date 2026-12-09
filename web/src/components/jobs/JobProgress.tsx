"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Skeleton, useToast } from "@/components/ui";
import { POLL_MS, isActive, type JobView } from "@/lib/jobs-core";
import { fetchJob, retryJob, stopJob } from "./api";
import { JobCardView } from "./JobView";
import { usePoll } from "./usePoll";

/**
 * Shared progress card for every long job (used by all later phases): title, progress bar (0–100%),
 * the plain sentence, elapsed time and a small Stop link. Polls every 4 seconds while the tab is visible.
 * When done it shows `renderDone(job)`; on failure, what failed, what to try, and Try again.
 */
export function JobProgress({
  jobId,
  initial,
  renderDone,
  onFinished,
}: {
  jobId: string;
  initial?: JobView | null;
  renderDone?: (job: JobView) => ReactNode;
  onFinished?: (job: JobView) => void;
}) {
  const toast = useToast();
  const [id, setId] = useState(jobId);
  const [job, setJob] = useState<JobView | null>(initial ?? null);
  const [lost, setLost] = useState(false);

  useEffect(() => setId(jobId), [jobId]);

  const load = useCallback(async () => {
    const j = await fetchJob(id);
    if (!j) {
      setLost(true);
      return;
    }
    setLost(false);
    setJob((prev) => {
      if (prev && isActive(prev.status) && !isActive(j.status)) onFinished?.(j);
      return j;
    });
  }, [id, onFinished]);

  useEffect(() => {
    void load();
  }, [load]);

  usePoll(load, POLL_MS, !job || isActive(job.status));

  if (!job) {
    return lost ? <p className="text-sm text-zinc-500">This job could not be found.</p> : <Skeleton className="h-28" />;
  }
  return (
    <JobCardView
      job={job}
      done={renderDone ? renderDone(job) : undefined}
      onStop={async () => {
        const r = await stopJob(job.id);
        if (!r.ok) toast(r.error ?? "Could not stop the job.", "error");
        await load();
      }}
      onRetry={async () => {
        const r = await retryJob(job.id);
        if (!r.ok || !r.jobId) {
          toast(r.error ?? "Could not start the job again.", "error");
          return;
        }
        setJob(null);
        setId(r.jobId);
      }}
    />
  );
}
