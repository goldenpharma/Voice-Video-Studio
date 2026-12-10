"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, Flag, Image as ImageIcon, Map as MapIcon, PenTool, Sparkles, Square, Type, Video } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/ui";
import { fixedWords, type SceneData } from "@/lib/editor-core";
import { KIND_LABELS } from "@/lib/scenes/schema";
import { useEditable, useEditor, useEditorView } from "./context";
import { inWindow, nearestCut, visibleWindow } from "./timeline-core";
import { usePeaks, Waveform } from "./Waveform";

/**
 * The editor's timeline: three rows (numbered scene pictures, caption word chips, the voice's wave with pauses shaded)
 * inside the one box on the page that scrolls sideways. Widths follow each scene's length; only what is on screen is
 * drawn. Clicking anywhere moves the playhead; a scene's right edge can be dragged to another pause (it snaps; a cut
 * never leaves a pause — rule 17).
 */

const STRIP_H = 72;
const FLAG_H = 18;
const WORDS_H = 34;
const WAVE_H = 52;

export function kindIcon(kind: string) {
  if (kind.startsWith("photo") || kind === "money_photo") return ImageIcon;
  if (kind === "doodle") return PenTool;
  if (kind === "ai_picture") return Sparkles;
  if (kind === "ai_clip") return Clapperboard;
  if (kind === "recording" || kind === "clip" || kind === "split" || kind === "score") return Video;
  if (kind.includes("map") || kind === "route" || kind === "timeline") return MapIcon;
  if (kind.includes("text") || kind.includes("title") || kind === "hook") return Type;
  return Square;
}

type Props = {
  onSeek: (t: number) => void;
  changed: Set<string>;
  problems: Map<string, string>;
  onWord?: (index: number, anchor: DOMRect, newCue: boolean) => void;
};

const SceneTile = memo(function SceneTile({
  s,
  px,
  selected,
  changed,
  problem,
  thumb,
  projectId,
  onPick,
  dragHandle,
}: {
  s: SceneData;
  px: number;
  selected: boolean;
  changed: boolean;
  problem: string | null;
  thumb: boolean;
  projectId: string;
  onPick: (s: SceneData) => void;
  dragHandle: React.ReactNode;
}) {
  const Icon = kindIcon(s.kind);
  const w = Math.max(2, (s.t1 - s.t0) * px - 2);
  const secs = `${(Math.round((s.t1 - s.t0) * 10) / 10).toFixed(1)}s`;
  return (
    <div
      className={cn(
        "absolute overflow-hidden rounded-md border bg-zinc-100 text-left dark:bg-zinc-800",
        selected ? "border-indigo-500 ring-2 ring-indigo-500" : "border-zinc-300 dark:border-zinc-700",
      )}
      style={{ left: s.t0 * px + 1, width: w, top: FLAG_H, height: STRIP_H - 6 }}
      data-testid="scene-tile"
      data-scene={s.idx}
    >
      <button
        type="button"
        className="absolute inset-0 h-full w-full"
        aria-label={`Scene ${s.idx}, ${secs}, ${KIND_LABELS[s.kind] ?? s.kind}${changed ? ", changed — not rebuilt yet" : ""}${problem ? `, problem: ${problem}` : ""}`}
        aria-pressed={selected}
        onClick={(e) => {
          e.stopPropagation();
          onPick(s);
        }}
      >
        {thumb && w > 30 ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/projects/${projectId}/scene-thumb/${s.id}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
        ) : null}
        {changed ? <span className="absolute inset-0 bg-[repeating-linear-gradient(45deg,rgba(245,158,11,0.35)_0,rgba(245,158,11,0.35)_6px,transparent_6px,transparent_12px)]" aria-hidden /> : null}
        {w > 26 ? (
          <span className="absolute left-1 top-1 flex items-center gap-1 rounded bg-black/60 px-1 text-[11px] font-semibold text-white tabular-nums">
            {s.idx}
            {w > 60 ? <Icon className="h-3 w-3" aria-hidden /> : null}
          </span>
        ) : null}
        {w > 44 ? <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[11px] text-white tabular-nums">{secs}</span> : null}
        {problem ? <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-white dark:ring-zinc-900" title={problem} aria-hidden /> : null}
      </button>
      {dragHandle}
    </div>
  );
});

export function Timeline({ onSeek, changed, problems, onWord }: Props) {
  const view = useEditorView();
  const editable = useEditable();
  const toast = useToast();
  const scenes = useEditor((s) => s.state.scenes);
  const captions = useEditor((s) => s.state.captions);
  const sound = useEditor((s) => s.state.sound);
  const px = useEditor((s) => s.pxPerSec);
  const time = useEditor((s) => s.time);
  const selectedId = useEditor((s) => s.selectedId);
  const select = useEditor((s) => s.select);
  const run = useEditor((s) => s.run);
  const box = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [width, setWidth] = useState(800);
  const [drag, setDrag] = useState<{ id: string; t: number; cut: number | null } | null>(null);
  const thumbs = useMemo(() => new Set(view.thumbs), [view.thumbs]);
  const words = useMemo(() => fixedWords(view.words, captions).map((w, i) => ({ ...w, i })), [view.words, captions]);
  const voice = usePeaks(view.render.peaks.voiceUrl, view.render.peaks.voiceInline, view.duration);
  const musicPeaks = usePeaks(view.render.peaks.musicUrl, null, view.render.music.duration ?? 0);
  const total = view.duration * px + 24;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Keep the playhead in view while playing or stepping through scenes.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const x = time * px;
    if (x < el.scrollLeft + 20 || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - el.clientWidth / 3);
  }, [time, px]);

  const onScroll = useCallback(() => {
    const el = box.current;
    if (el) requestAnimationFrame(() => setScroll(el.scrollLeft));
  }, []);

  const win = visibleWindow(scroll, width, px);
  const shownScenes = inWindow(scenes, win.t0, win.t1, (s) => s.t0, (s) => s.t1);
  const showWords = px >= 24;
  const shownWords = showWords ? inWindow(words, win.t0, win.t1, (w) => w.s, (w) => w.e) : [];
  const timeAt = (clientX: number) => {
    const el = box.current!;
    return Math.max(0, Math.min(view.duration, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / px));
  };

  const pick = useCallback(
    (s: SceneData) => {
      select(s.id);
      onSeek(s.t0 + 0.01);
    },
    [select, onSeek],
  );

  const handleFor = (s: SceneData, last: boolean) =>
    editable && !last ? (
      <span
        role="separator"
        aria-label={`Move the cut after scene ${s.idx} (drag to another pause)`}
        className="absolute right-0 top-0 z-10 h-full w-2.5 cursor-ew-resize bg-indigo-500/0 hover:bg-indigo-500/60"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          setDrag({ id: s.id, t: s.t1, cut: s.t1 });
        }}
        onPointerMove={(e) => {
          if (!drag || drag.id !== s.id) return;
          const t = timeAt(e.clientX);
          setDrag({ id: s.id, t, cut: nearestCut(t, view.pauses, Math.max(0.3, 30 / px)) });
        }}
        onPointerUp={async () => {
          const d = drag;
          setDrag(null);
          if (!d || d.id !== s.id) return;
          if (d.cut === null) return toast("A cut can only go on a pause in the voice. Drop it on a shaded pause.", "error");
          if (Math.abs(d.cut - s.t1) < 0.001) return;
          const r = await run({ op: "move_cut", sceneId: s.id, to: d.cut });
          toast(r.message, r.ok ? "ok" : "error");
        }}
        data-testid="cut-handle"
      />
    ) : null;

  return (
    <div
      ref={box}
      onScroll={onScroll}
      className="relative w-full overflow-x-auto overflow-y-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
      role="region"
      aria-label="Timeline"
      data-testid="timeline"
    >
      <div className="relative" style={{ width: total, height: FLAG_H + STRIP_H + WORDS_H + WAVE_H }} onClick={(e) => onSeek(timeAt(e.clientX))}>
        {/* Chapter flags */}
        {view.chapters
          .filter((c) => c.t0 >= win.t0 - 60 && c.t0 <= win.t1)
          .map((c) => (
            <span key={c.no} className="absolute top-0 flex items-center gap-1 whitespace-nowrap text-[11px] font-medium text-indigo-700 dark:text-indigo-300" style={{ left: c.t0 * px + 2, height: FLAG_H }}>
              <Flag className="h-3 w-3" aria-hidden /> {c.title}
            </span>
          ))}
        {/* 1. Scene strip */}
        {shownScenes.map((s) => (
          <SceneTile
            key={s.id}
            s={s}
            px={px}
            selected={s.id === selectedId}
            changed={changed.has(s.id)}
            problem={problems.get(s.id) ?? null}
            thumb={thumbs.has(s.id)}
            projectId={view.projectId}
            onPick={pick}
            dragHandle={handleFor(s, s.idx === scenes.length)}
          />
        ))}
        {drag ? (
          <span className={cn("absolute z-20 w-0.5", drag.cut === null ? "bg-accent" : "bg-green-600")} style={{ left: (drag.cut ?? drag.t) * px, top: FLAG_H, height: STRIP_H + WORDS_H + WAVE_H }} aria-hidden />
        ) : null}
        {/* 2. Caption words */}
        <div className="absolute left-0 right-0" style={{ top: FLAG_H + STRIP_H, height: WORDS_H }} data-testid="caption-row">
          {showWords ? (
            shownWords.map((w) => (
              <button
                key={w.i}
                type="button"
                className={cn(
                  "absolute top-1 h-7 overflow-hidden whitespace-nowrap rounded border px-1 text-left text-[11px]",
                  w.fixed ? "border-green-600 bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200" : "border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900",
                  w.newCue ? "border-l-4 border-l-indigo-600" : "",
                )}
                style={{ left: w.s * px, width: Math.max(14, (w.e - w.s) * px - 1) }}
                title={w.fixed ? `Fixed by hand (spoken: “${view.words[w.i]?.w}”)` : w.w}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(w.s);
                  onWord?.(w.i, (e.currentTarget as HTMLElement).getBoundingClientRect(), false);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (editable) onWord?.(w.i, (e.currentTarget as HTMLElement).getBoundingClientRect(), true);
                }}
                data-testid="word-chip"
              >
                {w.w}
              </button>
            ))
          ) : (
            <span className="sticky left-2 top-2 inline-block pt-2 text-xs text-zinc-500 dark:text-zinc-400">Zoom in to see the caption words.</span>
          )}
        </div>
        {/* 3. Voice wave (and the music under it) */}
        <div className="absolute" style={{ top: FLAG_H + STRIP_H + WORDS_H, left: scroll, height: WAVE_H, width }}>
          <Waveform
            scrollLeft={scroll}
            width={width}
            height={WAVE_H}
            pxPerSec={px}
            duration={view.duration}
            pauses={view.pauses}
            voice={voice}
            music={sound.musicEnabled ? { on: true, peaks: musicPeaks, fadeIn: sound.fadeIn, fadeOut: sound.fadeOut, underDb: sound.musicUnderDb } : null}
          />
        </div>
        {/* Playhead */}
        <span className="pointer-events-none absolute top-0 z-30 w-0.5 bg-accent" style={{ left: time * px, height: FLAG_H + STRIP_H + WORDS_H + WAVE_H }} data-testid="playhead" aria-hidden />
      </div>
    </div>
  );
}
