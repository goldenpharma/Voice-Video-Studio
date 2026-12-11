"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ChevronDown, Circle, Clock, Loader2, MinusCircle } from "lucide-react";
import { Button, Card, Dialog, Pill, useToast, inputClass, type PillTone } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { STATE_LABELS, STEPS, stopReady, type Step, type StepAction, type StepState } from "@/lib/steps-core";
import { stepAction } from "../actions";

const STATE_TONE: Record<StepState, PillTone> = {
  todo: "grey",
  running: "indigo",
  needs_owner: "red",
  done: "green",
  failed: "amber",
  skipped: "grey",
};

function Tick({ state }: { state: StepState }) {
  const cls = "h-6 w-6 shrink-0";
  switch (state) {
    case "done":
      return <CheckCircle2 className={cn(cls, "text-green-600")} aria-hidden />;
    case "running":
      return <Loader2 className={cn(cls, "animate-spin text-indigo-500")} aria-hidden />;
    case "needs_owner":
      return <Clock className={cn(cls, "text-accent")} aria-hidden />;
    case "failed":
      return <AlertTriangle className={cn(cls, "text-amber-500")} aria-hidden />;
    case "skipped":
      return <MinusCircle className={cn(cls, "text-zinc-400")} aria-hidden />;
    default:
      return <Circle className={cn(cls, "text-zinc-300 dark:text-zinc-600")} aria-hidden />;
  }
}

export function TaskList({
  projectId,
  steps: fromPage,
  current,
  isOwner,
  archived,
}: {
  projectId: string;
  steps: Step[];
  current: number;
  isOwner: boolean;
  archived: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  // The steps the last action saved, shown until the page brings newer ones (so a change never looks unsaved).
  const [saved, setSaved] = useState<{ steps: Step[]; from: Step[] } | null>(null);
  const steps = saved && saved.from === fromPage ? saved.steps : fromPage;
  const [open, setOpen] = useState<Set<number>>(() => new Set([current]));
  const [dialog, setDialog] = useState<null | { no: number; kind: "skip" | "changes" }>(null);
  const [text, setText] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  const run = (no: number, action: StepAction, note?: string) =>
    start(async () => {
      setBusy(`${no}:${action}`);
      const r = await stepAction(projectId, no, action, note);
      setBusy(null);
      if (!r.ok) {
        if (dialog) setDialogError(r.error);
        else toast(r.error, "error");
        return;
      }
      if (r.data?.steps) setSaved({ steps: r.data.steps, from: fromPage });
      setDialog(null);
      setText("");
      router.refresh();
    });

  const toggle = (no: number) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(no)) next.delete(no);
      else next.add(no);
      return next;
    });

  const byNo = new Map(steps.map((s) => [s.step_no, s]));

  return (
    <Card className="p-0">
      <div className="border-b border-zinc-200 p-4 dark:border-zinc-800">
        <h2 className="font-heading text-xl">Task list</h2>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">The 13 steps for this video, in order. STOP steps wait for the owner.</p>
      </div>
      <ol>
        {STEPS.map((info) => {
          const s = byNo.get(info.no);
          const state: StepState = s?.state ?? "todo";
          const isOpen = open.has(info.no);
          const isCurrent = info.no === current;
          const ready = info.stop ? stopReady(steps, info.no) : true;
          // A STOP step still "To do" whose earlier steps are not finished cannot be approved yet.
          const notReady = Boolean(info.stop) && state === "todo" && !ready;
          const panelId = `step-panel-${info.no}`;
          const result = state === "skipped" ? (s?.skip_reason ? `Skipped: ${s.skip_reason}` : "Skipped.") : s?.summary;
          return (
            <li key={info.no} id={`step-${info.no}`} className={cn("border-b border-zinc-200 last:border-0 dark:border-zinc-800", isCurrent && "bg-indigo-600/5")}>
              <button
                type="button"
                onClick={() => toggle(info.no)}
                aria-expanded={isOpen}
                aria-controls={panelId}
                className="flex min-h-14 w-full items-start gap-3 px-4 py-3 text-left"
              >
                <Tick state={state} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {info.no}. {info.name}
                    </span>
                    {info.stop ? (
                      <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">STOP</span>
                    ) : null}
                  </span>
                  {result ? <span className="mt-0.5 block text-sm text-zinc-500 dark:text-zinc-400">{result}</span> : null}
                </span>
                <Pill tone={STATE_TONE[state]} className="mt-0.5 shrink-0">
                  {STATE_LABELS[state]}
                </Pill>
                <ChevronDown className={cn("mt-1 h-4 w-4 shrink-0 text-zinc-400 transition-transform", isOpen && "rotate-180")} aria-hidden />
              </button>

              {isOpen ? (
                <div id={panelId} className="space-y-3 px-4 pb-4 pl-[3.25rem]">
                  {state === "failed" ? (
                    <div role="alert" className="rounded-xl border border-accent/50 p-3 text-sm">
                      <p>
                        <span className="font-medium">What failed:</span> {s?.fail_what ?? "This step did not finish."}
                      </p>
                      <p className="mt-1 text-zinc-500 dark:text-zinc-400">
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">Try this instead:</span>{" "}
                        {s?.fail_try ?? "Check the file or text for this step and try again."}
                      </p>
                      <Button variant="secondary" className="mt-3" disabled={archived} loading={busy === `${info.no}:retry`} onClick={() => run(info.no, "retry")}>
                        Try again
                      </Button>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    {info.tab !== "overview" ? (
                      <Link
                        href={`/projects/${projectId}?tab=${info.tab}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
                      >
                        {info.button}
                      </Link>
                    ) : null}

                    {!info.stop && state !== "done" && state !== "skipped" && state !== "running" ? (
                      <>
                        <Button variant="secondary" disabled={archived || pending} loading={busy === `${info.no}:done`} onClick={() => run(info.no, "done")}>
                          Mark done
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={archived || pending}
                          onClick={() => {
                            setText("");
                            setDialogError(null);
                            setDialog({ no: info.no, kind: "skip" });
                          }}
                        >
                          Skip
                        </Button>
                      </>
                    ) : null}

                    {info.stop && state !== "done" && state !== "running" ? (
                      <>
                        <Button
                          variant="accent"
                          disabled={!isOwner || archived || pending || notReady}
                          loading={busy === `${info.no}:approve`}
                          onClick={() => run(info.no, "approve")}
                        >
                          Approve
                        </Button>
                        <Button
                          variant="secondary"
                          disabled={!isOwner || archived || pending || state !== "needs_owner"}
                          onClick={() => {
                            setText("");
                            setDialogError(null);
                            setDialog({ no: info.no, kind: "changes" });
                          }}
                        >
                          Ask for changes
                        </Button>
                        {state === "todo" && ready ? (
                          <Button variant="ghost" disabled={archived || pending} loading={busy === `${info.no}:send`} onClick={() => run(info.no, "send")}>
                            Send to the owner
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  {notReady ? (
                    <p className="text-sm text-zinc-500 dark:text-zinc-400">Not ready yet. Finish the steps above first.</p>
                  ) : info.stop && state !== "done" && !isOwner ? (
                    <p className="text-sm text-zinc-500 dark:text-zinc-400">{state === "todo" ? "Not ready yet. Send it to the owner when it is." : "Waiting for the owner"}</p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog?.kind === "skip" ? "Skip this step?" : "Ask for changes"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button loading={pending} onClick={() => dialog && run(dialog.no, dialog.kind, text)}>
              {dialog?.kind === "skip" ? "Skip step" : "Send"}
            </Button>
          </>
        }
      >
        <label htmlFor="step-note" className="block text-sm font-medium">
          {dialog?.kind === "skip" ? "Why are you skipping it? (one line)" : "What should change?"}
        </label>
        {dialog?.kind === "skip" ? (
          <input id="step-note" className={inputClass} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
        ) : (
          <textarea id="step-note" rows={4} className={cn(inputClass, "py-2")} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} />
        )}
        {dialogError ? <p className="text-sm text-accent">{dialogError}</p> : null}
      </Dialog>
    </Card>
  );
}
