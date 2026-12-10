"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button, Dialog, inputClass, useToast } from "@/components/ui";
import { captionsAction } from "@/app/(app)/edit-by-text/actions";
import { MAX_WORDS, MIN_WORDS, POSITIONS, SIZES, type CaptionOptions } from "@/lib/captions-core";
import type { TextEditState, TextPause, TextWord } from "@/lib/text-edit-ranges";
import { cutFillers, fillerCounts, fillerDefs, findWords, secondsText, shortenPauses, type StatePatch } from "@/lib/text-edits-core";

type Change = (patch: StatePatch, label: string) => Promise<boolean>;

/** Remove filler words: the fillers found, ticked by kind ("like" and "sort of" start unticked), then "Remove 63". */
export function FillersDialog({ open, onClose, words, state, language, change }: { open: boolean; onClose: () => void; words: TextWord[]; state: TextEditState; language: string; change: Change }) {
  const counts = useMemo(() => fillerCounts(words, state, fillerDefs(language)), [words, state, language]);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (open) setTicked(Object.fromEntries(counts.map((c) => [c.name, c.ticked])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const total = counts.filter((c) => ticked[c.name]).reduce((a, c) => a + c.count, 0);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Remove filler words"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={total === 0}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const r = cutFillers(words, state, counts.filter((c) => ticked[c.name]).map((c) => c.name));
              const ok = await change({ cut: r.cut }, `Remove ${r.removed} filler word${r.removed === 1 ? "" : "s"}`);
              setBusy(false);
              if (ok) onClose();
            }}
          >
            Remove {total}
          </Button>
        </>
      }
    >
      {language !== "en-US" ? (
        <p className="text-sm">Automatic filler removal works for English recordings for now. Select the words and press Delete instead.</p>
      ) : counts.length === 0 ? (
        <p className="text-sm">No filler words left in this recording.</p>
      ) : (
        <ul className="space-y-1">
          {counts.map((c) => (
            <li key={c.name}>
              <label className="flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-zinc-50 dark:hover:bg-zinc-800">
                <input type="checkbox" checked={Boolean(ticked[c.name])} onChange={(e) => setTicked((t) => ({ ...t, [c.name]: e.target.checked }))} />
                <span className="flex-1">“{c.name}”</span>
                <span className="tabular-nums text-zinc-500">{c.count.toLocaleString("en-IN")}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Shorten pauses longer than [0.8] s to [0.4] s — shows how many and the time saved before anything changes. */
export function PausesDialog({ open, onClose, words, pauses, duration, state, change }: { open: boolean; onClose: () => void; words: TextWord[]; pauses: TextPause[]; duration: number; state: TextEditState; change: Change }) {
  const [over, setOver] = useState("0.8");
  const [to, setTo] = useState("0.4");
  const o = Number(over);
  const t = Number(to);
  const valid = Number.isFinite(o) && Number.isFinite(t) && o >= 0.3 && o <= 10 && t >= 0.1 && t < o;
  const plan = useMemo(() => (valid ? shortenPauses(words, pauses, duration, state, o, t) : null), [valid, words, pauses, duration, state, o, t]);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Shorten pauses"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!plan || plan.count === 0}
            loading={busy}
            onClick={async () => {
              if (!plan) return;
              setBusy(true);
              const ok = await change({ short: plan.short }, `Shorten ${plan.count} pause${plan.count === 1 ? "" : "s"}`);
              setBusy(false);
              if (ok) onClose();
            }}
          >
            Shorten {plan?.count ?? 0}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="pause-over">Shorten pauses longer than</label>
        <input id="pause-over" inputMode="decimal" className={`${inputClass} w-20`} value={over} onChange={(e) => setOver(e.target.value)} />
        <span>s to</span>
        <label htmlFor="pause-to" className="sr-only">
          New length in seconds
        </label>
        <input id="pause-to" inputMode="decimal" className={`${inputClass} w-20`} value={to} onChange={(e) => setTo(e.target.value)} />
        <span>s</span>
      </div>
      <p className="mt-3 text-sm" data-testid="pauses-plan">
        {!valid
          ? "The new length must be shorter than the pauses it shortens."
          : plan!.count === 0
            ? "No pauses that long are left."
            : `${plan!.count.toLocaleString("en-IN")} pause${plan!.count === 1 ? "" : "s"} — saves ${secondsText(plan!.saved)}.`}
      </p>
    </Dialog>
  );
}

/** Find words: jumps between matches. */
export function FindBar({ words, onFound, goTo, onClose }: { words: TextWord[]; onFound: (hits: Set<number>, first: [number, number] | null) => void; goTo: (i: number) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const hits = useMemo(() => (q.trim().length >= 2 ? findWords(words, q) : []), [q, words]);
  useEffect(() => {
    const set = new Set<number>();
    for (const [a, b] of hits) for (let i = a; i <= b; i++) set.add(i);
    onFound(set, hits[0] ?? null);
    setAt(0);
    if (hits[0]) goTo(hits[0][0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hits]);
  const step = (d: number) => {
    if (!hits.length) return;
    const n = (at + d + hits.length) % hits.length;
    setAt(n);
    goTo(hits[n]![0]);
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="search">
      <label htmlFor="find-words" className="sr-only">
        Find words
      </label>
      <input
        id="find-words"
        autoFocus
        className={`${inputClass} w-56`}
        placeholder="Find words"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
          if (e.key === "Escape") onClose();
        }}
      />
      <span className="text-sm text-zinc-500" aria-live="polite">
        {q.trim().length < 2 ? "" : hits.length ? `${at + 1} of ${hits.length}` : "Not found"}
      </span>
      <Button variant="secondary" size="sm" className="min-w-11" aria-label="Previous match" onClick={() => step(-1)} disabled={!hits.length}>
        <ChevronUp className="h-4 w-4" aria-hidden />
      </Button>
      <Button variant="secondary" size="sm" className="min-w-11" aria-label="Next match" onClick={() => step(1)} disabled={!hits.length}>
        <ChevronDown className="h-4 w-4" aria-hidden />
      </Button>
      <Button variant="ghost" size="sm" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

/** Fix word: corrects the transcript and caption text only — the sound is never changed. */
export function FixWordDialog({ open, onClose, index, words, state, change }: { open: boolean; onClose: () => void; index: number | null; words: TextWord[]; state: TextEditState; change: Change }) {
  const heard = index !== null ? words[index]?.w ?? "" : "";
  const [text, setText] = useState("");
  useEffect(() => {
    if (open && index !== null) setText(state.fixes[String(index)] ?? heard);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index]);
  const [busy, setBusy] = useState(false);
  const clean = text.trim();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Fix word"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!clean || clean.length > 60 || index === null}
            onClick={async () => {
              if (index === null) return;
              setBusy(true);
              const fixes = { ...state.fixes };
              if (clean === heard) delete fixes[String(index)];
              else fixes[String(index)] = clean;
              const ok = await change({ fixes }, `Fix “${heard}” → “${clean}”`);
              setBusy(false);
              if (ok) onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <p className="text-sm text-zinc-500 dark:text-zinc-400">Heard as “{heard}”. This changes the text and the captions only, not the sound.</p>
      <label htmlFor="fix-word" className="mt-3 block text-sm font-medium">
        Correct word
      </label>
      <input id="fix-word" className={`${inputClass} mt-1 w-full`} maxLength={60} value={text} onChange={(e) => setText(e.target.value)} />
    </Dialog>
  );
}

/** Captions: style, size, place and Burn in On/Off (off by default). The SRT is always available. */
export function CaptionsDialog({
  open,
  onClose,
  editId,
  styles,
  initial,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  editId: string;
  styles: { id: string; name: string }[];
  initial: { styleId: string; options: CaptionOptions; burn: boolean };
  onSaved: () => void;
}) {
  const toast = useToast();
  const [c, setC] = useState(initial);
  useEffect(() => {
    if (open) setC(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Captions"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!c.styleId}
            onClick={async () => {
              setBusy(true);
              const r = await captionsAction(editId, c);
              setBusy(false);
              toast(r.ok ? (r.message ?? "Saved.") : r.error, r.ok ? "ok" : "error");
              if (r.ok) {
                onSaved();
                onClose();
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      {styles.length === 0 ? (
        <p className="text-sm">No caption styles are set up yet.</p>
      ) : (
        <div className="space-y-4 text-sm">
          <fieldset>
            <legend className="font-medium">Style</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {styles.map((s) => (
                <label key={s.id} className="flex min-h-11 items-center gap-2 rounded-lg border border-zinc-200 px-3 dark:border-zinc-700">
                  <input type="radio" name="cap-style" checked={c.styleId === s.id} onChange={() => setC({ ...c, styleId: s.id })} />
                  {s.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              Size
              <select className={inputClass} value={c.options.size} onChange={(e) => setC({ ...c, options: { ...c.options, size: e.target.value as CaptionOptions["size"] } })}>
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s === "S" ? "Small" : s === "M" ? "Medium" : "Large"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Place
              <select className={inputClass} value={c.options.position} onChange={(e) => setC({ ...c, options: { ...c.options, position: e.target.value as CaptionOptions["position"] } })}>
                {POSITIONS.map((p) => (
                  <option key={p} value={p}>
                    {p === "bottom" ? "Bottom" : p === "middle" ? "Middle" : "Top"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Words at a time
              <input
                type="number"
                min={MIN_WORDS}
                max={MAX_WORDS}
                className={`${inputClass} w-20`}
                value={c.options.maxWords}
                onChange={(e) => setC({ ...c, options: { ...c.options, maxWords: Math.max(MIN_WORDS, Math.min(MAX_WORDS, Math.round(Number(e.target.value) || MIN_WORDS))) } })}
              />
            </label>
          </div>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={c.burn} onChange={(e) => setC({ ...c, burn: e.target.checked })} />
            Burn captions into the video
          </label>
          <p className="text-zinc-500 dark:text-zinc-400">The subtitle file (SRT) can always be downloaded with the export.</p>
        </div>
      )}
    </Dialog>
  );
}
