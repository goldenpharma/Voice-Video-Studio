"use client";

import { useId, useRef, useState, useTransition } from "react";
import { UploadCloud } from "lucide-react";
import { Button, ProgressBar } from "@/components/ui";
import { formatBytes } from "@/lib/format";
import { startUpload, type UploadHandle, type UploadTarget } from "@/lib/upload-client";
import type { ActionResult } from "@/lib/action-result";

type Phase = { phase: "idle" } | { phase: "uploading" | "stopped"; sent: number; total: number } | { phase: "done" };

/**
 * Drop zone that uploads one audio file straight to storage (signed upload; resumable over 6 MB),
 * then calls `finish` so the server records it. Used for the voiceover and for one re-recorded line.
 */
export function UploadDrop({
  label,
  hint,
  accept,
  check,
  prepare,
  finish,
  disabled,
}: {
  label: string;
  hint: string;
  accept: string;
  check: (name: string, bytes: number) => string | null;
  prepare: (name: string, bytes: number) => Promise<ActionResult<UploadTarget>>;
  finish: (target: UploadTarget, file: File) => Promise<boolean>;
  disabled?: boolean;
}) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<Phase>({ phase: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const handle = useRef<UploadHandle | null>(null);
  const target = useRef<UploadTarget | null>(null);

  const run = (f: File) =>
    start(async () => {
      setError(null);
      const bad = check(f.name, f.size);
      if (bad) {
        setFile(null);
        setError(bad);
        return;
      }
      setFile(f);
      const p = await prepare(f.name, f.size);
      if (!p.ok || !p.data) {
        setError(p.ok ? "Could not get the upload ready." : p.error);
        return;
      }
      target.current = p.data;
      const ok = await new Promise<boolean>((resolve) => {
        setState({ phase: "uploading", sent: 0, total: f.size });
        handle.current = startUpload(f, p.data!, {
          onProgress: (sent, total) => setState({ phase: "uploading", sent, total }),
          onSuccess: () => resolve(true),
          onError: (message) => {
            setState((s) => ({ phase: "stopped", sent: s.phase === "uploading" ? s.sent : 0, total: f.size }));
            setError(message);
            resolve(false);
          },
        });
      });
      if (!ok) return;
      setState({ phase: "done" });
      if (!(await finish(p.data, f))) setState({ phase: "idle" });
    });

  const resume = () =>
    start(async () => {
      if (!handle.current || !file || !target.current) return;
      setError(null);
      const ok = await new Promise<boolean>((resolve) => {
        setState((s) => ({ phase: "uploading", sent: s.phase === "stopped" ? s.sent : 0, total: file.size }));
        handle.current = startUpload(file, target.current!, {
          onProgress: (sent, total) => setState({ phase: "uploading", sent, total }),
          onSuccess: () => resolve(true),
          onError: (message) => {
            setState((s) => ({ phase: "stopped", sent: s.phase === "uploading" ? s.sent : 0, total: file.size }));
            setError(message);
            resolve(false);
          },
        });
      });
      if (ok) {
        setState({ phase: "done" });
        if (!(await finish(target.current!, file))) setState({ phase: "idle" });
      }
    });

  return (
    <div>
      <label
        htmlFor={id}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && !disabled && !pending) run(f);
        }}
        className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 p-6 text-center text-sm hover:border-indigo-500 dark:border-zinc-700"
      >
        <UploadCloud className="h-7 w-7 text-zinc-400" aria-hidden />
        <span className="font-medium">{file ? file.name : label}</span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">{file ? formatBytes(file.size) : hint}</span>
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        disabled={disabled || pending}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run(f);
          e.target.value = "";
        }}
        aria-label={label}
      />
      {state.phase === "uploading" || state.phase === "stopped" ? (
        <ProgressBar
          className="mt-3"
          value={state.total ? Math.round((state.sent / state.total) * 100) : 0}
          label={`Uploading — ${formatBytes(state.sent)} of ${formatBytes(state.total)}`}
        />
      ) : null}
      {error ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-sm text-accent">{error}</p>
          {state.phase === "stopped" ? (
            <Button variant="secondary" onClick={resume} loading={pending}>
              Resume
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
