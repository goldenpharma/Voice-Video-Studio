"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button, Card, Pill, Slider, cn, inputClass, useToast } from "@/components/ui";
import { deleteMomentAction, updateMomentAction } from "@/app/(app)/shorts/actions";
import { checkContent } from "@/lib/content-check";
import { clock } from "@/lib/render-core";
import { lengthPill, lengthState, rangeLine, snapTo, stepPoint, type Pause as PauseSpan } from "@/lib/shorts-core";
import type { ShortCardData } from "@/lib/shorts";

const LENGTH_TONE = { ok: "green", amber: "amber", bad: "red" } as const;
const LENGTH_TEXT = {
  ok: "",
  amber: " — shorter than 30 s",
  bad: " — must be 15–60 s",
} as const;

/** Plays only the moment's range of the source video (stops at its end; seeking outside jumps back in). */
export function MiniPlayer({ url, t0, t1, label }: { url: string | null; t0: number; t1: number; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const keep = () => {
      if (v.currentTime >= t1) {
        v.pause();
        v.currentTime = t0;
      } else if (v.currentTime < t0 - 0.25) v.currentTime = t0;
    };
    const on = () => setPlaying(true);
    const off = () => setPlaying(false);
    v.addEventListener("timeupdate", keep);
    v.addEventListener("seeked", keep);
    v.addEventListener("play", on);
    v.addEventListener("pause", off);
    return () => {
      v.removeEventListener("timeupdate", keep);
      v.removeEventListener("seeked", keep);
      v.removeEventListener("play", on);
      v.removeEventListener("pause", off);
    };
  }, [t0, t1]);
  if (!url) return <p className="text-sm text-zinc-500 dark:text-zinc-400">The video was deleted by the 10-day cleanup, so it cannot play.</p>;
  return (
    <div className="space-y-2">
      <video ref={ref} src={`${url}#t=${t0},${t1}`} preload="none" playsInline className="aspect-video w-full rounded-lg bg-black" aria-label={label} />
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          const v = ref.current;
          if (!v) return;
          if (playing) {
            v.pause();
            return;
          }
          if (v.currentTime < t0 || v.currentTime >= t1 - 0.05) v.currentTime = t0;
          void v.play().catch(() => {});
        }}
      >
        {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
        {playing ? "Pause" : `Play ${Math.round(t1 - t0)} s`}
      </Button>
    </div>
  );
}

/** Two handles on a strip of the voice's pauses; each lands only on an allowed point (rule 17). */
function Adjust({
  sourceId,
  moment,
  starts,
  ends,
  pauses,
  duration,
  onDone,
}: {
  sourceId: string;
  moment: ShortCardData;
  starts: number[];
  ends: number[];
  pauses: PauseSpan[];
  duration: number;
  onDone: (saved: boolean) => void;
}) {
  const toast = useToast();
  const [a, setA] = useState(moment.t0);
  const [b, setB] = useState(moment.t1);
  const [busy, setBusy] = useState(false);
  const lo = Math.max(0, Math.min(a, moment.t0) - 20);
  const hi = Math.min(duration, Math.max(b, moment.t1) + 20);
  const span = Math.max(1, hi - lo);
  const st = lengthState(b - a);
  const pct = (t: number) => `${((t - lo) / span) * 100}%`;
  const moveStart = (t: number | null) => t !== null && t < b && setA(t);
  const moveEnd = (t: number | null) => t !== null && t > a && setB(t);
  return (
    <div className="space-y-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-700" data-testid="adjust">
      <div className="relative h-8 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800" aria-hidden>
        <div className="absolute inset-y-0 bg-indigo-600/20" style={{ left: pct(a), width: `${((b - a) / span) * 100}%` }} />
        {pauses
          .filter(([p, q]) => q > lo && p < hi)
          .map(([p, q]) => (
            <div
              key={`${p}-${q}`}
              className="absolute inset-y-2 rounded-sm bg-zinc-400/70 dark:bg-zinc-500"
              style={{
                left: pct(Math.max(lo, p)),
                width: `max(2px, ${((Math.min(hi, q) - Math.max(lo, p)) / span) * 100}%)`,
              }}
            />
          ))}
        <div className="absolute inset-y-0 w-0.5 bg-indigo-600" style={{ left: pct(a) }} />
        <div className="absolute inset-y-0 w-0.5 bg-accent" style={{ left: pct(b) }} />
      </div>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">Grey marks are pauses in the voice. Start and end only stop on a pause.</p>
      <Slider label={`Start ${clock(a, 1)}`} value={a} min={lo} max={hi} step={0.01} onChange={(v) => moveStart(snapTo(v, starts))} format={() => ""} />
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" aria-label="Start one pause earlier" onClick={() => moveStart(stepPoint(a, starts, -1))}>
          <ChevronLeft className="h-4 w-4" aria-hidden /> Earlier
        </Button>
        <Button variant="secondary" size="sm" aria-label="Start one pause later" onClick={() => moveStart(stepPoint(a, starts, 1))}>
          Later <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      <Slider label={`End ${clock(b, 1)}`} value={b} min={lo} max={hi} step={0.01} onChange={(v) => moveEnd(snapTo(v, ends))} format={() => ""} />
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" aria-label="End one pause earlier" onClick={() => moveEnd(stepPoint(b, ends, -1))}>
          <ChevronLeft className="h-4 w-4" aria-hidden /> Earlier
        </Button>
        <Button variant="secondary" size="sm" aria-label="End one pause later" onClick={() => moveEnd(stepPoint(b, ends, 1))}>
          Later <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      <p
        className={cn("text-sm font-medium tabular-nums", st === "ok" ? "text-green-700 dark:text-green-400" : st === "amber" ? "text-amber-700 dark:text-amber-400" : "text-accent")}
        data-testid="adjust-length"
      >
        {Math.round(b - a)} s{LENGTH_TEXT[st]}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          loading={busy}
          disabled={st === "bad"}
          onClick={async () => {
            setBusy(true);
            const r = await updateMomentAction(sourceId, moment.id, {
              t0: a,
              t1: b,
            });
            setBusy(false);
            if (!r.ok) {
              toast(r.error, "error");
              return;
            }
            toast("Saved.");
            onDone(true);
          }}
        >
          Save edges
        </Button>
        <Button variant="ghost" onClick={() => onDone(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function MomentCard({
  sourceId,
  moment,
  videoUrl,
  starts,
  ends,
  pauses,
  duration,
  fill,
  canFollow,
  disabled,
  onChanged,
}: {
  sourceId: string;
  moment: ShortCardData;
  videoUrl: string | null;
  starts: number[];
  ends: number[];
  pauses: PauseSpan[];
  duration: number;
  fill: boolean;
  canFollow: boolean;
  disabled: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [adjusting, setAdjusting] = useState(false);
  const [title, setTitle] = useState(moment.title);
  const [focus, setFocus] = useState(moment.focus);
  useEffect(() => setTitle(moment.title), [moment.title]);
  useEffect(() => setFocus(moment.focus), [moment.focus]);
  const [picked, setPicked] = useState(moment.selected);
  useEffect(() => setPicked(moment.selected), [moment.selected]);
  const titleCheck = checkContent(title);
  const st = lengthState(moment.t1 - moment.t0);
  const making = moment.status === "making";
  const save = async (patch: Parameters<typeof updateMomentAction>[2], quiet = true) => {
    const r = await updateMomentAction(sourceId, moment.id, patch);
    if (!r.ok) toast(r.error, "error");
    else if (!quiet) toast("Saved.");
    onChanged();
    return r.ok;
  };
  return (
    <Card className="space-y-3" data-testid="moment-card">
      <div className="flex items-start gap-3">
        <label className="-m-2 flex min-h-11 min-w-11 cursor-pointer items-center justify-center p-2">
          <input
            type="checkbox"
            className="h-5 w-5 accent-indigo-600"
            checked={picked}
            disabled={disabled || making}
            aria-label={`Pick moment ${moment.rank}`}
            onChange={async (e) => {
              const want = e.target.checked;
              setPicked(want);
              if (!(await save({ selected: want }))) setPicked(!want);
            }}
          />
        </label>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-heading text-lg">#{moment.rank}</span>
            <span className="text-sm tabular-nums text-zinc-600 dark:text-zinc-300" data-testid="moment-range">
              {rangeLine(moment.t0, moment.t1)}
            </span>
            {st !== "ok" ? <Pill tone={LENGTH_TONE[st]}>{lengthPill(moment.t1 - moment.t0)}</Pill> : null}
            {moment.pickedBy === "claude" ? <Pill tone="indigo">Claude</Pill> : moment.pickedBy === "manual" ? <Pill>By hand</Pill> : null}
            {moment.status === "ready" ? (
              <Pill tone="green">Made</Pill>
            ) : moment.status === "making" ? (
              <Pill tone="indigo">Making</Pill>
            ) : moment.status === "failed" ? (
              <Pill tone="red">Not made</Pill>
            ) : null}
          </div>
          {moment.firstLine ? <p className="break-words font-semibold">{moment.firstLine}</p> : null}
          {moment.lastLine && moment.lastLine !== moment.firstLine ? <p className="break-words text-sm text-zinc-600 dark:text-zinc-300">… {moment.lastLine}</p> : null}
          {moment.reason ? <p className="text-sm text-zinc-500 dark:text-zinc-400">{moment.reason}</p> : null}
        </div>
        <Button
          variant="ghost"
          className="min-w-11"
          aria-label={`Remove moment ${moment.rank}`}
          disabled={disabled || making}
          onClick={async () => {
            if (!window.confirm("Remove this moment from the list?")) return;
            const r = await deleteMomentAction(sourceId, moment.id);
            if (!r.ok) toast(r.error, "error");
            onChanged();
          }}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      </div>

      <MiniPlayer url={videoUrl} t0={moment.t0} t1={moment.t1} label={`Moment ${moment.rank}`} />

      <div>
        <label htmlFor={`title-${moment.id}`} className="mb-1 block text-sm font-medium">
          Title
        </label>
        <input
          id={`title-${moment.id}`}
          className={inputClass}
          value={title}
          maxLength={100}
          disabled={disabled || making}
          aria-invalid={titleCheck.blocked || undefined}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (title.trim() !== moment.title && !titleCheck.blocked) void save({ title });
          }}
        />
        {titleCheck.message ? (
          <p className="mt-1 text-sm text-accent">{titleCheck.message}</p>
        ) : (
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{title.trim().length} / 100 — kept for your upload</p>
        )}
      </div>

      {fill ? (
        <div className="space-y-2">
          <Slider label="Focus" value={focus} min={0} max={1} step={0.05} onChange={setFocus} format={(v) => (v < 0.34 ? "Left" : v > 0.66 ? "Right" : "Centre")} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" disabled={disabled || making || focus === moment.focus} onClick={() => void save({ focus }, false)}>
              Save focus
            </Button>
            {canFollow ? (
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-indigo-600"
                  checked={moment.followAction}
                  disabled={disabled || making}
                  onChange={(e) => void save({ followAction: e.target.checked })}
                />
                Follow the action
              </label>
            ) : null}
          </div>
        </div>
      ) : null}

      {making ? <p className="text-sm text-indigo-700 dark:text-indigo-300">{moment.job?.message ?? "Making this Short…"}</p> : null}
      {moment.status === "failed" ? (
        <div className="rounded-lg bg-accent/10 p-3 text-sm" role="status">
          <p className="font-medium text-accent">This Short could not be made.</p>
          <p className="text-zinc-700 dark:text-zinc-300">Try this instead: move its start or end to a different pause and try again.</p>
        </div>
      ) : null}

      {adjusting ? (
        <Adjust
          sourceId={sourceId}
          moment={moment}
          starts={starts}
          ends={ends}
          pauses={pauses}
          duration={duration}
          onDone={(saved) => {
            setAdjusting(false);
            if (saved) onChanged();
          }}
        />
      ) : (
        <Button variant="secondary" disabled={disabled || making} onClick={() => setAdjusting(true)}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden /> Adjust
        </Button>
      )}
    </Card>
  );
}
