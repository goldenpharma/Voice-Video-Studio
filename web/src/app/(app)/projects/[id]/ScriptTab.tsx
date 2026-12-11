"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { Button, Card, CardHint, CardTitle, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatDuration } from "@/lib/format";
import { paragraphs } from "@/lib/projects-core";
import { spokenLength } from "@/lib/script-length";
import { saveScriptAction } from "../actions";

export function ScriptTab({
  projectId,
  initial,
  version,
  wpm,
  minSeconds,
  archived,
}: {
  projectId: string;
  initial: string;
  version: number;
  wpm: number;
  minSeconds: number;
  archived: boolean;
}) {
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [numbered, setNumbered] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!(text !== saved)) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [text, saved]);

  const len = spokenLength(text, wpm);
  const words = len.words;
  const secs = len.seconds;
  const paras = paragraphs(text);

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveScriptAction(projectId, text);
      if (!r.ok) return setError(r.error);
      setSaved(text);
      if (r.data?.reopened) setWarning("The voiceover no longer matches these lines. Steps 1 to 3 are open again: record the changed lines and check the voiceover again.");
      else toast(r.message ?? "Script saved.");
      router.refresh();
    });

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Script</CardTitle>
          <CardHint>Leave a blank line between paragraphs. Version {version}.</CardHint>
        </div>
        <Button variant="ghost" onClick={() => setNumbered((n) => !n)} aria-pressed={numbered}>
          {numbered ? "Edit text" : "Show paragraph numbers"}
        </Button>
      </div>

      {warning ? (
        <div role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/60 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
          <p>{warning}</p>
        </div>
      ) : null}

      {numbered ? (
        paras.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No script yet. Paste it in the text box and press Save.</p>
        ) : (
          <ol className="space-y-3">
            {paras.map((p, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-8 shrink-0 text-right font-mono text-sm text-zinc-400">{i + 1}</span>
                <p className="min-w-0 whitespace-pre-wrap break-words text-sm leading-relaxed">{p}</p>
              </li>
            ))}
          </ol>
        )
      ) : (
        <>
          <label htmlFor={id} className="sr-only">
            Script
          </label>
          <textarea
            id={id}
            rows={18}
            value={text}
            disabled={archived}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the voiceover script here."
            className={cn(inputClass, "py-2 leading-relaxed")}
          />
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-zinc-500 dark:text-zinc-400">
          {paras.length} paragraphs · {len.tamil ? `${len.chars.toLocaleString("en-IN")} characters` : `${words.toLocaleString("en-IN")} words`} · about {formatDuration(secs)} {len.rateLine}
          {words > 0 && secs < minSeconds ? (
            <span className="block text-amber-600 dark:text-amber-400">
              This script is about {formatDuration(secs)}. This channel needs at least {formatDuration(minSeconds)}.
            </span>
          ) : null}
        </p>
        {error ? <p className="text-sm text-accent">{error}</p> : null}
        <Button onClick={save} loading={pending} disabled={archived || text === saved}>
          Save
        </Button>
      </div>
    </Card>
  );
}
