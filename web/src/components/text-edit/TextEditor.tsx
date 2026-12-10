"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeft, Captions, Eraser, FileDown, Mic, PencilLine, Play, Redo2, RotateCcw, Scissors, Search, TimerReset, Undo2 } from "lucide-react";
import { Button, Card, NotConnected, Pill, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { useIsWide } from "@/components/editor/EditorScreen";
import { changeAction, undoRedoAction } from "@/app/(app)/edit-by-text/actions";
import type { EditorData } from "@/lib/text-edits";
import { addRange, cutMask, keepRanges, removeRange, type TextEditState } from "@/lib/text-edit-ranges";
import { PHONE_LINE, STATUS_TEXT, paragraphs, sentences, summaryLine, textOf, wholeSentence, type StatePatch } from "@/lib/text-edits-core";
import { Transcript, blocksOf, scrollToWord, type WordMarks } from "./Transcript";
import { Player, type PlayerHandle } from "./Player";
import { CaptionsDialog, FillersDialog, FindBar, FixWordDialog, PausesDialog } from "./Dialogs";
import { RevoiceDialog } from "./RevoiceDialog";
import { ExportDialog, ExportResult, Reattach } from "./ExportPanel";

/**
 * Phase 13 — the Edit by text editor. Left: the transcript (select words, Delete to cut, Restore to bring back).
 * Right: the player that plays the edited version and the summary line. Phones read and play only.
 */

export type EditorApi = {
  data: EditorData;
  state: TextEditState;
  change: (patch: StatePatch, label: string) => Promise<boolean>;
  setState: (s: TextEditState) => void;
  refresh: () => void;
  goTo: (i: number) => void;
};

function ordered(sel: [number, number] | null): [number, number] | null {
  if (!sel) return null;
  return sel[0] <= sel[1] ? sel : [sel[1], sel[0]];
}

export function TextEditor({ data, workerOn, isOwner }: { data: EditorData; workerOn: boolean; isOwner: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const wide = useIsWide();
  const [state, setState] = useState<TextEditState>(data.state);
  const [hist, setHist] = useState({ undo: data.canUndo, redo: data.canRedo });
  const [saving, setSaving] = useState(0);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [current, setCurrent] = useState(-1);
  const [showBlock, setShowBlock] = useState<number | null>(null);
  const [, startNav] = useTransition();
  const player = useRef<PlayerHandle>(null);
  const anchor = useRef<number | null>(null);

  // A server refresh brings the saved state in (not while a change is still on its way).
  useEffect(() => {
    if (saving === 0) {
      setState(data.state);
      setHist({ undo: data.canUndo, redo: data.canRedo });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.state, data.canUndo, data.canRedo]);

  const { words, pauses } = data;
  const duration = data.edit.duration;
  const editable = Boolean(wide) && data.status !== "reading" && words.length > 0;
  const paras = useMemo(() => paragraphs(words, pauses), [words, pauses]);
  const blocks = useMemo(() => blocksOf(paras), [paras]);
  // A built video's sentences are the voiceover's own (a re-voice must replace exactly one of them); an upload's are
  // split at full stops and long pauses.
  const sents = useMemo<[number, number][]>(
    () => (data.project?.sentences.length ? data.project.sentences.map((x) => [x.from, x.to] as [number, number]) : sentences(words, pauses)),
    [data.project, words, pauses],
  );
  const mask = useMemo(() => cutMask(state.cut, words.length), [state.cut, words.length]);
  const keep = useMemo(() => keepRanges({ words, pauses, duration, state }), [words, pauses, duration, state]);
  const revoiced = useMemo(() => {
    const m = new Map<number, string>();
    for (const r of state.revoices) for (let i = r.from; i <= r.to; i++) m.set(i, r.id);
    return m;
  }, [state.revoices]);
  const lines = useMemo(() => Object.fromEntries(data.revoices.map((r) => [r.id, r.audioUrl])), [data.revoices]);
  const [found, setFound] = useState<Set<number>>(() => new Set());
  const [dialog, setDialog] = useState<null | "fillers" | "pauses" | "fix" | "captions" | "revoice" | "export">(null);
  const [finding, setFinding] = useState(false);
  const marks: WordMarks = { cut: mask, selected: sel, current, revoiced, found };

  const change = useCallback(
    async (patch: StatePatch, label: string): Promise<boolean> => {
      const before = state;
      setState((s) => ({ ...s, ...patch }));
      setSaving((n) => n + 1);
      const r = await changeAction(data.edit.id, patch, label);
      setSaving((n) => n - 1);
      if (!r.ok) {
        setState(before);
        toast(r.error, "error");
        return false;
      }
      if (r.data) setState(r.data.state);
      setHist({ undo: label, redo: null });
      return true;
    },
    [data.edit.id, state, toast],
  );

  const history = async (op: "undo" | "redo") => {
    setSaving((n) => n + 1);
    const r = await undoRedoAction(data.edit.id, op);
    setSaving((n) => n - 1);
    if (!r.ok) {
      toast(r.error, "error");
      return;
    }
    if (r.data) setState(r.data.state);
    if (r.message) toast(r.message);
    startNav(() => router.refresh());
  };

  const range = ordered(sel);
  const selCut = range ? Array.from({ length: range[1] - range[0] + 1 }, (_, k) => mask[range[0] + k]).some(Boolean) : false;
  const selKept = range ? Array.from({ length: range[1] - range[0] + 1 }, (_, k) => mask[range[0] + k]).some((x) => !x) : false;

  const cutSel = useCallback(() => {
    if (!range || !selKept) return;
    const label = `Cut “${textOf(words, state.fixes, range[0], Math.min(range[1], range[0] + 5))}${range[1] - range[0] > 5 ? "…" : ""}”`;
    void change({ cut: addRange(state.cut, range, words.length) }, label);
  }, [range, selKept, words, state, change]);

  const restoreSel = useCallback(() => {
    if (!range || !selCut) return;
    void change({ cut: removeRange(state.cut, range, words.length) }, `Restore “${textOf(words, state.fixes, range[0], Math.min(range[1], range[0] + 5))}”`);
  }, [range, selCut, words, state, change]);

  useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || t.closest("[role=dialog]"))) return;
      if ((e.key === "Delete" || e.key === "Backspace") && range) {
        e.preventDefault();
        cutSel();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void history(e.shiftKey ? "redo" : "undo");
      } else if (e.key === "Escape") setSel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onPointer = (i: number, how: "down" | "over" | "shift") => {
    if (how === "down") {
      anchor.current = i;
      setSel([i, i]);
    } else if (anchor.current !== null) setSel([anchor.current, i]);
    else setSel([i, i]);
  };

  const onTime = useCallback(
    (t: number) => {
      let lo = 0;
      let hi = words.length - 1;
      let at = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (words[mid]!.s <= t) {
          at = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      setCurrent(at >= 0 && t <= words[at]!.e + 0.15 ? at : -1);
    },
    [words],
  );

  const goTo = useCallback((i: number) => scrollToWord(i, blocks, setShowBlock), [blocks]);
  const api: EditorApi = { data, state, change, setState, refresh: () => startNav(() => router.refresh()), goTo };
  void api;

  const status = data.status;
  const sentence = wholeSentence(range, sents);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/edit-by-text" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800" aria-label="Back to Edit by text">
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>
        <h1 className="min-w-0 flex-1 break-words font-heading text-2xl leading-tight">{data.edit.name || "Recording"}</h1>
        <Pill tone={status === "failed" ? "red" : status === "ready" || status === "exported" ? "green" : "indigo"}>{STATUS_TEXT[status]}</Pill>
        {saving > 0 ? <span className="text-xs text-zinc-500">Saving…</span> : null}
      </div>

      {status === "reading" || status === "failed" ? (
        <Card className="mb-4">
          {data.job ? (
            <JobProgress jobId={data.job.id} initial={data.job} onFinished={() => startNav(() => router.refresh())} />
          ) : !workerOn || data.edit.note === "worker" ? (
            <NotConnected isOwner={isOwner} what="Worker" />
          ) : (
            <p className="text-sm text-zinc-500">Waiting to read the recording…</p>
          )}
        </Card>
      ) : null}

      {data.sourceExpired && data.status !== "reading" ? <Reattach data={data} onDone={() => startNav(() => router.refresh())} /> : null}

      {wide && editable ? (
        <div className="sticky top-0 z-10 -mx-1 mb-3 flex flex-wrap items-center gap-2 bg-white/90 px-1 py-2 backdrop-blur dark:bg-zinc-950/90" role="toolbar" aria-label="Edit tools">
          <Button variant="secondary" className="min-w-11" aria-label={hist.undo ? `Undo ${hist.undo}` : "Undo"} disabled={!hist.undo || saving > 0} onClick={() => void history("undo")}>
            <Undo2 className="h-4 w-4" aria-hidden />
          </Button>
          <Button variant="secondary" className="min-w-11" aria-label={hist.redo ? `Redo ${hist.redo}` : "Redo"} disabled={!hist.redo || saving > 0} onClick={() => void history("redo")}>
            <Redo2 className="h-4 w-4" aria-hidden />
          </Button>
          <Button variant="secondary" onClick={() => setDialog("fillers")}>
            <Eraser className="h-4 w-4" aria-hidden /> Remove filler words
          </Button>
          <Button variant="secondary" onClick={() => setDialog("pauses")}>
            <TimerReset className="h-4 w-4" aria-hidden /> Shorten pauses
          </Button>
          <Button variant="secondary" aria-pressed={finding} onClick={() => setFinding((v) => !v)}>
            <Search className="h-4 w-4" aria-hidden /> Find
          </Button>
          <Button variant="secondary" onClick={() => setDialog("captions")}>
            <Captions className="h-4 w-4" aria-hidden /> Captions{data.captions.burn ? " (burned in)" : ""}
          </Button>
          <Button className="ml-auto" onClick={() => setDialog("export")} disabled={data.sourceExpired || data.status === "exporting"} data-testid="export-open">
            <FileDown className="h-4 w-4" aria-hidden /> Export video
          </Button>
          {finding ? (
            <div className="basis-full">
              <FindBar
                words={words}
                goTo={goTo}
                onFound={(hits) => setFound(hits)}
                onClose={() => {
                  setFinding(false);
                  setFound(new Set());
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={wide ? "grid grid-cols-[55fr_45fr] gap-6" : "flex flex-col-reverse gap-4"}>
        <section aria-label="Transcript" className="min-w-0">
          {!wide && words.length ? <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">{PHONE_LINE}</p> : null}
          {range && editable ? (
            <div className="sticky top-14 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 bg-white p-2 text-sm shadow-sm dark:border-zinc-800 dark:bg-zinc-900" data-testid="selection-bar">
              <span className="px-1 text-zinc-500">
                {range[1] - range[0] + 1} word{range[1] === range[0] ? "" : "s"} selected
              </span>
              {selKept ? (
                <Button size="sm" onClick={cutSel}>
                  <Scissors className="h-4 w-4" aria-hidden /> Cut
                </Button>
              ) : null}
              {selCut ? (
                <Button size="sm" variant="secondary" onClick={restoreSel}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> Restore
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={() => player.current?.playFrom(words[range[0]]!.s)}>
                <Play className="h-4 w-4" aria-hidden /> Play from here
              </Button>
              {range[0] === range[1] ? (
                <Button size="sm" variant="secondary" onClick={() => setDialog("fix")}>
                  <PencilLine className="h-4 w-4" aria-hidden /> Fix word
                </Button>
              ) : null}
              {sentence ? (
                <Button size="sm" variant="secondary" onClick={() => setDialog("revoice")} data-testid="revoice-open">
                  <Mic className="h-4 w-4" aria-hidden /> Re-voice this sentence
                </Button>
              ) : null}
            </div>
          ) : null}
          {words.length ? (
            <Transcript words={words} pauses={pauses} fixes={state.fixes} short={state.short} blocks={blocks} marks={marks} showBlock={showBlock} onPointer={editable ? onPointer : (i) => player.current?.playFrom(words[i]!.s)} tapToPlay={!editable} />
          ) : status === "ready" ? (
            <p className="text-sm text-zinc-500">No words were heard in this recording.</p>
          ) : null}
        </section>
        <aside aria-label="Player" className="min-w-0">
          <div className={wide ? "sticky top-16" : undefined}>
            <Player ref={player} src={data.proxyUrl} poster={data.posterUrl} hasVideo={data.edit.has_video} segments={keep.segments} lines={lines} onTime={onTime} />
            {words.length ? (
              <p className="mt-3 text-sm font-medium" data-testid="edit-summary">
                {summaryLine(duration, keep.total, keep.cuts)}
              </p>
            ) : null}
            <ExportResult data={data} onDone={() => startNav(() => router.refresh())} />
          </div>
        </aside>
      </div>
      {editable ? (
        <>
          <FillersDialog open={dialog === "fillers"} onClose={() => setDialog(null)} words={words} state={state} language={data.edit.language} change={change} />
          <PausesDialog open={dialog === "pauses"} onClose={() => setDialog(null)} words={words} pauses={pauses} duration={duration} state={state} change={change} />
          <FixWordDialog open={dialog === "fix"} onClose={() => setDialog(null)} index={range ? range[0] : null} words={words} state={state} change={change} />
          <CaptionsDialog
            open={dialog === "captions"}
            onClose={() => setDialog(null)}
            editId={data.edit.id}
            styles={data.captions.styles}
            initial={{ styleId: data.captions.styleId, options: data.captions.options, burn: data.captions.burn }}
            onSaved={() => startNav(() => router.refresh())}
          />
          <ExportDialog
            open={dialog === "export"}
            onClose={() => setDialog(null)}
            data={data}
            summary={summaryLine(duration, keep.total, keep.cuts)}
            onStarted={() => startNav(() => router.refresh())}
          />
          <RevoiceDialog
            open={dialog === "revoice"}
            onClose={() => setDialog(null)}
            data={data}
            state={state}
            sentence={sentence}
            onRefresh={() => startNav(() => router.refresh())}
            onUsed={(s) => {
              if (s) {
                setState(s);
                setHist({ undo: "Re-voice", redo: null });
              }
              startNav(() => router.refresh());
            }}
          />
        </>
      ) : null}
    </div>
  );
}
