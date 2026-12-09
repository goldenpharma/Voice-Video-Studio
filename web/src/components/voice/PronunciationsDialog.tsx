"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button, Dialog, inputClass, useToast } from "@/components/ui";
import type { PronunciationRow } from "@/app/(app)/voice/actions";
import { addPronunciationAction, removePronunciationAction } from "@/app/(app)/voice/actions";

/** Written form → spoken form list, for this channel (and all channels). */
export function PronunciationsDialog({
  open,
  onClose,
  channelId,
  rows,
  brandTerms,
  onRows,
}: {
  open: boolean;
  onClose: () => void;
  channelId: string | null;
  rows: PronunciationRow[];
  brandTerms: string[];
  onRows: (rows: PronunciationRow[]) => void;
}) {
  const toast = useToast();
  const [written, setWritten] = useState("");
  const [spoken, setSpoken] = useState("");
  const [allChannels, setAllChannels] = useState(channelId === null);
  const [pending, start] = useTransition();
  const known = new Set(rows.map((r) => r.written.toLowerCase()));
  const missing = brandTerms.filter((t) => !known.has(t.toLowerCase()));

  const add = () =>
    start(async () => {
      const r = await addPronunciationAction({ channelId: allChannels ? null : channelId, written, spoken });
      if (!r.ok) {
        toast(r.error, "error");
        return;
      }
      onRows(r.data ?? []);
      setWritten("");
      setSpoken("");
    });
  const remove = (id: string) =>
    start(async () => {
      const r = await removePronunciationAction({ id, channelId });
      if (r.ok) onRows(r.data ?? []);
      else toast(r.error, "error");
    });

  return (
    <Dialog open={open} onClose={onClose} title="Pronunciations">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">How a word is written, and how the voice should say it.</p>
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">No pronunciations yet. Add one below.</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 break-words">
                <span className="font-medium">{r.written}</span> → {r.spoken}
                <span className="text-xs text-zinc-500"> {r.channel_id ? "· this channel" : "· all channels"}</span>
              </span>
              <Button size="sm" variant="ghost" aria-label={`Remove ${r.written}`} onClick={() => remove(r.id)} disabled={pending} className="w-11 px-0">
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {missing.length ? (
        <div className="text-sm">
          <p className="text-zinc-500 dark:text-zinc-400">Brand spellings on this channel:</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {missing.map((t) => (
              <button key={t} type="button" className="min-h-11 rounded-full bg-zinc-100 px-3 text-sm dark:bg-zinc-800" onClick={() => setWritten(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={inputClass} aria-label="Written" placeholder="Written (iDEN)" value={written} onChange={(e) => setWritten(e.target.value)} />
        <input className={inputClass} aria-label="Spoken" placeholder="Spoken (eye den)" value={spoken} onChange={(e) => setSpoken(e.target.value)} />
      </div>
      {channelId ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={allChannels} onChange={(e) => setAllChannels(e.target.checked)} className="h-5 w-5" />
          Use on every channel
        </label>
      ) : null}
      <Button onClick={add} loading={pending} disabled={!written.trim() || !spoken.trim()}>
        Add
      </Button>
    </Dialog>
  );
}
