"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition, type ReactNode } from "react";
import { CheckCircle2, Copy, ExternalLink } from "lucide-react";
import { Button, Card, CardHint, CardTitle, NotConnected, Pill, cn, inputClass, useToast, type PillTone } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { claudeCostLine } from "@/lib/claude-core";
import { changesText, STATUS_LABEL, type FactItem, type FactStatus } from "@/lib/facts-core";
import type { FactPanel } from "@/lib/facts";
import {
  addFactAction,
  applyFactAction,
  checkFactsAction,
  finishFactsAction,
  findFactsAction,
  keepFactAction,
  markRightAction,
  pasteFactsAction,
  removeFactAction,
  syncFactJobAction,
} from "@/app/(app)/projects/[id]/facts-actions";

const TONE: Record<FactStatus, PillTone> = { unchecked: "grey", right: "green", wrong: "red", unclear: "amber" };

type Res<T> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

/** Script tab → Fact check (step 1): list of facts with a tick, a cross or a question mark, what changed, and lines to re-record. */
export function FactCheckPanel({ projectId, data, workerOn, isOwner, readOnly }: { projectId: string; data: FactPanel; workerOn: boolean; isOwner: boolean; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [jobs, setJobs] = useState<{ fact_list?: string; fact_check?: string }>(data.jobs);
  const [adding, setAdding] = useState<"one" | "paste" | null>(null);
  const [claim, setClaim] = useState("");
  const [line, setLine] = useState("");
  const [paste, setPaste] = useState("");

  const act = useCallback(
    <T,>(fn: () => Promise<Res<T>>, after?: (d: T | undefined) => void) =>
      start(async () => {
        const r = await fn();
        if (!r.ok) return toast(r.error, "error");
        if (r.message) toast(r.message);
        after?.(r.data);
        router.refresh();
      }),
    [router, toast],
  );

  const finished = useCallback(
    async (jobId: string) => {
      await syncFactJobAction(projectId, jobId);
      router.refresh();
    },
    [projectId, router],
  );

  const claudeButton = (label: string, inr: number, searches: number, onClick: () => void, disabled = false) => {
    if (!workerOn) return <NotConnected isOwner={isOwner} what="Worker" />;
    if (!data.claude.connected) return <NotConnected isOwner={isOwner} what="Claude" />;
    return (
      <div className="flex flex-col items-start gap-1">
        <Button onClick={onClick} loading={pending} disabled={disabled || readOnly || data.claude.stopped}>
          {label}
        </Button>
        <span className="text-xs text-amber-700 dark:text-amber-400">{claudeCostLine(inr, searches)}</span>
      </div>
    );
  };

  const items = data.items;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Fact check</CardTitle>
          <CardHint>{items.length ? data.summary : "No facts listed yet. Press 'Find facts in this script' or add them yourself."}</CardHint>
        </div>
        {data.stepDone ? (
          <Pill tone="green">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Step 1 done
          </Pill>
        ) : null}
      </div>
      {data.claude.line ? <p className={cn("mt-3 rounded-lg px-3 py-2 text-sm", data.claude.line.tone === "red" ? "bg-accent/10 text-accent" : "bg-amber-500/15 text-amber-800 dark:text-amber-300")}>{data.claude.line.text}</p> : null}

      <div className="mt-4 flex flex-wrap items-start gap-4">
        {claudeButton("Find facts in this script", data.costs.find, 0, () => act(() => findFactsAction(projectId), (d) => d?.jobId && setJobs((j) => ({ ...j, fact_list: d.jobId }))))}
        {items.length ? claudeButton("Check all facts", data.costs.check, data.costs.checkSearches, () => act(() => checkFactsAction(projectId, null), (d) => d?.jobId && setJobs((j) => ({ ...j, fact_check: d.jobId })))) : null}
        <Button variant="secondary" disabled={readOnly} onClick={() => setAdding(adding === "one" ? null : "one")}>
          Add a fact
        </Button>
        <Button variant="ghost" disabled={readOnly} onClick={() => setAdding(adding === "paste" ? null : "paste")}>
          Paste a list
        </Button>
      </div>
      {jobs.fact_list ? (
        <div className="mt-3">
          <JobProgress jobId={jobs.fact_list} onFinished={() => void finished(jobs.fact_list!)} />
        </div>
      ) : null}
      {jobs.fact_check ? (
        <div className="mt-3">
          <JobProgress jobId={jobs.fact_check} onFinished={() => void finished(jobs.fact_check!)} />
        </div>
      ) : null}

      {adding === "one" ? (
        <form
          className="mt-4 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => addFactAction(projectId, claim, line), () => {
              setClaim("");
              setLine("");
              setAdding(null);
            });
          }}
        >
          <label className="text-sm">
            <span className="mb-1 block font-medium">The fact</span>
            <input className={inputClass} value={claim} onChange={(e) => setClaim(e.target.value)} maxLength={2000} placeholder="e.g. The BlackBerry Storm came out in November 2008" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">The script line it comes from (optional)</span>
            <input className={inputClass} value={line} onChange={(e) => setLine(e.target.value)} maxLength={2000} />
          </label>
          <Button type="submit" className="self-start" loading={pending} disabled={claim.trim().length < 3}>
            Add fact
          </Button>
        </form>
      ) : null}
      {adding === "paste" ? (
        <form
          className="mt-4 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => pasteFactsAction(projectId, paste), () => {
              setPaste("");
              setAdding(null);
            });
          }}
        >
          <label className="text-sm">
            <span className="mb-1 block font-medium">One fact per line</span>
            <textarea className={cn(inputClass, "min-h-32 py-2")} value={paste} onChange={(e) => setPaste(e.target.value)} />
          </label>
          <Button type="submit" className="self-start" loading={pending} disabled={!paste.trim()}>
            Add these facts
          </Button>
        </form>
      ) : null}

      {items.length ? (
        <ol className="mt-4 flex flex-col gap-3">
          {items.map((f, i) => (
            <FactRow key={f.id} n={i + 1} f={f} projectId={projectId} pending={pending} act={act} readOnly={readOnly} checkAgain={claudeButton("Check again", data.costs.one, 3, () => act(() => checkFactsAction(projectId, f.id), (d) => d?.jobId && setJobs((j) => ({ ...j, fact_check: d.jobId }))))} />
          ))}
        </ol>
      ) : null}

      {data.changes.length ? (
        <div className="mt-4 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">What changed</h3>
            <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(changesText(data.changes)).then(() => toast("Copied."))}>
              <Copy className="h-4 w-4" aria-hidden /> Copy
            </Button>
          </div>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {data.changes.map((c, i) => (
              <li key={i} className="break-words">
                <span className="text-zinc-500 line-through">{c.old}</span> → <span>{c.new}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-4 flex flex-col items-start gap-1">
        <Button variant="primary" disabled={readOnly || !data.finish.ok || data.stepDone} loading={pending} onClick={() => act(() => finishFactsAction(projectId))}>
          Mark fact check done
        </Button>
        {!data.finish.ok && items.length ? <span className="text-xs text-zinc-500">{data.finish.reason}</span> : null}
      </div>
    </Card>
  );
}

function FactRow({
  n,
  f,
  projectId,
  pending,
  act,
  readOnly,
  checkAgain,
}: {
  n: number;
  f: FactItem;
  projectId: string;
  pending: boolean;
  act: <T>(fn: () => Promise<Res<T>>, after?: (d: T | undefined) => void) => void;
  readOnly: boolean;
  checkAgain: ReactNode;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<"right" | "keep" | null>(null);
  const [note, setNote] = useState("");
  const showRerecord = f.status === "wrong" && f.rerecord_needed;
  const oldLine = f.applied ? f.old_line ?? "" : f.script_line;
  const newLine = f.applied ? f.script_line : f.suggested_line;
  return (
    <li className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium">
          {n}. {f.claim}
        </p>
        <Pill tone={TONE[f.status]}>{STATUS_LABEL[f.status]}</Pill>
      </div>
      {f.script_line ? <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">Script line: “{f.script_line}”</p> : null}
      {f.finding ? <p className="mt-2 text-sm">{f.finding}</p> : null}
      {f.human_note ? <p className="mt-1 text-xs text-zinc-500">Marked right by a member: {f.human_note}</p> : null}
      {f.source_urls.length ? (
        <ul className="mt-2 flex flex-col gap-1 text-xs">
          {f.source_urls.map((u) => (
            <li key={u} className="min-w-0">
              <a href={u} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 break-all text-indigo-600 underline dark:text-indigo-400">
                {u} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {f.status === "wrong" && f.suggested_line && !f.applied ? (
        <div className="mt-2 rounded-lg bg-zinc-100 p-2 text-sm dark:bg-zinc-800">
          <p className="text-xs font-medium uppercase text-zinc-500">Suggested line</p>
          <p>{f.suggested_line}</p>
          <Button size="sm" className="mt-2" loading={pending} disabled={readOnly} onClick={() => act(() => applyFactAction(projectId, f.id))}>
            Apply to script
          </Button>
        </div>
      ) : null}
      {f.applied ? <p className="mt-2 text-xs text-green-700 dark:text-green-400">Applied to the script.</p> : null}
      {f.keep_reason ? <p className="mt-2 text-xs text-zinc-500">Keeping as is: {f.keep_reason}</p> : null}
      {showRerecord && newLine ? (
        <div className="mt-2 rounded-lg border border-accent/40 bg-accent/10 p-2 text-sm">
          <p className="font-medium text-accent">Re-record this exact line:</p>
          <p className="mt-1 text-zinc-600 line-through dark:text-zinc-400">{oldLine}</p>
          <p className="mt-1">{newLine}</p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => void navigator.clipboard.writeText(newLine).then(() => toast("Line copied."))}>
            <Copy className="h-4 w-4" aria-hidden /> Copy line
          </Button>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-start gap-3">
        {checkAgain}
        {f.status !== "right" ? (
          <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => setMode(mode === "right" ? null : "right")}>
            Mark as right myself
          </Button>
        ) : null}
        {f.status === "wrong" && !f.applied && !f.keep_reason ? (
          <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => setMode(mode === "keep" ? null : "keep")}>
            Keeping as is
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={readOnly} onClick={() => act(() => removeFactAction(projectId, f.id))}>
          Remove
        </Button>
      </div>
      {mode ? (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => (mode === "right" ? markRightAction(projectId, f.id, note) : keepFactAction(projectId, f.id, note)), () => {
              setMode(null);
              setNote("");
            });
          }}
        >
          <label className="text-sm">
            <span className="mb-1 block font-medium">{mode === "right" ? "How do you know it is right?" : "Why keep this line as it is?"}</span>
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
          <Button type="submit" size="sm" className="self-start" loading={pending} disabled={note.trim().length < 3}>
            Save
          </Button>
        </form>
      ) : null}
    </li>
  );
}
