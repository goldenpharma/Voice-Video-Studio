"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, Download, ExternalLink, Send } from "lucide-react";
import { Button, Dialog, NotConnected, useToast } from "@/components/ui";
import { inputClass } from "@/components/ui/Field";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import type { ScheduleView } from "@/lib/uploads";
import { clashInfo, ddMmYyyy, fromIst, istLine, parseDdMmYyyy, to12, to24, toIst, timeProblem, utcLine, type Busy } from "@/lib/schedule/slots";
import { summaryLines } from "@/lib/schedule/summary";
import {
  approveScheduleAction,
  askScheduleChangesAction,
  markScheduledAction,
  packZipAction,
  retryUploadAction,
  sendScheduleAction,
  undoApprovalAction,
  switchToHandoffAction,
} from "@/app/(app)/projects/[id]/schedule-actions";
import { CopyButton, DoneMark } from "./pack-ui";

type Props = { data: ScheduleView; isOwner: boolean; readOnly: boolean };

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const pad = (n: number) => String(n).padStart(2, "0");

/** Project → Upload tab → Schedule (step 11, STOP 3) — Phase 16. Only the owner can approve (checked on the server too). */
export function ScheduleSection({ data, isOwner, readOnly }: Props) {
  const u = data.upload;
  const approved = Boolean(u && ["approved_handoff", "uploading", "scheduled", "live", "done", "failed"].includes(u.status) && u.approvedAt);
  const done = data.step11 === "done" || data.step11 === "skipped";

  return (
    <section id="schedule" className="scroll-mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="schedule-section">
      <h2 className="flex items-center gap-2">
        <DoneMark done={done} />
        <span className="font-heading text-xl leading-tight">Schedule</span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Step 11 · STOP 3</span>
      </h2>
      <ModeBanner data={data} isOwner={isOwner} />
      {data.lastComment && !approved ? (
        <p className="mt-3 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300" data-testid="schedule-comment">
          The owner asked for changes: {data.lastComment}
        </p>
      ) : null}
      {approved && u ? <AfterApproval data={data} isOwner={isOwner} readOnly={readOnly} /> : <Picker data={data} isOwner={isOwner} readOnly={readOnly} />}
    </section>
  );
}

function ModeBanner({ data, isOwner }: { data: ScheduleView; isOwner: boolean }) {
  const api = data.mode === "api";
  return (
    <div className="mt-3 space-y-2">
      <p
        className={cn("rounded-lg px-3 py-2 text-sm font-medium", api ? "bg-green-600/10 text-green-700 dark:text-green-400" : "bg-amber-500/10 text-amber-800 dark:text-amber-300")}
        data-testid="schedule-mode"
      >
        {api ? "Mode: Direct upload" : "Mode: Studio hand-off (YouTube audit not approved yet)"}
      </p>
      {api && !data.channel.connected ? (
        <p className="text-sm text-accent" data-testid="schedule-not-connected">
          This channel is not connected to YouTube yet — connect it in{" "}
          {isOwner ? (
            <Link href={`/channels/${data.channel.slug}`} className="font-medium underline underline-offset-2">
              Channels
            </Link>
          ) : (
            "Channels"
          )}
          .
        </p>
      ) : null}
    </div>
  );
}

function VideoState({ data }: { data: ScheduleView }) {
  if (!data.video)
    return (
      <p className="mt-3 text-sm text-accent" data-testid="schedule-no-video">
        No finished video yet.{" "}
        <Link href={`/projects/${data.projectId}?tab=build`} className="font-medium underline underline-offset-2">
          Build it first
        </Link>
        .
      </p>
    );
  if (data.video.gone)
    return (
      <p className="mt-3 text-sm text-accent" data-testid="schedule-video-gone">
        The video was deleted by the 10-day cleanup. Rebuild it (only takes a few minutes) and come back.
      </p>
    );
  return null;
}

// ---------------------------------------------------------------- before approval: time, clash check, 10 lines, buttons

function Picker({ data, isOwner, readOnly }: Props) {
  const router = useRouter();
  const toast = useToast();
  const start = toIst(new Date(data.upload?.publishAt && data.upload.status === "awaiting_owner" ? data.upload.publishAt : data.suggestedAt));
  const [date, setDate] = useState(ddMmYyyy(start));
  const [hour, setHour] = useState(to12(start.hour24).hour12);
  const [minute, setMinute] = useState(start.minute);
  const [ampm, setAmpm] = useState<"AM" | "PM">(to12(start.hour24).ampm);
  const [busyBtn, setBusyBtn] = useState<string | null>(null);
  const [serverClash, setServerClash] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [comment, setComment] = useState("");

  const busy: Busy[] = useMemo(() => data.busy.map((b) => ({ at: new Date(b.at), title: b.title, source: b.source })), [data.busy]);
  const d = parseDdMmYyyy(date);
  const at = d ? fromIst({ ...d, hour24: to24(hour, ampm), minute }) : null;
  const now = new Date();
  const problem = !d || !at ? "Write the date as DD/MM/YYYY." : timeProblem(at, now);
  const clash = at && !problem ? clashInfo(at, busy, now, data.channel.name, data.projectId) : null;
  const lines = at ? summaryLines(data.summaryParts, at) : null;
  const videoBad = !data.video || data.video.gone;
  const blocked = Boolean(problem || clash || data.missing.length || videoBad || (data.mode === "api" && !data.channel.connected));
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);

  const setTo = (iso: string) => {
    const p = toIst(new Date(iso));
    setDate(ddMmYyyy(p));
    setHour(to12(p.hour24).hour12);
    setMinute(p.minute);
    setAmpm(to12(p.hour24).ampm);
    setServerClash(null);
  };

  async function act(name: string, fn: () => Promise<{ ok: boolean; error?: string; message?: string; field?: string }>) {
    setBusyBtn(name);
    const r = await fn();
    setBusyBtn(null);
    if (!r.ok) {
      if (r.field === "clash") setServerClash(r.error ?? null);
      toast(r.error ?? "Something went wrong.", "error");
      return;
    }
    toast(r.message ?? "Saved.");
    router.refresh();
  }

  return (
    <div className="mt-4 space-y-4">
      {data.missing.length ? (
        <div className="rounded-lg border border-accent/40 p-3" data-testid="schedule-missing">
          <p className="text-sm font-medium">Finish these first:</p>
          <ul className="mt-1 space-y-1 text-sm">
            {data.missing.map((m) => (
              <li key={m.text}>
                <Link href={`/projects/${data.projectId}?tab=${m.tab}`} className="text-accent underline underline-offset-2">
                  {m.text}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <VideoState data={data} />

      <fieldset disabled={readOnly} className="space-y-2">
        <legend className="mb-1 text-sm font-medium">When</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className="w-full sm:w-36">
            <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Date (DD/MM/YYYY)</span>
            <input className={inputClass} inputMode="numeric" value={date} onChange={(e) => setDate(e.target.value)} placeholder="DD/MM/YYYY" data-testid="schedule-date" />
          </label>
          <label className="flex-1 sm:w-20 sm:flex-none">
            <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Hour</span>
            <select className={inputClass} value={hour} onChange={(e) => setHour(Number(e.target.value))} data-testid="schedule-hour">
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </label>
          <label className="flex-1 sm:w-20 sm:flex-none">
            <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Minute</span>
            <select className={inputClass} value={minute} onChange={(e) => setMinute(Number(e.target.value))} data-testid="schedule-minute">
              {minutes.map((m) => (
                <option key={m} value={m}>
                  {pad(m)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex-1 sm:w-20 sm:flex-none">
            <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">AM / PM</span>
            <select className={inputClass} value={ampm} onChange={(e) => setAmpm(e.target.value as "AM" | "PM")} data-testid="schedule-ampm">
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
          </label>
          <span className="flex min-h-11 items-center text-sm font-medium">IST</span>
        </div>
        {at && !problem ? <p className="text-xs text-zinc-500 dark:text-zinc-400">{utcLine(at)}</p> : null}
        {problem ? (
          <p className="text-sm text-accent" data-testid="schedule-time-problem">
            {problem}
          </p>
        ) : null}
      </fieldset>

      {clash || serverClash ? (
        <div className="rounded-lg border border-accent bg-accent/10 p-3 text-sm" role="alert" data-testid="schedule-clash">
          <p className="flex gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span>{clash?.text ?? serverClash}</span>
          </p>
          {clash ? (
            <Button variant="secondary" className="mt-2 w-full sm:w-auto" onClick={() => setTo(clash.next)} disabled={readOnly} data-testid="schedule-next-free">
              <CalendarClock className="h-4 w-4" aria-hidden /> Use next free slot
            </Button>
          ) : null}
        </div>
      ) : null}

      {lines ? (
        <div>
          <p className="mb-1 text-sm font-medium">Settings summary</p>
          <ol className="list-decimal space-y-0.5 rounded-lg bg-zinc-50 p-3 pl-8 text-sm dark:bg-zinc-950" data-testid="schedule-summary">
            {lines.map((l, i) => (
              <li key={i} className="break-words">
                {l}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {data.upload?.status === "awaiting_owner" && data.upload.publishAt ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400" data-testid="schedule-proposed">
          Proposed for {istLine(new Date(data.upload.publishAt))}. Waiting for the owner.
        </p>
      ) : null}

      {readOnly ? null : isOwner ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="accent"
            className="w-full sm:w-auto"
            disabled={blocked}
            loading={busyBtn === "approve"}
            onClick={() => at && act("approve", () => approveScheduleAction(data.projectId, at.toISOString()))}
            data-testid="schedule-approve"
          >
            {data.mode === "api" ? "Schedule" : "Approve for upload"}
          </Button>
          <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setAskOpen(true)} data-testid="schedule-ask-changes">
            Ask for changes
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <button type="button" disabled className="inline-flex min-h-11 w-full cursor-not-allowed items-center justify-center rounded-lg bg-accent/40 px-4 text-sm font-medium text-white sm:w-auto" data-testid="schedule-waiting">
            Waiting for the owner
          </button>
          <Button
            className="w-full sm:w-auto"
            disabled={Boolean(problem) || !at}
            loading={busyBtn === "send"}
            onClick={() => at && act("send", () => sendScheduleAction(data.projectId, at.toISOString()))}
            data-testid="schedule-send"
          >
            <Send className="h-4 w-4" aria-hidden /> Send to owner
          </Button>
        </div>
      )}

      <Dialog
        open={askOpen}
        onClose={() => setAskOpen(false)}
        title="Ask for changes"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAskOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!comment.trim()}
              loading={busyBtn === "ask"}
              onClick={async () => {
                await act("ask", () => askScheduleChangesAction(data.projectId, comment));
                setAskOpen(false);
                setComment("");
              }}
              data-testid="schedule-ask-send"
            >
              Send back
            </Button>
          </>
        }
      >
        <label className="block text-sm">
          <span className="mb-1 block font-medium">What should change?</span>
          <textarea className={cn(inputClass, "min-h-24 py-2")} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
        </label>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- after approval

function AfterApproval({ data, isOwner, readOnly }: Props) {
  const router = useRouter();
  const toast = useToast();
  const u = data.upload!;
  const [link, setLink] = useState("");
  const [busyBtn, setBusyBtn] = useState<string | null>(null);
  const at = u.publishAt ? new Date(u.publishAt) : null;

  async function act(name: string, fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    setBusyBtn(name);
    const r = await fn();
    setBusyBtn(null);
    if (!r.ok) toast(r.error ?? "Something went wrong.", "error");
    else {
      toast(r.message ?? "Saved.");
      router.refresh();
    }
  }

  return (
    <div className="mt-4 space-y-4">
      <p className="text-sm text-zinc-600 dark:text-zinc-400" data-testid="schedule-approved-line">
        Approved by {u.approvedBy ?? "the owner"} for {at ? istLine(at) : "—"}.
      </p>
      <details className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Settings summary (10 lines)</summary>
        <ol className="list-decimal space-y-0.5 pl-5" data-testid="schedule-summary">
          {u.summary.map((l, i) => (
            <li key={i} className="break-words">
              {l}
            </li>
          ))}
        </ol>
      </details>

      {u.status === "failed" ? (
        <div className="rounded-lg border border-accent bg-accent/10 p-3 text-sm" role="alert" data-testid="schedule-failed">
          <p className="font-medium">{u.error?.what ?? "YouTube did not accept the upload."}</p>
          <p>{u.error?.try ?? "Try this instead: use the hand-off pack and upload in YouTube Studio."}</p>
          {isOwner && !readOnly ? (
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              {u.mode === "api" && u.failCount < 2 ? (
                <Button variant="secondary" loading={busyBtn === "retry"} onClick={() => act("retry", () => retryUploadAction(data.projectId))} data-testid="schedule-retry">
                  Try again
                </Button>
              ) : null}
              <Button loading={busyBtn === "handoff"} onClick={() => act("handoff", () => switchToHandoffAction(data.projectId))} data-testid="schedule-use-handoff">
                Use the hand-off pack
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {u.mode === "api" && u.status === "uploading" ? (
        u.job ? (
          <JobProgress key={u.job.id} jobId={u.job.id} initial={u.job} onFinished={() => router.refresh()} />
        ) : (
          <p className="text-sm">Uploading to YouTube…</p>
        )
      ) : null}

      {u.mode === "api" && ["scheduled", "live", "done"].includes(u.status) && at ? (
        <div className="space-y-2 text-sm" data-testid="schedule-api-done">
          <p className="font-medium text-green-700 dark:text-green-400">Scheduled on YouTube for {istLine(at)}.</p>
          {u.youtubeUrl ? <YouTubeLink url={u.youtubeUrl} /> : null}
          <p className="font-medium">Still to do in YouTube Studio</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Subtitles: Add → Auto-sync → paste the transcript (the API cannot do this).</li>
            <li>A/B test &quot;Title and thumbnail&quot; with all three, after it goes live.</li>
          </ul>
        </div>
      ) : null}

      {u.mode === "handoff" && data.handoff ? <HandoffCard data={data} /> : null}

      {u.mode === "handoff" && u.status === "approved_handoff" && !readOnly ? (
        <div className="space-y-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">YouTube link after scheduling</span>
            <input className={inputClass} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://youtu.be/…" data-testid="schedule-link" />
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button disabled={!link.trim()} loading={busyBtn === "mark"} onClick={() => act("mark", () => markScheduledAction(data.projectId, link))} data-testid="schedule-mark">
              Mark as scheduled in Studio
            </Button>
            {isOwner ? (
              <Button variant="ghost" loading={busyBtn === "undo"} onClick={() => act("undo", () => undoApprovalAction(data.projectId))} data-testid="schedule-undo">
                Change the time
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {u.mode === "handoff" && ["scheduled", "live", "done"].includes(u.status) && at ? (
        <div className="space-y-1 text-sm" data-testid="schedule-handoff-done">
          <p className="font-medium text-green-700 dark:text-green-400">
            Scheduled in YouTube Studio for {istLine(at)}
            {u.markedBy ? ` (marked by ${u.markedBy})` : ""}.
          </p>
          {u.youtubeUrl ? <YouTubeLink url={u.youtubeUrl} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function YouTubeLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400" data-testid="schedule-youtube-link">
      {url} <ExternalLink className="h-4 w-4" aria-hidden />
    </a>
  );
}

const dl = "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 sm:w-auto";

function HandoffCard({ data }: { data: ScheduleView }) {
  const router = useRouter();
  const toast = useToast();
  const h = data.handoff!;
  const u = data.upload!;
  const [zipping, setZipping] = useState(false);
  const zipJob = u.zip.job;
  const activeZip = zipJob && zipJob.status !== "failed" ? zipJob : null;

  return (
    <div className="space-y-4 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800" data-testid="handoff-card">
      <h3 className="font-heading text-lg">Hand-off pack</h3>
      {data.video?.countdown && u.status === "approved_handoff" ? (
        <p className="rounded-lg bg-amber-500/10 p-2 text-sm text-amber-800 dark:text-amber-300" data-testid="handoff-countdown">
          The video file is {data.video.countdown.toLowerCase()}. Upload it to YouTube before then.
        </p>
      ) : null}
      <VideoState data={data} />
      <div className="flex flex-col flex-wrap gap-2 sm:flex-row">
        {data.video?.downloadUrl ? (
          <a href={data.video.downloadUrl} className={dl} data-testid="handoff-video">
            <Download className="h-4 w-4" aria-hidden /> Download video (MP4)
          </a>
        ) : null}
        {h.thumbs.map((t) =>
          t.url ? (
            <a key={t.slot} href={t.url} className={dl} data-testid={`handoff-thumb-${t.slot}`}>
              <Download className="h-4 w-4" aria-hidden /> Thumbnail {t.slot}
            </a>
          ) : null,
        )}
        {u.zip.url ? (
          <a href={u.zip.url} className={dl} data-testid="handoff-zip">
            <Download className="h-4 w-4" aria-hidden /> Download everything (zip)
          </a>
        ) : null}
      </div>
      {!u.zip.url && activeZip ? <JobProgress key={activeZip.id} jobId={activeZip.id} initial={activeZip} onFinished={() => router.refresh()} /> : null}
      {!u.zip.url && !activeZip && data.video && !data.video.gone ? (
        data.workerOn ? (
          <div className="space-y-1">
            {zipJob?.status === "failed" ? <p className="text-sm text-accent">{zipJob.errorWhat ?? "The zip did not finish."} {zipJob.errorTry ?? ""}</p> : null}
            <Button
              variant="secondary"
              className="w-full sm:w-auto"
              loading={zipping}
              onClick={async () => {
                setZipping(true);
                const r = await packZipAction(data.projectId);
                setZipping(false);
                if (!r.ok) toast(r.error, "error");
                else router.refresh();
              }}
              data-testid="handoff-make-zip"
            >
              Make the zip (free)
            </Button>
          </div>
        ) : (
          <NotConnected isOwner={false} what="Worker" />
        )
      ) : null}

      <div>
        <p className="mb-2 text-sm font-medium">In YouTube Studio, in this order:</p>
        <ol className="space-y-3" data-testid="handoff-checklist">
          {h.checklist.map((item) => (
            <li key={item.n} className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950">
              <p className="text-sm font-medium">
                {item.n}. {item.title}
              </p>
              {item.help ? <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{item.help}</p> : null}
              {item.copies.length ? (
                <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {item.copies.map((c) => (
                    <CopyButton key={c.label} text={c.text} label={`Copy ${c.label.toLowerCase()}`} what={c.label} />
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
      <CopyButton text={h.brief} label="Copy brief for Claude" what="Brief" testId="handoff-brief" />
    </div>
  );
}
