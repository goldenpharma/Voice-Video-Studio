"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Mic, Square, UploadCloud } from "lucide-react";
import { Button, Card, CardTitle, NotConnected, ProgressBar, TextField, useToast } from "@/components/ui";
import { fetchJob } from "@/components/jobs/api";
import { usePoll } from "@/components/jobs/usePoll";
import { POLL_MS } from "@/lib/jobs-core";
import { CONSENT_SENTENCE, RECORD_SCRIPT, checkSampleFile } from "@/lib/voice-core";
import { startUpload } from "@/lib/upload-client";
import { createVoiceAction, discardVoiceAction, prepareSampleUploadAction } from "@/app/(app)/voices/new/actions";

const RECORD_SECONDS = 30;

type Phase =
  | { at: "form" }
  | { at: "uploading"; percent: number }
  | { at: "checking"; voiceId: string; jobId: string; percent: number; message: string }
  | { at: "ready" }
  | { at: "problems"; problems: string[] };

function formatBytes(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function CreateVoiceForm({ workerOn }: { workerOn: boolean }) {
  const toast = useToast();
  const ids = { file: useId(), consent: useId() };
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<Phase>({ at: "form" });
  const [recording, setRecording] = useState<number | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const choose = (f: File | null) => {
    if (!f) return;
    const check = checkSampleFile(f.name, f.size);
    setFileError(check.ok ? null : check.error);
    setFile(check.ok ? f : null);
  };

  const stopRecording = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (recorder.current?.state === "recording") recorder.current.stop();
    setRecording(null);
  };

  const record = async () => {
    if (recording !== null) return stopRecording();
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast("This browser cannot record. Upload a recording instead.", "error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/ogg";
      const rec = new MediaRecorder(stream, { mimeType: type });
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        choose(new File(parts, `recording.${type === "audio/webm" ? "webm" : "ogg"}`, { type }));
      };
      recorder.current = rec;
      rec.start();
      setRecording(RECORD_SECONDS);
      timer.current = setInterval(() => {
        setRecording((s) => {
          if (s === null) return null;
          if (s <= 1) {
            stopRecording();
            return null;
          }
          return s - 1;
        });
      }, 1000);
    } catch {
      toast("The microphone is blocked. Allow it in the browser, or upload a recording.", "error");
    }
  };

  const create = async () => {
    if (!consent || !file || !name.trim()) return;
    setPhase({ at: "uploading", percent: 0 });
    const prep = await prepareSampleUploadAction(file.name, file.size);
    if (!prep.ok || !prep.data) {
      setPhase({ at: "form" });
      toast(prep.ok ? "Could not get the upload ready." : prep.error, "error");
      return;
    }
    const target = prep.data;
    startUpload(file, target, {
      onProgress: (sent, total) => setPhase({ at: "uploading", percent: total ? Math.round((sent / total) * 100) : 0 }),
      onError: (msg) => {
        setPhase({ at: "form" });
        toast(msg, "error");
      },
      onSuccess: async () => {
        const r = await createVoiceAction({ voiceId: target.voiceId, name, fileName: file.name, bytes: file.size, path: target.path, consent });
        if (!r.ok || !r.data) {
          setPhase({ at: "form" });
          toast(r.ok ? "Could not save the voice." : r.error, "error");
          return;
        }
        setPhase({ at: "checking", voiceId: r.data.voiceId, jobId: r.data.jobId, percent: 5, message: "Listening to your recording" });
      },
    });
  };

  usePoll(
    async () => {
      if (phase.at !== "checking") return;
      const job = await fetchJob(phase.jobId);
      if (!job) return;
      if (job.status === "queued" || job.status === "running") {
        setPhase({ ...phase, percent: Math.max(5, job.percent), message: job.message ?? phase.message });
        return;
      }
      if (job.status === "done" && job.result?.ok === true) return setPhase({ at: "ready" });
      if (job.status === "done") {
        const problems = Array.isArray(job.result?.problems) ? (job.result.problems as unknown[]).map(String) : [];
        return setPhase({ at: "problems", problems: problems.length ? problems : ["The recording did not pass the checks."] });
      }
      await discardVoiceAction(phase.voiceId);
      setPhase({ at: "problems", problems: [job.errorWhat ?? "The check did not finish.", job.errorTry ?? "Try again in a minute."] });
    },
    POLL_MS,
    phase.at === "checking",
  );

  if (phase.at === "ready") {
    return (
      <Card className="space-y-3">
        <p className="flex items-center gap-2 font-medium text-green-700 dark:text-green-400">
          <CheckCircle2 className="h-5 w-5" aria-hidden /> Your voice is ready.
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">It is in Voices → My voices, with a short preview made from a fixed test sentence.</p>
        <Link href="/voices" className="inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
          Go to Voices
        </Link>
      </Card>
    );
  }

  const busy = phase.at === "uploading" || phase.at === "checking";
  const canCreate = consent && Boolean(file) && Boolean(name.trim()) && !busy;

  return (
    <div className="max-w-2xl space-y-4">
      {phase.at === "problems" ? (
        <div role="alert" className="rounded-xl border border-accent/40 bg-accent/10 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-accent">
            <AlertTriangle className="h-4 w-4" aria-hidden /> The recording needs fixing
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {phase.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="mt-2">Record or upload again, then press Create voice.</p>
        </div>
      ) : null}

      <Card className="space-y-2">
        <CardTitle>1. Name the voice</CardTitle>
        <TextField label="Voice name" placeholder="e.g. Sidfiy — calm" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} disabled={busy} />
      </Card>

      <Card className="space-y-3">
        <CardTitle>2. Upload or record 30 seconds</CardTitle>
        <label
          htmlFor={ids.file}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            choose(e.dataTransfer.files?.[0] ?? null);
          }}
          className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 p-6 text-center text-sm hover:border-indigo-500 dark:border-zinc-700"
        >
          {file ? <CheckCircle2 className="h-7 w-7 text-green-600" aria-hidden /> : <UploadCloud className="h-7 w-7 text-zinc-400" aria-hidden />}
          <span className="font-medium">{file ? file.name : "Drop your recording here, or tap to choose"}</span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">{file ? formatBytes(file.size) : "WAV, MP3 or M4A, 20–60 seconds, one speaker"}</span>
        </label>
        <input
          id={ids.file}
          type="file"
          accept=".wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a"
          className="sr-only"
          onChange={(e) => choose(e.target.files?.[0] ?? null)}
          aria-label="Voice recording file"
          disabled={busy}
        />
        {fileError ? <p className="text-sm text-accent">{fileError}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant={recording !== null ? "danger" : "secondary"} onClick={record} disabled={busy}>
            {recording !== null ? <Square className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
            {recording !== null ? `Stop (${recording} s left)` : "Record"}
          </Button>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Quiet room, phone or headset mic close to your mouth.</span>
        </div>
        {recording !== null ? (
          <div className="rounded-lg bg-zinc-100 p-3 text-sm leading-relaxed dark:bg-zinc-800">
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">Read this out loud</p>
            {RECORD_SCRIPT}
          </div>
        ) : null}
      </Card>

      <Card className="space-y-3">
        <CardTitle>3. Permission</CardTitle>
        <label htmlFor={ids.consent} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input
            id={ids.consent}
            type="checkbox"
            className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            disabled={busy}
          />
          <span className="font-medium">{CONSENT_SENTENCE}</span>
        </label>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Your tick is saved with your name and the time.</p>
      </Card>

      {phase.at === "uploading" ? <ProgressBar value={phase.percent} label={`Uploading your recording — ${phase.percent}%`} /> : null}
      {phase.at === "checking" ? <ProgressBar value={phase.percent} label={phase.message} /> : null}

      {workerOn ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={create} disabled={!canCreate} loading={busy}>
            4. Create voice
          </Button>
          {!consent ? <span className="text-sm text-zinc-500 dark:text-zinc-400">Tick the box to continue</span> : null}
        </div>
      ) : (
        <NotConnected isOwner what="Worker" />
      )}
    </div>
  );
}
