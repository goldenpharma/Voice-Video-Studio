"use client";

import { useRef, useState, useTransition } from "react";
import { AlertTriangle, Pause, Play, RotateCcw } from "lucide-react";
import { Button, Pill, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatDuration, formatINR } from "@/lib/format";
import { CHUNK_LABELS, type ChunkView } from "@/lib/voice-core";
import { acceptChunkAction, editChunkAction, takeAudioAction } from "@/app/(app)/voice/actions";

/** One row per paragraph: number, text (click to change), state, play, length and Redo. */
export function ParagraphList({
  takeId,
  chunks,
  busy,
  redoCost,
  onRedo,
  onChanged,
}: {
  takeId: string;
  chunks: ChunkView[];
  /** A job is running for this take: no changes until it ends. */
  busy: boolean;
  /** Paid voices: the cost of redoing one paragraph (null = free). */
  redoCost: (chars: number) => number | null;
  onRedo: (idx: number) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [playing, setPlaying] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const audio = useRef<HTMLAudioElement>(null);
  const parts = new Map<number, number>();
  for (const c of chunks) parts.set(c.paragraph, (parts.get(c.paragraph) ?? 0) + 1);
  const seen = new Map<number, number>();

  const play = (idx: number) =>
    start(async () => {
      const a = audio.current;
      if (!a) return;
      if (playing === idx) {
        a.pause();
        setPlaying(null);
        return;
      }
      const r = await takeAudioAction({ takeId, which: "chunk", idx });
      if (!r.ok || !r.data) {
        toast(r.ok ? "This file is gone." : r.error, "error");
        return;
      }
      a.src = r.data.url;
      setPlaying(idx);
      await a.play().catch(() => setPlaying(null));
    });

  const save = (idx: number) =>
    start(async () => {
      const r = await editChunkAction({ takeId, idx, text: draft });
      if (!r.ok) {
        toast(r.error, "error");
        return;
      }
      setEditing(null);
      onChanged();
    });

  const accept = (idx: number) =>
    start(async () => {
      const r = await acceptChunkAction({ takeId, idx });
      if (!r.ok) toast(r.error, "error");
      onChanged();
    });

  return (
    <ol className="space-y-2" aria-label="Paragraphs">
      <audio ref={audio} preload="none" onEnded={() => setPlaying(null)} onPause={() => setPlaying(null)} />
      {chunks.map((c) => {
        const part = (seen.get(c.paragraph) ?? 0) + 1;
        seen.set(c.paragraph, part);
        const label = `${c.paragraph + 1}${(parts.get(c.paragraph) ?? 1) > 1 ? String.fromCharCode(96 + part) : ""}`;
        const pill = CHUNK_LABELS[c.status];
        const shownPill = c.status === "check" && c.accepted ? { label: "Accepted", tone: "green" as const } : pill;
        const cost = redoCost(c.text.length);
        const needsLook = c.status === "check" && !c.accepted;
        return (
          <li
            key={c.idx}
            data-testid="paragraph-row"
            className={cn(
              "rounded-xl border bg-white p-3 dark:bg-zinc-900",
              needsLook || c.status === "changed" ? "border-amber-500/60" : c.status === "failed" ? "border-accent/60" : "border-zinc-200 dark:border-zinc-800",
            )}
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 w-7 shrink-0 text-right text-sm font-semibold tabular-nums text-zinc-500">{label}</span>
              <div className="min-w-0 flex-1">
                {editing === c.idx ? (
                  <div className="space-y-2">
                    <textarea
                      aria-label={`Paragraph ${label}`}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      rows={4}
                      className="w-full rounded-lg border border-zinc-300 bg-white p-2 text-base dark:border-zinc-700 dark:bg-zinc-950 sm:text-sm"
                    />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => save(c.idx)} loading={pending}>
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    title={busy ? undefined : "Click to change this paragraph"}
                    onClick={() => {
                      setDraft(c.text);
                      setEditing(c.idx);
                    }}
                    className="min-h-11 w-full break-words text-left text-sm leading-relaxed hover:text-indigo-600 disabled:cursor-default disabled:hover:text-inherit dark:hover:text-indigo-300"
                  >
                    {c.text}
                  </button>
                )}
                {needsLook && c.note ? (
                  <p className="mt-2 flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span>{c.note}</span>
                  </p>
                ) : null}
                {c.status === "failed" ? (
                  <div className="mt-2 text-sm">
                    <p className="font-medium text-accent">{c.note || "The voice service did not answer."}</p>
                    <p className="text-zinc-500 dark:text-zinc-400">Try this instead: switch to a free voice for this paragraph, or try again later.</p>
                  </div>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Pill tone={shownPill.tone}>{shownPill.label}</Pill>
                  {c.hasAudio && c.status !== "changed" ? (
                    <Button size="sm" variant="ghost" aria-label={`Play paragraph ${label}`} onClick={() => play(c.idx)} className="w-11 px-0">
                      {playing === c.idx ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                    </Button>
                  ) : null}
                  {c.duration ? <span className="text-xs tabular-nums text-zinc-500">{formatDuration(c.duration)}</span> : null}
                  <span className="flex-1" />
                  {needsLook ? (
                    <Button size="sm" variant="secondary" disabled={busy || pending} onClick={() => accept(c.idx)}>
                      Accept anyway
                    </Button>
                  ) : null}
                  {!busy && (c.status === "good" || c.status === "check" || c.status === "failed" || c.status === "changed") ? (
                    <Button size="sm" variant={c.status === "good" ? "ghost" : "secondary"} onClick={() => onRedo(c.idx)}>
                      <RotateCcw className="h-4 w-4" aria-hidden /> Redo{cost !== null ? ` · ${cost > 0 ? `about ${formatINR(cost)}` : "₹0"}` : ""}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
