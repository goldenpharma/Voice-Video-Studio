"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Clock3, ExternalLink } from "lucide-react";
import { Button, Card, Dialog, ErrorState, Pill, ProgressBar, type PillTone } from "@/components/ui";
import { formatDuration, formatTime, formatAgo } from "@/lib/format";
import { STATE_LABELS, isActive, type JobStatus, type JobView as Job } from "@/lib/jobs-core";

export const STATE_TONES: Record<JobStatus, PillTone> = {
  queued: "grey",
  running: "indigo",
  done: "green",
  failed: "red",
  cancelled: "grey",
};

export function elapsedSeconds(job: Pick<Job, "createdAt" | "startedAt" | "finishedAt">, now = Date.now()): number {
  const from = new Date(job.startedAt ?? job.createdAt).getTime();
  const to = job.finishedAt ? new Date(job.finishedAt).getTime() : now;
  return Math.max(0, Math.round((to - from) / 1000));
}

/**
 * One job as a card: title, state, progress bar with its plain sentence, elapsed time, Stop,
 * and on failure the two-line "what failed / try this instead" card with Try again.
 */
export function JobCardView({
  job,
  onStop,
  onRetry,
  showMeta = false,
  done,
}: {
  job: Job;
  onStop?: () => Promise<void>;
  onRetry?: () => Promise<void>;
  showMeta?: boolean;
  done?: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = isActive(job.status);

  const stop = async () => {
    if (!onStop) return;
    setBusy(true);
    await onStop();
    setBusy(false);
    setConfirm(false);
  };

  return (
    <Card className="space-y-3" data-testid="job-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-medium">{job.title}</h3>
          {showMeta ? (
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {job.startedBy ? `${job.startedBy} · ` : ""}
              {formatTime(job.createdAt)} · {formatAgo(job.createdAt)}
            </p>
          ) : null}
        </div>
        <Pill tone={STATE_TONES[job.status]}>{STATE_LABELS[job.status]}</Pill>
      </div>

      {job.status === "failed" ? (
        <ErrorState
          reason={job.errorWhat ?? "The job did not finish."}
          fix={job.errorTry ?? undefined}
          onRetry={onRetry ? () => void onRetry() : undefined}
        />
      ) : job.status === "done" && done ? (
        done
      ) : (
        <ProgressBar
          value={job.status === "done" ? 100 : job.percent}
          label={job.status === "cancelled" ? "Stopped" : (job.message ?? (active ? "Waiting for the worker…" : "Done"))}
          tone={job.status === "done" ? "green" : job.quiet ? "amber" : "indigo"}
        />
      )}

      {job.status === "cancelled" && onRetry ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-sm text-zinc-500 dark:text-zinc-400">This job was stopped before it finished.</p>
          <Button variant="secondary" onClick={() => void onRetry()}>
            Start again
          </Button>
        </div>
      ) : null}

      {active && job.quiet ? (
        <p className="text-sm text-amber-700 dark:text-amber-400" role="status">
          {job.status === "queued" && !job.startedAt
            ? "The worker has not started yet. If it does not start within about 6 minutes, this job stops and says why."
            : "Still working… no news for a while."}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-500 dark:text-zinc-400">
        <span className="inline-flex items-center gap-1">
          <Clock3 className="h-4 w-4" aria-hidden />
          {formatDuration(elapsedSeconds(job))}
          {job.attempt > 1 && active ? " · second try" : ""}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {job.projectId ? (
            <Link
              href={`/projects/${job.projectId}`}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-indigo-600 hover:underline dark:text-indigo-400"
            >
              <ExternalLink className="h-4 w-4" aria-hidden />
              Open video{job.projectTitle ? <span className="sr-only">: {job.projectTitle}</span> : null}
            </Link>
          ) : null}
          {active && onStop ? (
            <button
              type="button"
              onClick={() => setConfirm(true)}
              className="inline-flex min-h-11 items-center rounded-lg px-2 text-accent hover:underline"
            >
              Stop
            </button>
          ) : null}
        </div>
      </div>

      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Stop this job?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep going
            </Button>
            <Button variant="accent" onClick={stop} loading={busy}>
              Stop
            </Button>
          </>
        }
      >
        <p className="text-sm">The work done so far on &ldquo;{job.title}&rdquo; is thrown away. You can start it again later.</p>
      </Dialog>
    </Card>
  );
}
