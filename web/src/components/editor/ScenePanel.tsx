"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Merge, Pencil, RotateCcw, Scissors, Sparkles, X } from "lucide-react";
import { Button, Card, CostTag, Dialog, NotConnected, cn, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { ContentCheckLine } from "@/components/content/ContentCheckLine";
import { SceneEditPanel, ScenePreview } from "@/components/scenes/SceneEditPanel";
import { checkContent } from "@/lib/content-check";
import { MIN_PART_SECONDS, wordsFor } from "@/lib/scenes/edit";
import { KIND_LABELS, AI_KINDS } from "@/lib/scenes/schema";
import { timeLabel } from "@/lib/scenes/ui";
import { cutPoints } from "@/lib/timings-core";
import { VISUAL_CHOICES, pauseAt, visualStart, type SceneData } from "@/lib/editor-core";
import type { EditCommand } from "@/lib/editor";
import { redoSceneAction, syncSceneJobAction } from "@/app/(app)/projects/[id]/scenes-actions";
import { useEditable, useEditor, useEditorView } from "./context";
import { SceneSfx } from "./Popovers";
import { SceneNotes } from "./Notes";

type Props = {
  scene: SceneData;
  changed: boolean;
  problem: string | null;
  runCmd: (cmd: EditCommand) => Promise<boolean>;
  splitHere: () => void;
  onClose: () => void;
  phone: boolean;
};

/**
 * The selected scene (right panel, 360 px; a bottom sheet on a phone): number, time and spoken words; the Phase 7/10/11
 * edit form; quick "Change visual" choices; Ask Claude to redo (₹ shown first); Preview this scene; Split at the
 * playhead (only in a pause), Merge with next and Reset to the approved version. On a phone: details and notes only.
 */
export function ScenePanel({ scene, changed, problem, runCmd, splitHere, onClose, phone }: Props) {
  const view = useEditorView();
  const editable = useEditable();
  const time = useEditor((s) => s.time);
  const scenes = useEditor((s) => s.state.scenes);
  const saving = useEditor((s) => s.saving);
  const [editOpen, setEditOpen] = useState(false);
  const words = wordsFor(view.sentences, scene.sentence_from, scene.sentence_to);
  const last = scene.idx === scenes.length;
  const band = pauseAt(time, view.pauses);
  const cut = band ? cutPoints([band])[0]! : null;
  const canSplit = cut !== null && cut > scene.t0 + MIN_PART_SECONDS && cut < scene.t1 - MIN_PART_SECONDS;
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-heading text-lg">Scene {scene.idx}</h2>
          <p className="text-sm text-zinc-500 tabular-nums dark:text-zinc-400">{timeLabel(scene.t0, scene.t1)}</p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{KIND_LABELS[scene.kind] ?? scene.kind}</p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close the scene panel">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      {changed ? <p className="text-sm text-amber-700 dark:text-amber-300">Changed — not rebuilt yet.</p> : null}
      {problem ? <p className="text-sm text-accent">{problem}</p> : null}
      <blockquote className="border-l-4 border-zinc-200 pl-3 text-sm dark:border-zinc-700" data-testid="scene-words">
        {words || "—"}
      </blockquote>
      {scene.description ? <p className="text-sm text-zinc-600 dark:text-zinc-300">{scene.description}</p> : null}

      {editable ? (
        <>
          <div>
            <h3 className="text-sm font-semibold">Change visual</h3>
            <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Change visual">
              {VISUAL_CHOICES.map((c) => {
                const v = visualStart(view.look, c.id, scene, words);
                const same = v?.kind === scene.kind;
                return (
                  <Button key={c.id} size="sm" variant={same ? "primary" : "secondary"} aria-pressed={same} disabled={!v || same || saving > 0} onClick={() => void runCmd({ op: "visual", sceneId: scene.id, choice: c.id })}>
                    {c.label}
                  </Button>
                );
              })}
            </div>
            {(AI_KINDS as readonly string[]).includes(scene.kind) ? <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Paint or make it in Edit scene (its ₹ cost is shown first).</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setEditOpen(true)} data-testid="edit-scene">
              <Pencil className="h-4 w-4" aria-hidden /> Edit scene
            </Button>
            <RedoWithClaude scene={scene} />
          </div>
          <ScenePreview projectId={view.projectId} sceneId={scene.id} kind={scene.kind} spec={scene.spec} workerOn={view.workerOn} isOwner={view.isOwner} disabled={false} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={splitHere} disabled={!canSplit || saving > 0} title={canSplit ? `Split at ${cut!.toFixed(2)} s` : "Move to a pause to split"} data-testid="split-here">
              <Scissors className="h-4 w-4" aria-hidden /> Split at playhead
            </Button>
            <Button variant="secondary" size="sm" disabled={last || saving > 0} onClick={() => void runCmd({ op: "merge", sceneId: scene.id })} data-testid="merge-next">
              <Merge className="h-4 w-4" aria-hidden /> Merge with next
            </Button>
            <Button variant="ghost" size="sm" disabled={!view.approvedIds.includes(scene.id) || saving > 0} onClick={() => void runCmd({ op: "reset", sceneId: scene.id })} data-testid="reset-scene">
              <RotateCcw className="h-4 w-4" aria-hidden /> Reset this scene
            </Button>
          </div>
          {!canSplit ? <p className="text-xs text-zinc-500 dark:text-zinc-400">Move to a pause to split. Drag the scene&apos;s right edge on the strip to move its cut — it snaps to pauses only.</p> : null}
          <SceneSfx scene={scene} runCmd={runCmd} />
        </>
      ) : null}
      <SceneNotes scene={scene} />
      {editOpen ? (
        <SceneEditPanel
          open={editOpen}
          onClose={() => setEditOpen(false)}
          scene={{ id: scene.id, idx: scene.idx, t0: scene.t0, t1: scene.t1, kind: scene.kind, description: scene.description, spec: scene.spec, words }}
          look={view.look}
          kinds={view.scenes.kinds}
          script={view.scenes.script}
          brandTerms={view.scenes.brandTerms}
          products={view.scenes.products}
          saving={saving > 0}
          readOnly={!editable}
          onSave={async (patch) => {
            if (await runCmd({ op: "scene", sceneId: scene.id, ...patch })) setEditOpen(false);
          }}
          onSaveDraft={(patch) => runCmd({ op: "scene", sceneId: scene.id, ...patch })}
          onSwitchToPhoto={async () => {
            if (await runCmd({ op: "visual", sceneId: scene.id, choice: "photo" })) setEditOpen(false);
          }}
          projectId={view.projectId}
          sides={view.scenes.sides}
          wordTimes={view.scenes.wordTimes}
          workerOn={view.workerOn}
          isOwner={view.isOwner}
        />
      ) : null}
    </>
  );
  if (phone) {
    return (
      <div className="fixed inset-x-0 bottom-0 z-40 max-h-[75vh] space-y-3 overflow-y-auto rounded-t-2xl border-t border-zinc-200 bg-white p-4 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900" role="dialog" aria-label={`Scene ${scene.idx}`} data-testid="scene-sheet">
        <PhoneStill scene={scene} />
        {body}
      </div>
    );
  }
  return (
    <Card className="h-fit space-y-3 lg:sticky lg:top-4" data-testid="scene-panel">
      {body}
    </Card>
  );
}

function PhoneStill({ scene }: { scene: SceneData }) {
  const view = useEditorView();
  const [broken, setBroken] = useState(false);
  if (!view.thumbs.includes(scene.id) || broken) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/projects/${view.projectId}/scene-thumb/${scene.id}`} alt={`Scene ${scene.idx}`} className="aspect-video w-full rounded-lg object-cover" onError={() => setBroken(true)} />
  );
}

/** "Ask Claude to redo this scene" — the Phase 7 redo with its ₹ cost shown first (Claude credit meter). */
function RedoWithClaude({ scene }: { scene: SceneData }) {
  const view = useEditorView();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const claude = view.scenes.claude;
  if (!claude.connected) return <NotConnected isOwner={view.isOwner} what="Claude" />;
  return (
    <>
      <Button variant="secondary" disabled={claude.stopped || Boolean(jobId)} onClick={() => (setHint(""), setOpen(true))} data-testid="redo-claude">
        <Sparkles className="h-4 w-4" aria-hidden /> Ask Claude to redo this scene
      </Button>
      {claude.line ? <p className={cn("w-full text-xs", claude.line.tone === "red" ? "text-accent" : "text-amber-700 dark:text-amber-300")}>{claude.line.text}</p> : null}
      {jobId ? (
        <div className="w-full">
          <JobProgress
            jobId={jobId}
            onFinished={async (job) => {
              setJobId(null);
              if (job.status === "done") await syncSceneJobAction(view.projectId, job.id, "redo");
              router.refresh();
            }}
          />
        </div>
      ) : null}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Ask Claude to redo scene ${scene.idx}`}
        footer={
          <>
            <CostTag inr={view.scenes.costs.redo} />
            <Button
              loading={busy}
              disabled={Boolean(checkContent(hint).message)}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await redoSceneAction(view.projectId, scene.id, hint);
                  if (!r.ok) return toast(r.error, "error");
                  if (r.data?.jobId) setJobId(r.data.jobId);
                  setOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Ask Claude
            </Button>
          </>
        }
      >
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Hint (optional)</span>
          <textarea className={`${inputClass} min-h-20 py-2`} value={hint} maxLength={500} placeholder="e.g. Show it as a chart instead" onChange={(e) => setHint(e.target.value)} />
        </label>
        <ContentCheckLine check={checkContent(hint)} />
        <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">Undo does not give back money already spent.</p>
      </Dialog>
    </>
  );
}
