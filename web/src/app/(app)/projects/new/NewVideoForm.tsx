"use client";

import { spokenLength } from "@/lib/script-length";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, Mic, Search, UploadCloud } from "lucide-react";
import { Button, Card, CardHint, CardTitle, ProgressBar, TextField, inputClass } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { ChannelBadge } from "@/components/channels/ChannelBadge";
import { LANGUAGE_LABELS, LOOK_LABELS, LOOKS, type Channel, type Look } from "@/lib/channels-core";
import { formatBytes, formatDuration } from "@/lib/format";
import { checkVoiceoverFile, istToUtcIso, type StartMode } from "@/lib/projects-core";
import { startUpload, type UploadHandle } from "@/lib/upload-client";
import { createProjectAction, prepareVoiceoverUploadAction, type UploadTarget } from "../actions";

const MODES: { id: StartMode; title: string; line: string; icon: typeof FileText }[] = [
  { id: "script", title: "Paste a script", line: "Turn your words into a voiceover and video.", icon: FileText },
  { id: "voiceover", title: "Upload a voiceover", line: "Start from a voice file you already have.", icon: Mic },
  { id: "research", title: "Research a topic", line: "Opens Research for this channel.", icon: Search },
];

type UploadState =
  | { phase: "idle" }
  | { phase: "uploading"; sent: number; total: number }
  | { phase: "stopped"; sent: number; total: number }
  | { phase: "done" };

function StepHeading({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div className="mb-3">
      <CardTitle>
        <span className="mr-2 text-indigo-600 dark:text-indigo-400">{n}.</span>
        {title}
      </CardTitle>
      <CardHint>{hint}</CardHint>
    </div>
  );
}

function ScriptStats({ text, wpm, minSeconds }: { text: string; wpm: number; minSeconds: number | null }) {
  const len = spokenLength(text, wpm);
  const words = len.words;
  const secs = len.seconds;
  return (
    <div className="mt-2 space-y-1 text-sm">
      <p className="text-zinc-500 dark:text-zinc-400">
        {len.tamil ? `${len.chars.toLocaleString("en-IN")} characters` : `${words.toLocaleString("en-IN")} words`} · about {formatDuration(secs)} {len.rateLine}
      </p>
      {words > 0 && minSeconds !== null && secs < minSeconds ? (
        <p className="text-amber-600 dark:text-amber-400">
          This script is about {formatDuration(secs)}. This channel needs at least {formatDuration(minSeconds)}.
        </p>
      ) : null}
    </div>
  );
}

export function NewVideoForm({ channels, initialMode, initialChannel }: { channels: Channel[]; initialMode: StartMode; initialChannel: string | null }) {
  const router = useRouter();
  const ids = { script: useId(), facts: useId(), look: useId(), file: useId(), date: useId(), time: useId() };
  const [channelId, setChannelId] = useState<string | null>(initialChannel);
  const [mode, setMode] = useState<StartMode>(initialMode);
  const [script, setScript] = useState("");
  const [title, setTitle] = useState("");
  const [look, setLook] = useState<Look>(() => channels.find((c) => c.id === initialChannel)?.default_look ?? "doodle");
  const [lookTouched, setLookTouched] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("00:00");
  const [facts, setFacts] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [upload, setUpload] = useState<UploadState>({ phase: "idle" });
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const handle = useRef<UploadHandle | null>(null);
  const resolveUpload = useRef<((ok: boolean) => void) | null>(null);
  // The upload target is kept in a ref so a just-prepared target is seen at once (no wait for a re-render).
  const targetRef = useRef<(UploadTarget & { fileKey: string }) | null>(null);

  const channel = useMemo(() => channels.find((c) => c.id === channelId) ?? null, [channels, channelId]);

  useEffect(() => () => handle.current?.abort(), []);

  const pickChannel = (c: Channel) => {
    setChannelId(c.id);
    if (!lookTouched) setLook(c.default_look);
    setTime((c.schedule_time_ist ?? "00:00").slice(0, 5));
    if (error?.field === "channelId") setError(null);
  };

  const chooseFile = (f: File | null) => {
    setError(null);
    if (!f) return setFile(null);
    const check = checkVoiceoverFile(f.name, f.size);
    if (!check.ok) {
      setFile(null);
      setError({ field: "file", text: check.error });
      return;
    }
    handle.current?.abort();
    setFile(f);
    targetRef.current = null;
    setUpload({ phase: "idle" });
  };

  /** Uploads (or resumes) the chosen file; resolves true when it is stored. */
  const runUpload = (t: UploadTarget, f: File) =>
    new Promise<boolean>((resolve) => {
      resolveUpload.current = resolve;
      setUpload({ phase: "uploading", sent: 0, total: f.size });
      handle.current = startUpload(f, t, {
        onProgress: (sent, total) => setUpload({ phase: "uploading", sent, total }),
        onSuccess: () => {
          setUpload({ phase: "done" });
          resolveUpload.current?.(true);
        },
        onError: (message) => {
          setUpload((u) => ({ phase: "stopped", sent: u.phase === "uploading" ? u.sent : 0, total: f.size }));
          setError({ field: "file", text: message });
          resolveUpload.current?.(false);
        },
      });
    });

  /** Carries on a stopped upload from where it stopped; resolves true when it is stored. */
  const resumeUpload = (f: File) =>
    new Promise<boolean>((resolve) => {
      resolveUpload.current = resolve;
      setUpload((u) => ({ phase: "uploading", sent: u.phase === "stopped" ? u.sent : 0, total: f.size }));
      handle.current!.resume();
    });

  const resume = () =>
    start(async () => {
      if (!handle.current || !file) return;
      setError(null);
      if (await resumeUpload(file)) await finish();
    });

  const validate = (): boolean => {
    if (!channel) {
      setError({ field: "channelId", text: "Pick a channel." });
      return false;
    }
    if (mode === "script" && !script.trim()) {
      setError({ field: "scriptText", text: "Paste the script first." });
      return false;
    }
    if (mode === "voiceover" && !file) {
      setError({ field: "file", text: "Choose the voiceover file first." });
      return false;
    }
    if (!title.trim()) {
      setError({ field: "title", text: "Type a working title." });
      return false;
    }
    return true;
  };

  const finish = async () => {
    const t = targetRef.current;
    const vo = mode === "voiceover" && t && file ? { projectId: t.projectId, path: t.path, bytes: file.size, fileName: file.name } : null;
    const r = await createProjectAction({
      channelId: channel!.id,
      title,
      startMode: mode,
      look,
      scriptText: mode === "research" ? "" : script,
      factsAlreadyFixed: facts,
      plannedPublishAt: istToUtcIso(date, time),
      voiceover: vo,
    });
    if (r.ok && r.data) router.push(`/projects/${r.data.id}`);
    else if (!r.ok) setError({ field: r.field, text: r.error });
  };

  const create = () =>
    start(async () => {
      setError(null);
      if (!validate()) return;
      if (mode === "voiceover" && file && upload.phase !== "done") {
        const key = `${file.name}:${file.size}:${file.lastModified}`;
        let t = targetRef.current && targetRef.current.fileKey === key ? targetRef.current : null;
        if (!t) {
          const prep = await prepareVoiceoverUploadAction(file.name, file.size);
          if (!prep.ok || !prep.data) {
            setError({ field: "file", text: prep.ok ? "Could not get the upload ready." : prep.error });
            return;
          }
          t = { ...prep.data, fileKey: key };
          targetRef.current = t;
        }
        const ok = upload.phase === "stopped" && handle.current ? await resumeUpload(file) : await runUpload(t, file);
        if (!ok) return;
      }
      await finish();
    });

  const fieldError = (f: string) => (error?.field === f ? error.text : null);
  const uploading = upload.phase === "uploading";

  return (
    <form
      className="space-y-4 pb-28 md:pb-0"
      onSubmit={(e) => {
        e.preventDefault();
        create();
      }}
      noValidate
    >
      <Card>
        <StepHeading n={1} title="Channel" hint="The channel's rules, look and voice are used for this video." />
        <div role="radiogroup" aria-label="Channel" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {channels.map((c) => {
            const selected = c.id === channelId;
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => pickChannel(c)}
                className={cn(
                  "flex min-h-11 items-start gap-3 rounded-xl border p-3 text-left transition-colors lg:flex-col",
                  selected ? "border-indigo-500 bg-indigo-600/10" : "border-zinc-200 hover:border-indigo-400 dark:border-zinc-800",
                )}
              >
                <ChannelBadge slug={c.slug} name={c.name} className="h-9 w-9 text-base" />
                <span className="min-w-0">
                  <span className="block font-medium">{c.name}</span>
                  <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                    {LOOK_LABELS[c.default_look]} · {LANGUAGE_LABELS[c.language]} · at least {formatDuration(c.min_length_seconds)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {fieldError("channelId") ? <p className="mt-2 text-sm text-accent">{fieldError("channelId")}</p> : null}
      </Card>

      <Card>
        <StepHeading n={2} title="How to start" hint="Paste a script, upload a voiceover, or research a topic." />
        <div role="radiogroup" aria-label="How to start" className="grid gap-3 sm:grid-cols-3">
          {MODES.map(({ id, title: t, line, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              onClick={() => {
                setMode(id);
                setError(null);
              }}
              className={cn(
                "flex min-h-11 items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                mode === id ? "border-indigo-500 bg-indigo-600/10" : "border-zinc-200 hover:border-indigo-400 dark:border-zinc-800",
              )}
            >
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden />
              <span>
                <span className="block font-medium">{t}</span>
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">{line}</span>
              </span>
            </button>
          ))}
        </div>

        {mode === "script" ? (
          <div className="mt-4">
            <label htmlFor={ids.script} className="mb-1 block text-sm font-medium">
              Script
            </label>
            <textarea
              id={ids.script}
              rows={12}
              value={script}
              onChange={(e) => setScript(e.target.value)}
              placeholder="Paste the voiceover script here. Leave a blank line between paragraphs."
              className={cn(inputClass, "py-2 leading-relaxed")}
            />
            {fieldError("scriptText") ? <p className="mt-1 text-sm text-accent">{fieldError("scriptText")}</p> : null}
            <ScriptStats text={script} wpm={channel?.words_per_minute ?? 179} minSeconds={channel?.min_length_seconds ?? null} />
          </div>
        ) : null}

        {mode === "voiceover" ? (
          <div className="mt-4 space-y-4">
            <div>
              <label
                htmlFor={ids.file}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  chooseFile(e.dataTransfer.files?.[0] ?? null);
                }}
                className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 p-6 text-center text-sm hover:border-indigo-500 dark:border-zinc-700"
              >
                {upload.phase === "done" ? (
                  <CheckCircle2 className="h-7 w-7 text-green-600" aria-hidden />
                ) : (
                  <UploadCloud className="h-7 w-7 text-zinc-400" aria-hidden />
                )}
                <span className="font-medium">{file ? file.name : "Drop the voiceover here, or tap to choose"}</span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">{file ? formatBytes(file.size) : "MP3, WAV or M4A, up to 500 MB"}</span>
              </label>
              <input
                id={ids.file}
                type="file"
                accept=".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a"
                className="sr-only"
                onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
                aria-label="Voiceover file"
              />
              {upload.phase === "uploading" || upload.phase === "stopped" ? (
                <div className="mt-3">
                  <ProgressBar
                    value={upload.total ? Math.round((upload.sent / upload.total) * 100) : 0}
                    label={`Uploading voiceover — ${formatBytes(upload.sent)} of ${formatBytes(upload.total)}`}
                  />
                </div>
              ) : null}
              {fieldError("file") ? (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <p className="text-sm text-accent">{fieldError("file")}</p>
                  {upload.phase === "stopped" ? (
                    <Button variant="secondary" onClick={resume} loading={pending}>
                      Resume
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {upload.phase === "done" ? <p className="mt-2 text-sm text-green-700 dark:text-green-400">Voiceover uploaded.</p> : null}
              <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">The voiceover is checked as soon as the video is made (length, silences, distortion and changed lines).</p>
            </div>
            <div>
              <label htmlFor={ids.script} className="mb-1 block text-sm font-medium">
                Script (optional)
              </label>
              <textarea
                id={ids.script}
                rows={6}
                value={script}
                onChange={(e) => setScript(e.target.value)}
                placeholder="Paste the script the voiceover was read from, if you have it."
                className={cn(inputClass, "py-2 leading-relaxed")}
              />
              {script.trim() ? <ScriptStats text={script} wpm={channel?.words_per_minute ?? 179} minSeconds={channel?.min_length_seconds ?? null} /> : null}
            </div>
          </div>
        ) : null}

        {mode === "research" ? (
          <div className="mt-4 flex flex-col items-start gap-3 rounded-xl border border-dashed border-zinc-300 p-4 text-sm dark:border-zinc-700">
            <p className="text-zinc-600 dark:text-zinc-400">
              Research searches YouTube first, then suggests an angle, 3 titles and a script in this channel&apos;s rules. Its last step creates the video for you.
            </p>
            {channel ? (
              <Link
                href={`/research?channel=${channel.slug}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
              >
                <Search className="h-4 w-4" aria-hidden /> Open Research for {channel.name}
              </Link>
            ) : (
              <p className="font-medium">Pick a channel first (step 1).</p>
            )}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Or create an empty video now and add the script later.</p>
          </div>
        ) : null}
      </Card>

      <Card>
        <StepHeading n={3} title="Details" hint="A working title is enough. You can change everything later." />
        <div className="grid gap-4 md:grid-cols-2">
          <TextField label="Working title" value={title} onChange={(e) => setTitle(e.target.value)} error={fieldError("title")} required maxLength={200} />
          <div>
            <label htmlFor={ids.look} className="mb-1 block text-sm font-medium">
              Look
            </label>
            <select
              id={ids.look}
              value={look}
              onChange={(e) => {
                setLook(e.target.value as Look);
                setLookTouched(true);
              }}
              className={inputClass}
            >
              {LOOKS.map((l) => (
                <option key={l} value={l}>
                  {LOOK_LABELS[l]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.date} className="mb-1 block text-sm font-medium">
              Planned publish date (optional)
            </label>
            <input id={ids.date} type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor={ids.time} className="mb-1 block text-sm font-medium">
              Time (IST)
            </label>
            <input id={ids.time} type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} />
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">12:00 AM IST unless you change it.</p>
          </div>
          <div className="md:col-span-2">
            <label htmlFor={ids.facts} className="mb-1 block text-sm font-medium">
              Facts I already fixed (optional)
            </label>
            <textarea
              id={ids.facts}
              rows={3}
              value={facts}
              onChange={(e) => setFacts(e.target.value)}
              className={cn(inputClass, "py-2")}
              placeholder="Anything you already checked, so the fact check skips it."
            />
          </div>
        </div>
      </Card>

      {error && !["channelId", "scriptText", "file", "title"].includes(error.field ?? "") ? (
        <p role="alert" className="text-sm text-accent">
          {error.text}
        </p>
      ) : null}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-zinc-200 bg-zinc-50/95 p-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 md:static md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
        <Button type="submit" className="w-full md:w-auto" loading={pending || uploading}>
          Create video
        </Button>
      </div>
    </form>
  );
}
