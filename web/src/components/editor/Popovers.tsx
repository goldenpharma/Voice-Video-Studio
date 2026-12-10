"use client";

import { useState } from "react";
import Link from "next/link";
import { Image as ImageIcon, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Button, Dialog, cn, inputClass, useToast } from "@/components/ui";
import { SoundControls } from "@/components/build/SoundControls";
import { CaptionsCard } from "@/components/voiceover/CaptionsCard";
import { fixedWords, sfxOf, type SceneData } from "@/lib/editor-core";
import { SFX_LABELS, SFX_NAMES, AI_KINDS } from "@/lib/scenes/schema";
import { usesPhoto } from "@/lib/scenes/needs";
import type { EditCommand } from "@/lib/editor";
import { useEditable, useEditor, useEditorApi, useEditorView } from "./context";
import { sceneAt, timeText } from "./timeline-core";

/**
 * Phase 12 task 6 — the toolbar's popovers: Captions (the Phase 5 style card + the words fixed by hand), Add music
 * (the Build tab's sound controls, saved through the undo history), Add sound effects (drop one on the selected scene
 * at the playhead) and Add media (the Photos panel or the AI picture for the selected scene).
 */

export type Popover = "captions" | "music" | "sfx" | "media" | null;
type Run = (cmd: EditCommand) => Promise<boolean>;

function Panel({ title, onClose, children, testId }: { title: string; onClose: () => void; children: React.ReactNode; testId: string }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-lg dark:border-zinc-800 dark:bg-zinc-900" aria-label={title} data-testid={testId}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-heading text-lg">{title}</h2>
        <button type="button" onClick={onClose} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label={`Close ${title}`}>
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      {children}
    </section>
  );
}

export function EditorPopovers({ which, onClose, runCmd }: { which: Popover; onClose: () => void; runCmd: Run }) {
  if (which === "captions") return <CaptionsPopover onClose={onClose} runCmd={runCmd} />;
  if (which === "music") return <MusicPopover onClose={onClose} />;
  if (which === "sfx") return <SfxPopover onClose={onClose} runCmd={runCmd} />;
  if (which === "media") return <MediaPopover onClose={onClose} />;
  return null;
}

function CaptionsPopover({ onClose, runCmd }: { onClose: () => void; runCmd: Run }) {
  const view = useEditorView();
  const editable = useEditable();
  const captions = useEditor((s) => s.state.captions);
  const fixes = fixedWords(view.words, captions)
    .map((w, i) => ({ ...w, i }))
    .filter((w) => w.fixed || w.newCue);
  return (
    <Panel title="Captions" onClose={onClose} testId="captions-popover">
      <p className="text-sm text-zinc-600 dark:text-zinc-300">Click a word chip on the timeline to fix its spelling. Right-click (or press and hold) a chip to start a new caption there. Fixes change the captions and the subtitle file only — never the voice.</p>
      {fixes.length ? (
        <ul className="mt-3 space-y-1 text-sm" data-testid="caption-fixes">
          {fixes.map((w) => (
            <li key={w.i} className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums text-zinc-500">{timeText(w.s, true)}</span>
              {w.fixed ? (
                <span>
                  “{view.words[w.i]?.w}” → <strong>“{w.w}”</strong>
                </span>
              ) : null}
              {w.newCue ? <span className="rounded bg-indigo-100 px-1 text-xs text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">New caption starts here</span> : null}
              {editable ? (
                <Button size="sm" variant="ghost" onClick={() => void runCmd({ op: "caption", wordIndex: w.i, text: null, newCue: false })}>
                  Undo fix
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">No caption words fixed by hand.</p>
      )}
      {view.captions ? (
        <div className="mt-4">
          <CaptionsCard projectId={view.projectId} fileStem={view.fileStem} data={view.captions} workerOn={view.workerOn} isOwner={view.isOwner} readOnly={!editable} />
        </div>
      ) : null}
    </Panel>
  );
}

function MusicPopover({ onClose }: { onClose: () => void }) {
  const view = useEditorView();
  const editable = useEditable();
  const api = useEditorApi();
  return (
    <Panel title="Add music" onClose={onClose} testId="music-popover">
      <SoundControls
        bare
        projectId={view.projectId}
        data={view.build}
        workerOn={view.workerOn}
        isOwner={view.isOwner}
        readOnly={!editable}
        onSave={async (s) => {
          const r = await api.getState().run({ op: "sound", sound: s });
          return r.ok ? { ok: true, message: r.message } : { ok: false, error: r.message };
        }}
      />
    </Panel>
  );
}

/** The sound effects on one scene, with Remove (shown in the scene panel too). */
export function SceneSfx({ scene, runCmd }: { scene: SceneData; runCmd: Run }) {
  const editable = useEditable();
  const list = sfxOf(scene);
  return (
    <div data-testid="scene-sfx">
      <h3 className="text-sm font-semibold">Sound effects on this scene</h3>
      {list.length ? (
        <ul className="mt-1 space-y-1 text-sm">
          {list.map((fx, k) => (
            <li key={`${fx.name}-${k}`} className="flex items-center gap-2">
              <span>{SFX_LABELS[fx.name] ?? fx.name}</span>
              <span className="tabular-nums text-zinc-500">at {fx.at.toFixed(1)} s</span>
              {editable ? (
                <Button size="sm" variant="ghost" aria-label={`Remove ${SFX_LABELS[fx.name] ?? fx.name}`} onClick={() => void runCmd({ op: "sfx_remove", sceneId: scene.id, index: k })}>
                  <Trash2 className="h-4 w-4" aria-hidden /> Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">None.</p>
      )}
    </div>
  );
}

function SfxPopover({ onClose, runCmd }: { onClose: () => void; runCmd: Run }) {
  const scenes = useEditor((s) => s.state.scenes);
  const selectedId = useEditor((s) => s.selectedId);
  const time = useEditor((s) => s.time);
  const sfxOn = useEditor((s) => s.state.sound.sfxEnabled);
  const [name, setName] = useState(SFX_NAMES[0] ?? "click");
  const scene = scenes.find((s) => s.id === selectedId) ?? sceneAt(scenes, time);
  const at = scene ? Math.max(0, Math.min(scene.t1 - scene.t0 - 0.1, time - scene.t0)) : 0;
  return (
    <Panel title="Add sound effects" onClose={onClose} testId="sfx-popover">
      {!sfxOn ? <p className="mb-2 text-sm text-amber-700 dark:text-amber-300">Sound effects are switched off for this video. Switch them on in Add music.</p> : null}
      {scene ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">
              Effect
              <select className={cn(inputClass, "mt-1")} value={name} onChange={(e) => setName(e.target.value)} data-testid="sfx-pick">
                {SFX_NAMES.map((n) => (
                  <option key={n} value={n}>
                    {SFX_LABELS[n] ?? n}
                  </option>
                ))}
              </select>
            </label>
            <Button onClick={() => void runCmd({ op: "sfx_add", sceneId: scene.id, name, at })} data-testid="sfx-add">
              <Plus className="h-4 w-4" aria-hidden /> Add to scene {scene.idx} at {at.toFixed(1)} s
            </Button>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Move the playhead to where the sound should play. Free — our own sounds.</p>
          <div className="mt-3">
            <SceneSfx scene={scene} runCmd={runCmd} />
          </div>
        </>
      ) : (
        <p className="text-sm">Select a scene first.</p>
      )}
    </Panel>
  );
}

function MediaPopover({ onClose }: { onClose: () => void }) {
  const view = useEditorView();
  const scenes = useEditor((s) => s.state.scenes);
  const selectedId = useEditor((s) => s.selectedId);
  const time = useEditor((s) => s.time);
  const scene = scenes.find((s) => s.id === selectedId) ?? sceneAt(scenes, time);
  const ai = scene ? (AI_KINDS as readonly string[]).includes(scene.kind) : false;
  const photo = scene ? usesPhoto(scene.kind, scene.spec) : false;
  return (
    <Panel title="Add media" onClose={onClose} testId="media-popover">
      {!scene ? (
        <p className="text-sm">Select a scene first.</p>
      ) : (
        <div className="space-y-2 text-sm">
          <p>
            Scene {scene.idx}: {scene.description || "—"}
          </p>
          {photo ? (
            <Link href={`/projects/${view.projectId}?tab=photos&scene=${scene.id}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 font-medium text-white hover:bg-indigo-500" data-testid="open-photos">
              <ImageIcon className="h-4 w-4" aria-hidden /> Search, upload or paste a link for this scene
            </Link>
          ) : ai ? (
            <p className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" aria-hidden /> Open <strong>Edit scene</strong> in the scene panel to paint or make it (its ₹ cost is shown first).
            </p>
          ) : (
            <p>This scene is drawn by the studio, so it needs no photo. Use Change visual → Photo or AI picture in the scene panel to show one instead.</p>
          )}
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Real products (phones, screens, towers, buildings) need real photos — never AI (rule 2).</p>
        </div>
      )}
    </Panel>
  );
}

/** Click a caption chip: fix how the word is spelled in the captions (not the voice). */
export function WordFixDialog({ index, onClose, runCmd }: { index: number | null; onClose: () => void; runCmd: Run }) {
  const view = useEditorView();
  const editable = useEditable();
  const toast = useToast();
  const captions = useEditor((s) => s.state.captions);
  const w = index === null ? null : view.words[index];
  const fix = index === null ? undefined : captions[String(index)];
  const [text, setText] = useState(fix && w && fix.word === w.w ? fix.text : (w?.w ?? ""));
  if (index === null || !w) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Fix caption word"
      footer={
        editable ? (
          <>
            {fix ? (
              <Button variant="ghost" onClick={async () => (await runCmd({ op: "caption", wordIndex: index, text: null, newCue: false })) && onClose()}>
                Back as spoken
              </Button>
            ) : null}
            <Button
              onClick={async () => {
                if (!text.trim()) return toast("Type the word as it should read.", "error");
                if (await runCmd({ op: "caption", wordIndex: index, text, newCue: Boolean(fix?.new_cue) })) onClose();
              }}
              data-testid="word-fix-save"
            >
              Save
            </Button>
          </>
        ) : null
      }
    >
      <p className="text-sm">
        Spoken at {timeText(w.s, true)}: <strong>“{w.w}”</strong>
      </p>
      <label className="mt-2 block text-sm">
        Show in the captions as
        <input className={cn(inputClass, "mt-1")} value={text} maxLength={80} disabled={!editable} onChange={(e) => setText(e.target.value)} data-testid="word-fix-input" />
      </label>
      <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">This changes the captions and the subtitle file only — not the script or the voice.</p>
    </Dialog>
  );
}
