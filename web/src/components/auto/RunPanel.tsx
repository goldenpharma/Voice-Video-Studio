"use client";

import Link from "next/link";
import { useCallback, useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Circle, CircleDot, Loader2, PauseCircle, XCircle } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, Pill, ProgressBar, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { usePoll } from "@/components/jobs/usePoll";
import { formatDateTime, formatINR } from "@/lib/format";
import type { RunView } from "@/lib/auto/engine";
import type { StageState } from "@/lib/auto/stages-core";
import { pauseAutoRunAction, resumeAutoRunAction, stopAutoRunAction } from "@/app/(app)/auto/actions";
import { STATUS_TONE } from "./RunList";

const STATE_ICON: Record<StageState, { icon: typeof Circle; className: string; text: string }> = {
  done: { icon: CheckCircle2, className: "text-green-600", text: "Done" },
  current: { icon: Loader2, className: "animate-spin text-indigo-600 dark:text-indigo-400", text: "Working" },
  failed: { icon: XCircle, className: "text-accent", text: "Stopped here" },
  paused: { icon: PauseCircle, className: "text-amber-500", text: "Paused here" },
  stopped: { icon: CircleDot, className: "text-zinc-400", text: "Stopped here" },
  todo: { icon: Circle, className: "text-zinc-300 dark:text-zinc-700", text: "To do" },
};

/** The current stage in one plain sentence, with the stage job's own words when it has some. */
export function currentLine(run: Pick<RunView, "status" | "stageLabel" | "attempt" | "job">): string {
  if (run.status === "ready") return "Ready to schedule. Open the video's Upload tab when you want to schedule it.";
  if (run.status === "cancelled") return "This run was stopped. What was made so far is kept in the video.";
  if (run.status === "paused") return `Paused at: ${run.stageLabel}. Press Resume to carry on.`;
  if (run.status === "failed") return `Stopped at: ${run.stageLabel}.`;
  const tries = run.attempt > 1 ? ` (try ${run.attempt} of 3)` : "";
  const msg = run.job?.message?.trim();
  return msg ? `${run.stageLabel}${tries} — ${msg}` : `${run.stageLabel}${tries}…`;
}

export function RunPanel({ initial, isOwner }: { initial: RunView; isOwner: boolean }) {
  const toast = useToast();
  const [run, setRun] = useState(initial);
  const [confirmStop, setConfirmStop] = useState(false);
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const res = await fetch(`/api/auto/${initial.id}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { ok: boolean; run?: RunView };
    if (data.ok && data.run) setRun(data.run);
  }, [initial.id]);
  usePoll(load, 4_000, run.status === "running" || run.status === "paused");

  const act = (fn: (id: string) => Promise<{ ok: boolean; message?: string; error?: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn(run.id);
      setConfirmStop(false);
      if (r.ok) toast(("message" in r && r.message) || "Done.");
      else toast(("error" in r && r.error) || "Could not change the run. Try again.", "error");
      await load().catch(() => null);
    });

  const working = run.status === "running";
  const percent = working && run.job ? run.job.percent : run.percent;
  const overSpend = run.capInr > 0 ? Math.min(100, (run.spentInr / run.capInr) * 100) : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="min-w-0 space-y-4">
        {run.status === "failed" ? (
          <Card className="border-accent" role="alert">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{run.failWhat ?? "A step did not work after 3 tries."}</p>
                {run.failTry ? <p className="mt-1 break-words text-sm text-zinc-600 dark:text-zinc-300">Try this instead: {run.failTry}</p> : null}
                {isOwner ? (
                  <Button className="mt-3" loading={pending} onClick={() => act(resumeAutoRunAction)}>
                    Try again
                  </Button>
                ) : (
                  <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Waiting for the owner.</p>
                )}
              </div>
            </div>
          </Card>
        ) : null}

        {run.status === "ready" && run.ready ? (
          <Card className="border-green-600" data-testid="run-ready">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">Ready to schedule: {run.ready.titleA}</p>
                <p className="mt-1 break-words text-sm text-zinc-600 dark:text-zinc-300">
                  Spent {formatINR(run.ready.spend.total)} of {formatINR(run.capInr)}
                </p>
                <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-4">
                  <li>Voice {formatINR(run.ready.spend.voice)}</li>
                  <li>Claude {formatINR(run.ready.spend.claude)}</li>
                  <li>Photos {formatINR(run.ready.spend.photos)}</li>
                  <li>Other {formatINR(run.ready.spend.other)}</li>
                </ul>
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">Nothing is scheduled until you say yes.</p>
                <Link
                  href={`/projects/${run.projectId}?tab=upload#schedule`}
                  className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
                >
                  Open the Upload tab
                </Link>
              </div>
            </div>
          </Card>
        ) : null}

        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STATUS_TONE[run.status]}>{run.statusText}</Pill>
            {run.channelName ? <span className="text-sm text-zinc-500 dark:text-zinc-400">{run.channelName}</span> : null}
          </div>
          <p className="mt-3 break-words text-sm" aria-live="polite">
            {currentLine(run)}
          </p>
          <ProgressBar
            className="mt-2"
            value={percent}
            tone={run.status === "failed" ? "red" : run.status === "ready" ? "green" : run.status === "paused" ? "amber" : "indigo"}
            label={working && run.job ? `This step: ${Math.round(run.job.percent)}%` : `All steps: ${run.percent}%`}
          />
          {isOwner && (run.status === "running" || run.status === "paused") ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {run.status === "running" ? (
                <Button variant="secondary" loading={pending} onClick={() => act(pauseAutoRunAction)}>
                  Pause
                </Button>
              ) : (
                <Button loading={pending} onClick={() => act(resumeAutoRunAction)}>
                  Resume
                </Button>
              )}
              <Button variant="danger" disabled={pending} onClick={() => setConfirmStop(true)}>
                Stop
              </Button>
            </div>
          ) : null}
          {!isOwner && (run.status === "running" || run.status === "paused") ? (
            <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">Only the owner can pause or stop this run.</p>
          ) : null}
        </Card>

        <Card>
          <CardTitle>Steps</CardTitle>
          <ol className="mt-3 space-y-1">
            {run.stages.map((s, i) => {
              const st = STATE_ICON[s.state];
              const Icon = st.icon;
              return (
                <li key={s.id} className={cn("flex min-h-11 items-center gap-3 rounded-lg px-2", (s.state === "current" || s.state === "failed" || s.state === "paused") && "bg-zinc-100 dark:bg-zinc-800/60")}>
                  <Icon className={cn("h-5 w-5 shrink-0", st.className)} aria-hidden />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="mr-1 text-zinc-400">{i + 1}.</span>
                    {s.label}
                  </span>
                  <span className="sr-only">{st.text}</span>
                </li>
              );
            })}
          </ol>
        </Card>
      </div>

      <div className="min-w-0 space-y-4">
        <Card>
          <CardTitle>Spent so far</CardTitle>
          <p className="mt-2 text-2xl tabular-nums">
            {formatINR(run.spentInr)} <span className="text-sm text-zinc-500 dark:text-zinc-400">of {formatINR(run.capInr)}</span>
          </p>
          <ProgressBar className="mt-2" value={overSpend} tone={overSpend >= 100 ? "red" : overSpend >= 80 ? "amber" : "indigo"} label="Spend limit for this video" />
          <CardHint>Paid services and Claude together. Free voices and the worker cost nothing here.</CardHint>
        </Card>

        <Card>
          <CardTitle>The idea</CardTitle>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm">{run.prompt}</p>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">Started {formatDateTime(run.createdAt)}</p>
          <Link
            href={`/projects/${run.projectId}`}
            className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Open the video
          </Link>
        </Card>

        <Card>
          <CardTitle>What happened</CardTitle>
          {run.events.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Nothing yet.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {run.events.map((e) => (
                <li key={e.id} className="text-sm">
                  <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{formatDateTime(e.at)}</span>{" "}
                  <span className={cn("break-words", e.kind === "fail" && "text-accent", e.kind === "retry" && "text-amber-600 dark:text-amber-400")}>{e.message}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Dialog
        open={confirmStop}
        onClose={() => setConfirmStop(false)}
        title="Stop this video?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmStop(false)}>
              Keep going
            </Button>
            <Button variant="danger" loading={pending} onClick={() => act(stopAutoRunAction)}>
              Stop
            </Button>
          </>
        }
      >
        <p className="text-sm">The studio stops working on it. What was made so far stays in the video, and you can finish it by hand.</p>
      </Dialog>
    </div>
  );
}
