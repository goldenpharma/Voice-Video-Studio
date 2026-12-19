"use client";

import Link from "next/link";
import { useCallback, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, Info, Loader2, Mic, Pause, Play, RefreshCw, UploadCloud, XCircle } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, NotConnected, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { Waveform } from "@/components/voice/Waveform";
import { formatDuration, formatExpiresIn } from "@/lib/format";
import { checkVoiceoverFile } from "@/lib/projects-core";
import { audioExt } from "@/lib/audio-download-core";
import { saveFromUrl } from "@/lib/save-file";
import { isActive, type JobView } from "@/lib/jobs-core";
import { VOICEOVER_EXPIRED, canAccept, checkRows, statusLine, type CheckRow, type RowLevel, type VoiceoverRow } from "@/lib/voiceover-core";
import {
  acceptVoiceoverAction,
  addVoiceoverAction,
  changedLineAction,
  checkAgainAction,
  prepareLineAction,
  prepareVoiceoverAction,
  replaceLineAction,
  voiceoverAudioAction,
  voiceoverDownloadAction,
} from "@/app/(app)/projects/[id]/voiceover-actions";
import { UploadDrop } from "./UploadDrop";

export type VoiceoverViewData = {
  vo: VoiceoverRow;
  step2Done?: boolean;
  expired: boolean;
  expiresAt: string | null;
  job: JobView | null;
  sentences: { i: number; text: string; t0: number; t1: number }[];
};

export type VoiceoverPanelProps = {
  projectId: string;
  isOwner: boolean;
  workerOn: boolean;
  /** English videos can make a single line with a free voice. */
  canMakeLine: boolean;
  view: VoiceoverViewData | null;
  studioOpen: boolean;
};

const AUDIO_ACCEPT = ".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a";
const LINE_ACCEPT = ".mp3,.wav,.m4a,.webm,.ogg,audio/*";

const ICONS: Record<RowLevel, { Icon: typeof CheckCircle2; cls: string; label: string }> = {
  ok: { Icon: CheckCircle2, cls: "text-green-600", label: "Fine" },
  info: { Icon: Info, cls: "text-zinc-400", label: "Information" },
  warn: { Icon: AlertTriangle, cls: "text-amber-500", label: "Listen to this" },
  bad: { Icon: XCircle, cls: "text-accent", label: "Problem" },
  wait: { Icon: Loader2, cls: "animate-spin text-indigo-500", label: "Checking" },
};

/** One shared player for the voiceover: "play from" for the check card's play buttons. */
export function usePlayer(voiceoverId: string | null) {
  const toast = useToast();
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  const [playingAt, setPlayingAt] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);

  const playFrom = useCallback(
    async (at: number, key: number = at) => {
      if (!voiceoverId) return;
      const a = audio.current;
      if (!a) return;
      if (playingAt === key && !a.paused) {
        a.pause();
        return;
      }
      if (!url.current) {
        const r = await voiceoverAudioAction(voiceoverId);
        if (!r.ok || !r.data) {
          toast(r.ok ? VOICEOVER_EXPIRED : r.error, "error");
          return;
        }
        url.current = r.data.url;
        a.src = r.data.url;
      }
      try {
        a.currentTime = Math.max(0, at);
        await a.play();
        setPlayingAt(key);
      } catch {
        toast("Could not play the audio.", "error");
      }
    },
    [voiceoverId, playingAt, toast],
  );

  const element = (
    <audio
      ref={audio}
      preload="none"
      onPause={() => setPlayingAt(null)}
      onEnded={() => setPlayingAt(null)}
      onTimeUpdate={(e) => setProgress(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0)}
    />
  );
  return { playFrom, playingAt, progress, element, seek: (f: number) => audio.current && audio.current.duration && (audio.current.currentTime = f * audio.current.duration) };
}

export function PlayAt({ label, at, onPlay, playing }: { label: string; at: number; onPlay: (at: number) => void; playing: boolean }) {
  return (
    <Button variant="secondary" size="sm" className="min-w-11" onClick={() => onPlay(at)} aria-label={`${playing ? "Pause" : "Play"} at ${label}`}>
      {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
      <span className="tabular-nums">{label}</span>
    </Button>
  );
}

function ChoiceCards({ projectId, onUpload, studioOpen }: { projectId: string; onUpload: () => void; studioOpen: boolean }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Link
        href={`/projects/${projectId}?tab=voice&make=1#voice-studio`}
        className={cn(
          "flex min-h-28 flex-col gap-2 rounded-xl border border-zinc-200 bg-white p-4 hover:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900",
          studioOpen && "border-indigo-500",
        )}
      >
        <Mic className="h-6 w-6 text-indigo-500" aria-hidden />
        <span className="font-heading text-xl">Make the voice here</span>
        <span className="text-sm text-zinc-500 dark:text-zinc-400">Use a voice from the studio. Free voices cost nothing.</span>
      </Link>
      <button
        type="button"
        onClick={onUpload}
        className="flex min-h-28 flex-col gap-2 rounded-xl border border-zinc-200 bg-white p-4 text-left hover:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <UploadCloud className="h-6 w-6 text-indigo-500" aria-hidden />
        <span className="font-heading text-xl">Upload a finished voiceover</span>
        <span className="text-sm text-zinc-500 dark:text-zinc-400">From Decible or any tool. MP3, WAV or M4A.</span>
      </button>
    </div>
  );
}

function VoiceoverUpload({ projectId, onDone }: { projectId: string; onDone: (jobId: string | null) => void }) {
  const toast = useToast();
  return (
    <UploadDrop
      label="Drop the voiceover here, or tap to choose"
      hint="MP3, WAV or M4A, up to 500 MB. From Decible or any tool."
      accept={AUDIO_ACCEPT}
      check={(name, bytes) => {
        const c = checkVoiceoverFile(name, bytes);
        return c.ok ? null : c.error;
      }}
      prepare={(name, bytes) => prepareVoiceoverAction(projectId, name, bytes)}
      finish={async (t, f) => {
        const r = await addVoiceoverAction(projectId, { path: t.path, bytes: f.size, fileName: f.name });
        if (!r.ok) {
          toast(r.error, "error");
          return false;
        }
        toast(r.message ?? "Voiceover added.", "ok");
        onDone(r.data?.jobId ?? null);
        return true;
      }}
    />
  );
}

function ReplaceLineDialog({
  voiceoverId,
  sentence,
  canMakeLine,
  onClose,
  onStarted,
}: {
  voiceoverId: string;
  sentence: { i: number; text: string } | null;
  canMakeLine: boolean;
  onClose: () => void;
  onStarted: () => void;
}) {
  const toast = useToast();
  const [pending, start] = useTransition();
  if (!sentence) return null;
  const generate = () =>
    start(async () => {
      const r = await replaceLineAction(voiceoverId, sentence.i, { generate: true });
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Replacing the line.", "ok");
      onStarted();
    });
  return (
    <Dialog open onClose={onClose} title={`Replace line ${sentence.i + 1}`}>
      <p className="mb-3 text-sm">“{sentence.text}”</p>
      <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">The new line goes in between the pauses around this sentence, then the voiceover is checked again.</p>
      <UploadDrop
        label="Drop the new recording of this line"
        hint="Just this one line. MP3, WAV or M4A."
        accept={LINE_ACCEPT}
        check={(name, bytes) => (bytes <= 0 ? "This file is empty." : /\.(mp3|wav|m4a|webm|ogg)$/i.test(name) ? null : "Choose an MP3, WAV or M4A file.")}
        prepare={(name, bytes) => prepareLineAction(voiceoverId, name, bytes)}
        finish={async (t, f) => {
          const r = await replaceLineAction(voiceoverId, sentence.i, { path: t.path, bytes: f.size, fileName: f.name });
          if (!r.ok) {
            toast(r.error, "error");
            return false;
          }
          toast(r.message ?? "Replacing the line.", "ok");
          onStarted();
          return true;
        }}
      />
      {canMakeLine ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <Button variant="secondary" onClick={generate} loading={pending}>
            Make this line with a free voice
          </Button>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Free. Uses the take&apos;s voice or the channel&apos;s free voice.</span>
        </div>
      ) : null}
    </Dialog>
  );
}

function RowView({ row, playFrom, playingAt }: { row: CheckRow; playFrom: (at: number) => void; playingAt: number | null }) {
  const { Icon, cls, label } = ICONS[row.level];
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start" data-testid={`check-row-${row.id}`} data-level={row.level}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", cls)} aria-label={label} />
        <div className="min-w-0">
          <p className="font-medium">{row.title}</p>
          <p className="break-words text-sm text-zinc-600 dark:text-zinc-300">{row.line}</p>
        </div>
      </div>
      {row.items.length && row.id !== "script" ? (
        <div className="flex flex-wrap gap-2 pl-8 sm:pl-0">
          {row.items.map((it, k) => (
            <PlayAt key={k} label={it.label} at={it.at} onPlay={playFrom} playing={playingAt === it.at} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** The Voice tab top: choose how to get the voiceover, then the check card (step 2). */
export function VoiceoverPanel({ projectId, isOwner, workerOn, canMakeLine, view, studioOpen }: VoiceoverPanelProps) {
  const router = useRouter();
  const toast = useToast();
  const listenId = useId();
  const [showUpload, setShowUpload] = useState(false);
  const [listened, setListened] = useState(false);
  const [useAnyway, setUseAnyway] = useState(false);
  const [replacing, setReplacing] = useState<{ i: number; text: string } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const vo = view?.vo ?? null;
  const player = usePlayer(vo?.id ?? null);
  const refresh = useCallback(() => router.refresh(), [router]);

  const activeJob = jobId ?? (view?.job && (isActive(view.job.status) || view.job.status === "failed" || view.job.status === "cancelled") ? view.job.id : null);

  if (!vo) {
    return (
      <Card className="space-y-4" data-testid="voiceover-panel">
        <div>
          <CardTitle>Voiceover</CardTitle>
          <CardHint>Make the voice here, or upload a finished voiceover. It is checked as soon as it is in.</CardHint>
        </div>
        <ChoiceCards projectId={projectId} onUpload={() => setShowUpload(true)} studioOpen={studioOpen} />
        {showUpload ? (
          workerOn ? (
            <VoiceoverUpload
              projectId={projectId}
              onDone={(id) => {
                setShowUpload(false);
                if (id) setJobId(id);
                refresh();
              }}
            />
          ) : (
            <NotConnected isOwner={isOwner} what="Worker" />
          )
        ) : null}
      </Card>
    );
  }

  /** Saves the voiceover as a file, to use in any other platform. */
  const download = (which: "original" | "wav") =>
    start(async () => {
      const r = await voiceoverDownloadAction(vo.id, which);
      if (r.ok && r.data) saveFromUrl(r.data.url);
      else if (!r.ok) toast(r.error, "error");
    });

  const rows = checkRows(vo);
  const anyWarn = rows.some((r) => r.level === "warn");
  const failedRule = rows.some((r) => r.level === "bad");
  const ownerOverride = isOwner && (useAnyway || Boolean(view?.step2Done));
  const can = canAccept(rows, listened, { ownerOverride });
  const accepted = Boolean(vo.accepted_at);
  const exp = formatExpiresIn(view!.expiresAt);
  const runs = vo.intake_report?.unmatchedRuns ?? [];
  const rerecord = new Set(vo.intake_report?.rerecord ?? []);
  const sentences = view!.sentences;

  const checkAgain = () =>
    start(async () => {
      const r = await checkAgainAction(vo.id);
      if (!r.ok) return toast(r.error, "error");
      setJobId(r.data?.jobId ?? null);
      refresh();
    });
  const accept = () =>
    start(async () => {
      const r = await acceptVoiceoverAction(vo.id, listened, ownerOverride);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Voiceover accepted.", "ok");
      refresh();
    });
  const lineChoice = (k: number, choice: "update_script" | "rerecord") =>
    start(async () => {
      const r = await changedLineAction(vo.id, k, choice);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Saved.", "ok");
      refresh();
    });

  return (
    <div className="space-y-4" data-testid="voiceover-panel">
      {player.element}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>Voiceover</CardTitle>
            <p className="break-words text-sm text-zinc-500 dark:text-zinc-400">
              {vo.name || "Voiceover"} · {vo.duration_seconds != null ? formatDuration(Number(vo.duration_seconds)) : "measuring"} · {statusLine(vo.intake_status, vo.accepted_at, vo.intake_report?.autoCheck)}
            </p>
          </div>
          {exp && !view!.expired ? <span className={cn("text-xs", exp.soon ? "text-amber-600 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400")}>{exp.text}</span> : null}
        </div>
        {view!.expired ? (
          <div role="alert" className="rounded-xl border border-amber-500/60 p-3 text-sm">
            {VOICEOVER_EXPIRED}
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <Button variant="primary" className="w-11 px-0" aria-label={player.playingAt === -1 ? "Pause" : "Play the voiceover"} onClick={() => player.playFrom(0, -1)}>
              {player.playingAt === -1 ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="h-5 w-5" aria-hidden />}
            </Button>
            <div className="min-w-0 flex-1">
              {vo.peaks?.length ? <Waveform peaks={vo.peaks} progress={player.progress} onSeek={(f) => player.seek(f)} /> : <div className="h-16 rounded bg-zinc-100 dark:bg-zinc-800" />}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setShowUpload((s) => !s)}>
            <UploadCloud className="h-4 w-4" aria-hidden /> Replace voiceover
          </Button>
          {!view!.expired ? (
            <>
              <Button variant="secondary" onClick={() => download("original")} disabled={pending} data-testid="voiceover-download">
                <Download className="h-4 w-4" aria-hidden /> Download {audioExt(vo.original_path).toUpperCase()}
              </Button>
              {vo.wav_path && audioExt(vo.original_path) !== "wav" ? (
                <Button variant="secondary" onClick={() => download("wav")} disabled={pending} data-testid="voiceover-download-wav">
                  <Download className="h-4 w-4" aria-hidden /> Download WAV
                </Button>
              ) : null}
            </>
          ) : null}
          {workerOn ? (
            <Button variant="secondary" onClick={checkAgain} loading={pending} disabled={view!.expired || Boolean(activeJob && view?.job && isActive(view.job.status))}>
              <RefreshCw className="h-4 w-4" aria-hidden /> Check again
            </Button>
          ) : null}
          <Link
            href={`/projects/${projectId}?tab=voice&make=1#voice-studio`}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Mic className="h-4 w-4" aria-hidden /> Make the voice here
          </Link>
        </div>
        {showUpload ? (
          workerOn ? (
            <VoiceoverUpload
              projectId={projectId}
              onDone={(id) => {
                setShowUpload(false);
                if (id) setJobId(id);
                refresh();
              }}
            />
          ) : (
            <NotConnected isOwner={isOwner} what="Worker" />
          )
        ) : null}
      </Card>

      {!workerOn && !accepted && vo.intake_status === "checking" ? <NotConnected isOwner={isOwner} what="Worker" /> : null}
      {activeJob ? <JobProgress key={activeJob} jobId={activeJob} initial={view?.job?.id === activeJob ? view.job : null} onFinished={() => refresh()} /> : null}

      <Card data-testid="voiceover-check">
        <CardTitle>Voiceover check</CardTitle>
        <CardHint>Step 2. Listen to anything amber before you accept.</CardHint>
        <ul className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
          {rows.map((r) => (
            <RowView key={r.id} row={r} playFrom={(at) => player.playFrom(at)} playingAt={player.playingAt} />
          ))}
        </ul>

        {runs.length ? (
          <div className="mt-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <h3 className="font-medium">Lines that changed or are missing</h3>
            <ul className="mt-2 space-y-4">
              {runs.map((run, k) => {
                const first = run.sentences[0] ?? 0;
                const s = sentences[first];
                return (
                  <li key={k} className="space-y-2 text-sm" data-testid="changed-line">
                    <p>
                      <span className="text-zinc-500 dark:text-zinc-400">Script: </span>
                      {run.script}
                    </p>
                    <p>
                      <span className="text-zinc-500 dark:text-zinc-400">Heard: </span>
                      {run.heard || <em>nothing</em>}
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap [&>button]:w-full sm:[&>button]:w-auto">
                      <PlayAt label={formatDuration(run.t0)} at={Math.max(0, run.t0 - 0.5)} onPlay={(at) => player.playFrom(at)} playing={player.playingAt === Math.max(0, run.t0 - 0.5)} />
                      <Button variant="secondary" size="sm" onClick={() => lineChoice(k, "update_script")} disabled={pending || !run.heard}>
                        Update script to what was said
                      </Button>
                      {rerecord.has(first) ? (
                        <span className="inline-flex min-h-11 items-center text-xs text-zinc-500 dark:text-zinc-400">You will re-record this line.</span>
                      ) : (
                        <Button variant="secondary" size="sm" onClick={() => lineChoice(k, "rerecord")} disabled={pending}>
                          I will re-record this line
                        </Button>
                      )}
                      {workerOn && s ? (
                        <Button variant="ghost" size="sm" onClick={() => setReplacing({ i: s.i, text: s.text })} disabled={view!.expired}>
                          Replace this line&apos;s audio
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="mt-4 flex flex-col gap-3 border-t border-zinc-200 pt-4 sm:flex-row sm:items-center dark:border-zinc-800">
          {accepted ? (
            <p className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-400">
              <CheckCircle2 className="h-5 w-5" aria-hidden /> Voiceover accepted. Step 2 is done.
            </p>
          ) : (
            <>
              {anyWarn ? (
                <label htmlFor={listenId} className="flex min-h-11 items-center gap-2 text-sm">
                  <input id={listenId} type="checkbox" className="h-5 w-5" checked={listened} onChange={(e) => setListened(e.target.checked)} />
                  I have listened to these
                </label>
              ) : null}
              {failedRule && isOwner && !view?.step2Done ? (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="h-5 w-5" checked={useAnyway} onChange={(e) => setUseAnyway(e.target.checked)} />
                  Use it anyway (owner)
                </label>
              ) : null}
              <div className="flex flex-1 flex-wrap items-center gap-3 sm:justify-end">
                {!can.ok ? <p className="text-sm text-zinc-500 dark:text-zinc-400">{can.reason}</p> : null}
                <Button onClick={accept} loading={pending} disabled={!can.ok || view!.expired}>
                  Accept voiceover
                </Button>
              </div>
            </>
          )}
        </div>
      </Card>

      <ReplaceLineDialog
        voiceoverId={vo.id}
        sentence={replacing}
        canMakeLine={canMakeLine}
        onClose={() => setReplacing(null)}
        onStarted={() => {
          setReplacing(null);
          refresh();
        }}
      />
    </div>
  );
}
