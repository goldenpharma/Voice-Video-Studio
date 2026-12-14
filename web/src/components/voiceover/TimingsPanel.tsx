"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, BookmarkPlus, CheckCircle2, ChevronLeft, ChevronRight, Trash2, XCircle } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Pill, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { formatDuration } from "@/lib/format";
import { isActive, type JobView } from "@/lib/jobs-core";
import { cutOffPause, pauseLine, type ChapterCheck, type ChapterRow } from "@/lib/timings-core";
import { makeChapterAction, nudgeAction, removeChapterAction, renameChapterAction } from "@/app/(app)/projects/[id]/timings-actions";
import { PlayAt, usePlayer } from "./VoiceoverPanel";

export type TimingsData = {
  voiceoverId: string;
  duration: number;
  sentences: { i: number; text: string; t0: number; t1: number; matched: boolean; nudged?: boolean; pauseBefore: number; chapterId: string | null }[];
  chapters: ChapterRow[];
  check: ChapterCheck;
  match: { line: string; low: boolean };
  stale: boolean;
  job: JobView | null;
};

/** Time with tenths for the timing table ("1:04.3"). */
function at(t: number): string {
  const whole = Math.floor(t);
  return `${formatDuration(whole)}.${Math.floor((t - whole) * 10)}`;
}

function ChapterTitle({ projectId, chapter, readOnly }: { projectId: string; chapter: ChapterRow; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [title, setTitle] = useState(chapter.title);
  const [pending, start] = useTransition();
  const changed = title.trim() !== chapter.title && title.trim().length > 0;
  // Fix 23: a typed title used to be kept only after Enter or "Save title"; leaving the box lost it on reload.
  // It now saves when the box loses focus too (once: a save already running is not started again).
  const save = () =>
    !pending &&
    start(async () => {
      const r = await renameChapterAction(projectId, chapter.id!, title);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Saved.");
      router.refresh();
    });
  const remove = () =>
    start(async () => {
      const r = await removeChapterAction(projectId, chapter.id!);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Removed.");
      router.refresh();
    });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-indigo-600/10 px-2 py-2" data-testid="chapter-row">
      <span className="text-sm font-semibold tabular-nums">Chapter {chapter.no}</span>
      <span className="text-sm tabular-nums text-zinc-500 dark:text-zinc-400">{formatDuration(Number(chapter.t0))}</span>
      <label className="sr-only" htmlFor={`ch-${chapter.id}`}>
        Chapter {chapter.no} title
      </label>
      <input
        id={`ch-${chapter.id}`}
        className={cn(inputClass, "min-h-11 min-w-0 flex-1 basis-40 font-semibold")}
        value={title}
        maxLength={100}
        disabled={readOnly || pending}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && changed && save()}
        onBlur={() => changed && !readOnly && save()}
      />
      {readOnly ? null : (
        <>
          {changed ? (
            <Button size="sm" className="min-h-11" onClick={save} loading={pending}>
              Save title
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11" onClick={remove} disabled={pending} aria-label={`Remove chapter ${chapter.no}`}>
            <Trash2 className="h-4 w-4" aria-hidden />
          </Button>
        </>
      )}
    </div>
  );
}

/** Script tab → Timings: a start time for every sentence, chapters (rule 12) and nudges to the next pause (rule 17). */
export function TimingsPanel({ projectId, data, readOnly }: { projectId: string; data: TimingsData | null; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const player = usePlayer(data?.voiceoverId ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  if (!data) {
    return (
      <Card data-testid="timings-panel">
        <CardTitle>Timings</CardTitle>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Check the voiceover first. Sentence times appear here once the voice is matched to the script.</p>
      </Card>
    );
  }

  const run = (key: string, fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) => {
    setBusy(key);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) return toast(r.error, "error");
      if (r.message) toast(r.message);
      router.refresh();
    });
  };

  const chapterAt = new Map(data.chapters.map((c) => [c.sentence_index, c]));
  const maxPause = Math.max(1, ...data.sentences.map((s) => s.pauseBefore));
  const job = data.job && isActive(data.job.status) ? data.job : null;

  return (
    <Card data-testid="timings-panel">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Timings</CardTitle>
          <CardHint>
            {data.sentences.length} sentences in {formatDuration(data.duration)}. <span data-testid="pause-line">{pauseLine(data.sentences)}</span>
          </CardHint>
        </div>
        {data.match.low ? (
          <Pill tone="amber">Low match</Pill>
        ) : null}
      </div>

      {job ? <JobProgress key={job.id} jobId={job.id} initial={job} onFinished={() => router.refresh()} /> : null}
      {data.stale && !job ? (
        <p role="status" className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/60 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
          These times are from an older script or voiceover. Check the voiceover again on the Voice tab to time the new lines.
        </p>
      ) : null}

      <div
        data-testid="chapter-check"
        data-ok={data.check.ok ? "yes" : "no"}
        className={cn("mb-3 rounded-xl border p-3 text-sm", data.check.ok ? "border-green-600/50" : "border-accent/60")}
      >
        <p className="flex items-start gap-2 font-medium">
          {data.check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />}
          <span>{data.check.line}</span>
        </p>
        {data.check.problems.length ? (
          <ul className="mt-1 list-disc pl-8 text-zinc-600 dark:text-zinc-300">
            {data.check.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        {data.check.fix ? <p className="mt-1 pl-6 text-zinc-600 dark:text-zinc-300">Fix: {data.check.fix}</p> : null}
      </div>

      <p className={cn("mb-3 text-sm", data.match.low ? "text-amber-700 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400")} data-testid="match-line">
        {data.match.line}
      </p>

      {player.element}
      <ol className="space-y-1" aria-label="Sentence timings">
        {data.sentences.map((s, k) => {
          const chapter = chapterAt.get(s.i);
          return (
            <li key={s.i} className="space-y-1">
              {chapter ? <ChapterTitle key={`${chapter.id}:${chapter.title}`} projectId={projectId} chapter={chapter} readOnly={readOnly} /> : null}
              <div className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg px-1 py-2 sm:grid-cols-[3rem_6.5rem_minmax(0,1fr)_auto]", chapter && "font-semibold")} data-testid="timing-row">
                <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400 sm:pt-3">{k + 1}</span>
                <div className="flex items-center gap-2 sm:block">
                  <PlayAt label={at(s.t0)} at={s.t0} onPlay={(t) => player.playFrom(t, s.i)} playing={player.playingAt === s.i} />
                  <span className="mt-1 block h-1.5 w-16 rounded-full bg-zinc-200 dark:bg-zinc-700" title={`Pause before: ${s.pauseBefore.toFixed(2)} s`}>
                    <span className="block h-1.5 rounded-full bg-indigo-500" style={{ width: `${Math.round((s.pauseBefore / maxPause) * 100)}%` }} />
                    <span className="sr-only">Pause before: {s.pauseBefore.toFixed(2)} seconds</span>
                  </span>
                </div>
                <p className="col-span-2 text-sm leading-relaxed sm:col-span-1 sm:pt-2">
                  {s.text}
                  {!s.matched ? <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">(time guessed)</span> : null}
                  {cutOffPause(s) ? <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">(no pause here — use the arrows)</span> : null}
                  {s.nudged ? <span className="ml-2 text-xs font-normal text-indigo-600 dark:text-indigo-300">(moved by hand)</span> : null}
                </p>
                {readOnly ? null : (
                  <div className="col-span-2 flex flex-wrap items-center gap-1 sm:col-span-1">
                    {k > 0 ? (
                      <>
                        <Button variant="ghost" size="sm" className="min-h-11 min-w-11" aria-label={`Move sentence ${k + 1} start to the previous pause`} disabled={busy !== null} onClick={() => run(`n${s.i}-`, () => nudgeAction(projectId, k, -1))}>
                          <ChevronLeft className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button variant="ghost" size="sm" className="min-h-11 min-w-11" aria-label={`Move sentence ${k + 1} start to the next pause`} disabled={busy !== null} onClick={() => run(`n${s.i}+`, () => nudgeAction(projectId, k, 1))}>
                          <ChevronRight className="h-4 w-4" aria-hidden />
                        </Button>
                      </>
                    ) : null}
                    {chapter ? null : (
                      <Button variant="ghost" size="sm" className="min-h-11" disabled={busy !== null} loading={busy === `c${s.i}`} onClick={() => run(`c${s.i}`, () => makeChapterAction(projectId, k))}>
                        <BookmarkPlus className="h-4 w-4" aria-hidden />
                        Make this a chapter start
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
