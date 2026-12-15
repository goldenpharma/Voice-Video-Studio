"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Captions, Download, Image as ImageIcon, MessageSquare, Music, Pause, Play, Redo2, RefreshCw, Undo2, Volume2, X } from "lucide-react";
import { Button, cn, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { compareWithBuild, editorStatus, pauseAt, rebuildMode, type EditState } from "@/lib/editor-core";
import { validatePlan } from "@/lib/scenes/validate";
import type { EditCommand, EditorView } from "@/lib/editor";
import { applyEditAction, rebuildChangesAction } from "@/app/(app)/projects/[id]/editor-actions";
import { EditorContext, useEditable, useEditor, useEditorApi, useEditorView } from "./context";
import { makeEditorStore } from "./store";
import { Timeline } from "./Timeline";
import { pxToZoom, sceneAt, timeText, zoomToPx } from "./timeline-core";
import { ScenePanel } from "./ScenePanel";
import { EditorPopovers, WordFixDialog, type Popover } from "./Popovers";
import { NotesDrawer, useUnresolved } from "./Notes";

/**
 * Phase 12 — the timeline editor (`/projects/[id]/editor`). Top bar with the status line and "Rebuild changes",
 * the video in the middle, the toolbar, the three-row timeline, and the selected scene's panel on the right.
 * Every member may edit; approvals stay on the Build tab (owner only).
 */


export function useIsWide(): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 768px)");
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

/** Phone timeline zoom: 4 s scenes stay ≥ 48 px wide. */
const PHONE_PX_PER_SECOND = 12;

export function EditorScreen({ view }: { view: EditorView }) {
  const wide = useIsWide();
  const store = useMemo(
    () =>
      makeEditorStore(
        { state: view.state, history: view.history, pxPerSec: 8, notes: view.notes },
        { look: view.look, pauses: view.pauses, sentences: view.sentences, words: view.words, approved: [] },
        (cmd) => applyEditAction(view.projectId, cmd),
      ),
    // One store for the page; a server refresh brings new state in below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view.projectId],
  );
  useEffect(() => {
    if (store.getState().saving === 0) store.setState({ state: view.state, history: view.history, notes: view.notes });
  }, [store, view.state, view.history, view.notes]);
  const editable = Boolean(wide) && !view.archived;
  return (
    <EditorContext.Provider value={{ store, view, editable }}>
      {wide === null ? <div className="h-96 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-900" aria-busy="true" /> : <EditorBody wide={wide} />}
    </EditorContext.Provider>
  );
}

function EditorBody({ wide }: { wide: boolean }) {
  const view = useEditorView();
  const editable = useEditable();
  const api = useEditorApi();
  const router = useRouter();
  const toast = useToast();
  const state = useEditor((s) => s.state);
  const history = useEditor((s) => s.history);
  const time = useEditor((s) => s.time);
  const playing = useEditor((s) => s.playing);
  const px = useEditor((s) => s.pxPerSec);
  const selectedId = useEditor((s) => s.selectedId);
  const saving = useEditor((s) => s.saving);
  const reopened = useEditor((s) => s.reopened);
  const video = useRef<HTMLVideoElement>(null);
  const [popover, setPopover] = useState<Popover>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [timelineWidth, setTimelineWidth] = useState(900);
  const wrap = useRef<HTMLDivElement>(null);
  const r = view.render;

  const fit = Math.max(0.5, (timelineWidth - 30) / Math.max(1, view.duration));
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTimelineWidth(el.clientWidth));
    ro.observe(el);
    setTimelineWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // Start zoomed so a scene of a few seconds is easy to click. On a phone a fixed 12 px a second keeps a 4-second
  // scene at least 48 px wide (tap targets ≥ 44 px); the strip then scrolls sideways inside its own box.
  useEffect(() => {
    api.getState().setZoom(wide ? Math.max(fit, Math.min(24, fit * 6)) : Math.max(fit, PHONE_PX_PER_SECOND));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit > 0 && timelineWidth > 0, wide]);

  const cmp = useMemo(
    () => compareWithBuild(r.base ? { hashes: r.base.hashes, tEnd: r.base.tEnd } : null, state.scenes, r.slots, view.look, view.characterStyle, state.sound, r.trackId),
    [r.base, r.slots, r.trackId, state.scenes, state.sound, view.look, view.characterStyle],
  );
  const changed = useMemo(() => new Set(cmp.changed), [cmp.changed]);
  const mode = rebuildMode(cmp.changed.length, cmp.inRange, cmp.soundChanged);
  const problems = useProblems(state);
  const status = editorStatus({ building: r.building ? { message: null } : null, hasVideo: Boolean(r.video), expired: r.expired, changed: cmp.changed.length, soundChanged: cmp.soundChanged });
  const canRebuild = editable && !r.building && Boolean(r.base) && (mode.mode !== "none" || !r.video);
  const selected = state.scenes.find((s) => s.id === selectedId) ?? null;
  const current = sceneAt(state.scenes, time);
  const unresolved = useUnresolved();
  const [wordEdit, setWordEdit] = useState<number | null>(null);

  const seek = useCallback(
    (t: number) => {
      const v = video.current;
      const clamped = Math.max(0, Math.min(view.duration, t));
      api.getState().setTime(clamped);
      if (v && Number.isFinite(v.duration)) v.currentTime = Math.min(clamped, v.duration);
    },
    [api, view.duration],
  );

  const togglePlay = useCallback(() => {
    const v = video.current;
    const s = api.getState();
    if (v && r.video) {
      if (v.paused) void v.play().catch(() => null);
      else v.pause();
    } else s.setPlaying(!s.playing);
  }, [api, r.video]);

  // With no video, "play" steps through the stills.
  useEffect(() => {
    if (r.video || !playing) return;
    const id = setInterval(() => {
      const s = api.getState();
      if (s.time >= view.duration) return s.setPlaying(false);
      s.setTime(s.time + 0.1);
    }, 100);
    return () => clearInterval(id);
  }, [api, playing, r.video, view.duration]);

  const runCmd = useCallback(
    async (cmd: EditCommand) => {
      const out = await api.getState().run(cmd);
      toast(out.message, out.ok ? "ok" : "error");
      return out.ok;
    },
    [api, toast],
  );

  const splitHere = useCallback(() => {
    const s = api.getState();
    const sc = sceneAt(s.state.scenes, s.time);
    if (!sc) return;
    if (!pauseAt(s.time, view.pauses)) return toast("Move to a pause to split. Cuts only go where the voice pauses.", "error");
    void runCmd({ op: "split", sceneId: sc.id, at: s.time });
  }, [api, runCmd, toast, view.pauses]);

  // Keyboard: Space play/pause, ←/→ previous/next scene, S split, Ctrl+Z / Ctrl+Shift+Z. Delete does nothing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (document.querySelector("[role=dialog]")) return;
      const s = api.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!editable) return;
        void runCmd({ op: e.shiftKey ? "redo" : "undo" });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        if (editable) void runCmd({ op: "redo" });
      } else if (e.key === " " && el?.tagName !== "BUTTON") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const list = s.state.scenes;
        const cur = sceneAt(list, s.time);
        const k = cur ? list.indexOf(cur) : 0;
        const next = list[Math.max(0, Math.min(list.length - 1, k + (e.key === "ArrowRight" ? 1 : -1)))];
        if (next) {
          e.preventDefault();
          s.select(next.id);
          seek(next.t0 + 0.01);
        }
      } else if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey && editable) {
        e.preventDefault();
        splitHere();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [api, editable, runCmd, seek, splitHere, togglePlay]);

  const rebuild = async () => {
    setRebuilding(true);
    try {
      const out = await rebuildChangesAction(view.projectId);
      toast(out.ok ? (out.message ?? "Rebuilding.") : out.error, out.ok ? "ok" : "error");
      if (out.ok) router.refresh();
    } finally {
      setRebuilding(false);
    }
  };

  const inSample = !r.video || r.video.kind !== "sample" || !r.video.tEnd || time < r.video.tEnd;
  const showChanged = Boolean(current && changed.has(current.id));

  return (
    <div className="space-y-3" data-testid="editor">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/projects/${view.projectId}?tab=build`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Back to the video">
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-heading text-xl" title={view.title}>
            {view.title} <span className="text-base font-normal text-zinc-500 tabular-nums dark:text-zinc-400">{timeText(view.duration)}</span>
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-300" data-testid="editor-status" role="status">
            {saving ? "Saving…" : status}
          </p>
        </div>
        {wide && editable ? (
          <Button variant={canRebuild && (cmp.changed.length || cmp.soundChanged) ? "primary" : "secondary"} onClick={rebuild} loading={rebuilding} disabled={!canRebuild || saving > 0} data-testid="rebuild-changes">
            <RefreshCw className="h-4 w-4" aria-hidden /> {r.video ? "Rebuild changes" : "Rebuild"}
          </Button>
        ) : null}
        {wide && r.video ? (
          <a href={r.video.downloadUrl} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-200 px-3 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800" data-testid="editor-download">
            <Download className="h-4 w-4" aria-hidden /> Download
          </a>
        ) : null}
        <Button variant="secondary" onClick={() => setNotesOpen(true)} data-testid="notes-button">
          <MessageSquare className="h-4 w-4" aria-hidden /> Notes{unresolved ? <span className="rounded-full bg-accent px-1.5 text-xs text-white tabular-nums">{unresolved}</span> : null}
        </Button>
        <Link href={`/projects/${view.projectId}?tab=build`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close the editor">
          <X className="h-5 w-5" aria-hidden />
        </Link>
      </div>
      {r.building?.job ? (
        <div data-testid="rebuild-progress">
          <JobProgress jobId={r.building.job.id} initial={r.building.job} onFinished={() => router.refresh()} />
        </div>
      ) : null}
      {r.failure && !r.building ? (
        <div className="rounded-xl border border-accent/40 bg-accent/5 p-3 text-sm" role="alert" data-testid="rebuild-failed">
          <p className="font-medium">{r.failure.what}</p>
          <p className="mt-1">Try this instead: {r.failure.try}</p>
        </div>
      ) : null}
      {reopened || (view.step4 === "needs_owner" && editable) ? (
        <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid="reopened-line">
          This is a big change, so the scene plan goes back to the owner for approval. Rebuild after it is approved.
        </p>
      ) : null}
      <p className="text-sm text-zinc-500 dark:text-zinc-400">{wide ? "Select a scene to change it." : "Editing works on a wider screen. Tap a scene to see it and leave a note."}</p>

      <div className={cn("grid gap-3", wide && selected ? "lg:grid-cols-[minmax(0,1fr)_360px]" : "")}>
        <div className="min-w-0 space-y-3" ref={wrap}>
          {/* Player */}
          <div className="relative mx-auto aspect-video w-full max-w-3xl overflow-hidden rounded-xl bg-black" data-testid="editor-player">
            {r.video ? (
              <video
                ref={video}
                src={r.video.url}
                className="h-full w-full"
                playsInline
                preload="metadata"
                onPlay={() => api.getState().setPlaying(true)}
                onPause={() => api.getState().setPlaying(false)}
                onTimeUpdate={(e) => api.getState().setTime((e.target as HTMLVideoElement).currentTime)}
              />
            ) : (
              <Still sceneId={current?.id ?? null} />
            )}
            {!r.video ? (
              <p className="absolute inset-x-0 bottom-0 bg-black/70 p-2 text-center text-sm text-white" data-testid="no-video">
                {r.expired ? "The video was deleted by the 10-day cleanup. Rebuild to watch again." : "No video yet. This shows the plan as pictures. Build the 2-minute sample to watch it."}
              </p>
            ) : !inSample ? (
              <p className="absolute inset-0 flex items-center justify-center bg-black/80 p-4 text-center text-sm text-white">The 2-minute sample ends at {timeText(r.video.tEnd ?? 0)}. This part is in the full video.</p>
            ) : null}
            {showChanged ? (
              <div className="absolute inset-0 flex items-start justify-end bg-[repeating-linear-gradient(45deg,rgba(245,158,11,0.25)_0,rgba(245,158,11,0.25)_12px,transparent_12px,transparent_24px)] p-2" data-testid="changed-overlay">
                <span className="rounded bg-amber-500 px-2 py-1 text-xs font-semibold text-black">Changed — not rebuilt yet</span>
              </div>
            ) : null}
            {!playing ? (
              <button type="button" onClick={togglePlay} className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80" aria-label="Play">
                <Play className="h-8 w-8" aria-hidden />
              </button>
            ) : null}
          </div>

          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Editor tools">
            {wide ? (
              <>
                <Button variant="ghost" size="sm" aria-label={history.undoLabel ? `Undo: ${history.undoLabel}` : "Undo"} title={history.undoLabel ? `Undo: ${history.undoLabel}` : "Nothing to undo"} disabled={!editable || !history.canUndo} onClick={() => void runCmd({ op: "undo" })} data-testid="undo" className="min-w-11">
                  <Undo2 className="h-4 w-4" aria-hidden />
                </Button>
                <Button variant="ghost" size="sm" aria-label={history.redoLabel ? `Redo: ${history.redoLabel}` : "Redo"} title={history.redoLabel ? `Redo: ${history.redoLabel}` : "Nothing to redo"} disabled={!editable || !history.canRedo} onClick={() => void runCmd({ op: "redo" })} data-testid="redo" className="min-w-11">
                  <Redo2 className="h-4 w-4" aria-hidden />
                </Button>
              </>
            ) : null}
            <Button variant="ghost" size="sm" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} data-testid="play" className="min-w-11">
              {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
            </Button>
            <span className="px-1 text-sm tabular-nums" data-testid="editor-time">
              {timeText(time)} / {timeText(view.duration)}
            </span>
            {wide ? (
              <>
                <ToolButton icon={Captions} label="Captions" open={popover === "captions"} onClick={() => setPopover(popover === "captions" ? null : "captions")} />
                <ToolButton icon={Music} label="Add music" open={popover === "music"} onClick={() => setPopover(popover === "music" ? null : "music")} />
                <ToolButton icon={Volume2} label="Add sound effects" open={popover === "sfx"} onClick={() => setPopover(popover === "sfx" ? null : "sfx")} />
                <ToolButton icon={ImageIcon} label="Add media" open={popover === "media"} onClick={() => setPopover(popover === "media" ? null : "media")} />
                <label className="ml-auto flex min-h-11 items-center gap-2 text-sm">
                  <span className="text-zinc-500 dark:text-zinc-400">Zoom</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={pxToZoom(px, fit)}
                    onChange={(e) => api.getState().setZoom(zoomToPx(Number(e.target.value), fit))}
                    className="h-11 w-32 accent-indigo-600"
                    aria-label="Zoom the timeline"
                    data-testid="zoom"
                  />
                </label>
              </>
            ) : null}
          </div>
          <EditorPopovers which={popover} onClose={() => setPopover(null)} runCmd={runCmd} />

          <Timeline
            onSeek={seek}
            changed={changed}
            problems={problems}
            onWord={(i, _rect, newCue) => {
              if (!newCue) return setWordEdit(i);
              const cur = api.getState().state.captions[String(i)];
              void runCmd({ op: "caption", wordIndex: i, text: cur?.text ?? null, newCue: !cur?.new_cue });
            }}
          />
        </div>
        {selected ? <ScenePanel scene={selected} changed={changed.has(selected.id)} problem={problems.get(selected.id) ?? null} runCmd={runCmd} splitHere={splitHere} onClose={() => api.getState().select(null)} phone={!wide} /> : null}
      </div>
      <NotesDrawer open={notesOpen} onClose={() => setNotesOpen(false)} />
      {wordEdit !== null ? <WordFixDialog key={wordEdit} index={wordEdit} onClose={() => setWordEdit(null)} runCmd={runCmd} /> : null}
    </div>
  );
}

function ToolButton({ icon: Icon, label, open, onClick }: { icon: typeof Music; label: string; open: boolean; onClick: () => void }) {
  return (
    <Button variant={open ? "secondary" : "ghost"} size="sm" aria-expanded={open} onClick={onClick}>
      <Icon className="h-4 w-4" aria-hidden /> {label}
    </Button>
  );
}

/** With no video: the scene's small frame from the last build, or its description. */
function Still({ sceneId }: { sceneId: string | null }) {
  const view = useEditorView();
  const scenes = useEditor((s) => s.state.scenes);
  const s = scenes.find((x) => x.id === sceneId) ?? null;
  const [broken, setBroken] = useState<string | null>(null);
  if (!s) return null;
  return view.thumbs.includes(s.id) && broken !== s.id ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/projects/${view.projectId}/scene-thumb/${s.id}`} alt={`Scene ${s.idx}`} className="h-full w-full object-contain" onError={() => setBroken(s.id)} />
  ) : (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-white">
      <span className="text-sm opacity-70">Scene {s.idx}</span>
      <span className="max-w-md text-lg">{s.description || "—"}</span>
    </div>
  );
}

/** The Phase 7 checks, live in the browser: the first red problem of each scene (red dot on the strip). */
function useProblems(state: EditState): Map<string, string> {
  const view = useEditorView();
  return useMemo(() => {
    const out = new Map<string, string>();
    const { issues } = validatePlan(
      state.scenes.map((s) => ({ idx: s.idx, t0: s.t0, t1: s.t1, kind: s.kind, spec: s.spec, prompt: s.prompt, description: s.description })),
      { look: view.look, duration: view.duration, pauses: view.pauses, aiClipCap: view.scenes.aiClipCap, products: view.scenes.products, script: view.scenes.script, brandTerms: view.scenes.brandTerms },
    );
    const byIdx = new Map(state.scenes.map((s) => [s.idx, s.id]));
    for (const i of issues.filter((x) => x.level === "red")) for (const n of i.scenes) if (byIdx.has(n) && !out.has(byIdx.get(n)!)) out.set(byIdx.get(n)!, i.text);
    for (const n of view.render.missing) if (byIdx.has(n) && !out.has(byIdx.get(n)!)) out.set(byIdx.get(n)!, "This scene still needs its photo, recording or AI picture.");
    return out;
  }, [state.scenes, view]);
}

