"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye } from "lucide-react";
import { Button, Dialog, NotConnected, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { KindForm } from "@/components/scenes/KindForm";
import { formProblems, hasForm, titleWarning, wordsInScene, type SideOption, type WordTime } from "@/lib/scenes/forms";
import { previewSceneAction, previewStillsAction, saveSceneAction } from "@/app/(app)/projects/[id]/scenes-actions";
import { AiScenePanel } from "@/components/scenes/AiScenePanel";
import { ContentCheckLine } from "@/components/content/ContentCheckLine";
import { checkContent, type ContentCheck } from "@/lib/content-check";
import { KIND_LABELS, SFX_LABELS, SFX_NAMES, AI_KINDS, type Look } from "@/lib/scenes/schema";
import { onScreenTexts, spellingProblems } from "@/lib/scenes/validate";
import { currentSpeller, loadSpeller, type WordCheck } from "@/lib/spell";
import { templateSpec, timeLabel } from "@/lib/scenes/ui";

export type EditableScene = {
  id: string;
  idx: number;
  t0: number;
  t1: number;
  kind: string;
  description: string;
  spec: Record<string, unknown>;
  words: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  scene: EditableScene;
  look: Look;
  kinds: string[];
  script: string;
  brandTerms: string[];
  products: string[];
  saving: boolean;
  readOnly: boolean;
  onSave: (patch: { kind: string; description: string; spec: Record<string, unknown> }) => void;
  onSwitchToPhoto: () => void;
  /** Phase 10: forms per kind (cards, maps) and "Preview this scene". */
  projectId?: string;
  sides?: SideOption[];
  wordTimes?: WordTime[];
  workerOn?: boolean;
  isOwner?: boolean;
  /** Phase 12 (editor): saves the draft through the undo history instead of straight to the scene. */
  onSaveDraft?: (patch: { kind: string; description: string; spec: Record<string, unknown> }) => Promise<boolean>;
};

function textLines(spec: Record<string, unknown>): string {
  return Array.isArray(spec.text) ? (spec.text as { text?: string }[]).map((t) => t?.text ?? "").join("\n") : "";
}

/** A content check over several boxes: the first one that hits a rule (people, faces and animals are never checked). */
function merge(checks: ContentCheck[]): ContentCheck {
  return checks.find((c) => c.message) ?? checks.find((c) => c.productMessage) ?? checks[0]!;
}

/**
 * Scenes tab → Edit (side panel; full screen on a phone). Kind limited to the look's kinds plus the shared ones,
 * description, on-screen text with a live spell check against the script and brand spellings, photo search words,
 * AI prompt (rule 2 product check), sound effect and source line. Everything else is in "More details".
 */
export function SceneEditPanel({ open, onClose, scene, look, kinds, script, brandTerms, products, saving, readOnly, onSave, onSwitchToPhoto, projectId, sides = [], wordTimes = [], workerOn = false, isOwner = false, onSaveDraft }: Props) {
  const [kind, setKind] = useState(scene.kind);
  const [description, setDescription] = useState(scene.description);
  const [spec, setSpec] = useState<Record<string, unknown>>(scene.spec);
  const [raw, setRaw] = useState(JSON.stringify(scene.spec, null, 2));
  const [rawError, setRawError] = useState<string | null>(null);
  const toast = useToast();

  const isAi = (AI_KINDS as readonly string[]).includes(kind);
  const set = (k: string, v: unknown) => {
    const next = { ...spec };
    if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) delete next[k];
    else next[k] = v;
    setSpec(next);
    setRaw(JSON.stringify(next, null, 2));
  };

  const prompt = typeof spec.prompt === "string" ? spec.prompt : "";
  const sfx = Array.isArray(spec.sfx) && spec.sfx[0] && typeof spec.sfx[0] === "object" ? String((spec.sfx[0] as { name?: string }).name ?? "") : "";
  const texts = useMemo(() => onScreenTexts(spec), [spec]);
  const [isWord, setIsWord] = useState<WordCheck | null>(() => currentSpeller());
  useEffect(() => {
    if (isWord) return;
    let live = true;
    loadSpeller().then((f) => live && setIsWord(() => f), () => undefined);
    return () => {
      live = false;
    };
  }, [isWord]);
  const spelling = useMemo(() => spellingProblems(texts, script, brandTerms, isWord), [texts, script, brandTerms, isWord]);
  const textCheck = merge([checkContent(description), ...texts.map((t) => checkContent(t)), checkContent(String(spec.photo_query ?? ""))]);
  const promptCheck = checkContent(prompt, { ai: isAi, products });
  const form = hasForm(look, kind);
  const problems = form ? formProblems(kind, spec) : [];
  const warning = titleWarning(look, kind, scene.t1 - scene.t0);
  const sceneWords = useMemo(() => wordsInScene(wordTimes, scene.t0, scene.t1), [wordTimes, scene.t0, scene.t1]);
  const blocked = Boolean(textCheck.message || promptCheck.message || problems.length);
  /** The AI panel paints what is saved: save the draft first, keeping the panel open. */
  const saveDraft = async (): Promise<boolean> => {
    if (!projectId || readOnly || blocked || rawError) {
      if (blocked || rawError) toast("Fix the scene first.", "error");
      return !blocked && !rawError && !readOnly;
    }
    if (onSaveDraft) return onSaveDraft({ kind, description, spec });
    const r = await saveSceneAction(projectId, scene.id, { kind, description, spec });
    if (!r.ok) toast(r.error, "error");
    return r.ok;
  };
  const replaceSpec = (next: Record<string, unknown>) => {
    setSpec(next);
    setRaw(JSON.stringify(next, null, 2));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Scene ${scene.idx}`}
      className="h-full max-h-none sm:h-auto sm:max-h-[90vh] sm:max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} disabled={readOnly || blocked || Boolean(rawError)} onClick={() => onSave({ kind, description, spec })}>
            Save scene
          </Button>
        </>
      }
    >
      <p className="text-sm text-zinc-500 dark:text-zinc-400">{timeLabel(scene.t0, scene.t1)}</p>
      <p className="rounded-lg bg-zinc-100 p-2 text-sm italic dark:bg-zinc-800/60">{scene.words || "(no words)"}</p>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">Kind</span>
        <select
          className={inputClass}
          value={kind}
          disabled={readOnly}
          onChange={(e) => {
            const k = e.target.value;
            setKind(k);
            const next = templateSpec(look, k, scene.words, spec);
            setSpec(next);
            setRaw(JSON.stringify(next, null, 2));
          }}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k] ?? k}
            </option>
          ))}
        </select>
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">What is on screen</span>
        <input className={inputClass} value={description} maxLength={500} disabled={readOnly} onChange={(e) => setDescription(e.target.value)} />
      </label>

      {form ? (
        <>
          <KindForm kind={kind} spec={spec} sides={sides} sceneWords={sceneWords} readOnly={readOnly} onChange={replaceSpec} />
          {spelling.length ? <p className="text-sm text-amber-700 dark:text-amber-400">Check the spelling: {spelling.slice(0, 8).join(", ")}</p> : null}
          <ContentCheckLine check={textCheck} />
        </>
      ) : (
        <>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">On-screen text (one line each)</span>
        <textarea
          className={`${inputClass} min-h-20 py-2`}
          value={textLines(spec)}
          disabled={readOnly}
          onChange={(e) =>
            set(
              "text",
              e.target.value
                .split("\n")
                .map((t) => t.slice(0, 200))
                .filter((t) => t.trim())
                .map((t, k) => ({ text: t, role: k === 0 ? "big" : "caption" })),
            )
          }
        />
      </label>
      {spelling.length ? <p className="text-sm text-amber-700 dark:text-amber-400">Check the spelling: {spelling.slice(0, 8).join(", ")}</p> : null}
      <ContentCheckLine check={textCheck} />

      {!isAi ? (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Photo search words</span>
          <input
            className={inputClass}
            value={String(spec.photo_query ?? "")}
            maxLength={120}
            disabled={readOnly}
            placeholder="Objects and places, e.g. old Nokia phone on a desk"
            onChange={(e) => set("photo_query", e.target.value)}
          />
        </label>
      ) : (
        <div>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{kind === "ai_clip" ? "AI clip prompt" : "AI picture prompt"}</span>
            <textarea className={`${inputClass} min-h-24 py-2`} value={prompt} maxLength={1000} disabled={readOnly} onChange={(e) => set("prompt", e.target.value)} />
          </label>
          <ContentCheckLine check={promptCheck} onSwitchToPhoto={readOnly ? undefined : onSwitchToPhoto} />
          {projectId && (kind === "ai_picture" || kind === "ai_clip") ? (
            <div className="mt-3">
              <AiScenePanel
                key={kind}
                projectId={projectId}
                sceneId={scene.id}
                kind={kind}
                look={look}
                spec={spec}
                onSpec={set}
                sceneSeconds={scene.t1 - scene.t0}
                readOnly={readOnly}
                promptBlocked={Boolean(promptCheck.blocked) || prompt.trim().length < 3}
                saveDraft={saveDraft}
                isOwner={isOwner}
              />
            </div>
          ) : null}
        </div>
      )}

        </>
      )}
      {warning ? <p className="text-sm text-amber-700 dark:text-amber-400">{warning}</p> : null}
      {problems.length ? (
        <ul className="space-y-1 text-sm text-accent" data-testid="form-problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {projectId && !isAi ? <ScenePreview projectId={projectId} sceneId={scene.id} kind={kind} spec={spec} workerOn={workerOn} isOwner={isOwner} disabled={problems.length > 0} /> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Sound effect</span>
          <select className={inputClass} value={sfx} disabled={readOnly} onChange={(e) => set("sfx", e.target.value ? [{ name: e.target.value, at: 0 }] : undefined)}>
            <option value="">None</option>
            {SFX_NAMES.map((s) => (
              <option key={s} value={s}>
                {SFX_LABELS[s] ?? s}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Shown source</span>
          <input
            className={inputClass}
            value={String(spec.source_line ?? "")}
            maxLength={200}
            disabled={readOnly}
            placeholder="Only when the narration cites one"
            onChange={(e) => set("source_line", e.target.value)}
          />
        </label>
      </div>

      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">More details</summary>
        <textarea
          aria-label="Scene details"
          className={`${inputClass} min-h-40 py-2 font-mono text-xs`}
          value={raw}
          disabled={readOnly}
          onChange={(e) => {
            setRaw(e.target.value);
            try {
              const v = JSON.parse(e.target.value) as unknown;
              if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("x");
              setSpec(v as Record<string, unknown>);
              setRawError(null);
            } catch {
              setRawError("These details are not written right yet.");
            }
          }}
        />
        {rawError ? <p className="mt-1 text-sm text-accent">{rawError}</p> : null}
      </details>
    </Dialog>
  );
}

/** "Preview this scene": three stills (start, middle, end) drawn by the worker from the details in the panel. */
export function ScenePreview({ projectId, sceneId, kind, spec, workerOn, isOwner, disabled }: { projectId: string; sceneId: string; kind: string; spec: Record<string, unknown>; workerOn: boolean; isOwner: boolean; disabled: boolean }) {
  const toast = useToast();
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stills, setStills] = useState<{ at: string; url: string }[]>([]);
  if (!workerOn) return <NotConnected isOwner={isOwner} what="Worker" />;
  return (
    <div className="space-y-2" data-testid="scene-preview">
      <Button
        variant="secondary"
        loading={busy}
        disabled={disabled || Boolean(jobId)}
        onClick={async () => {
          setBusy(true);
          setStills([]);
          try {
            const r = await previewSceneAction(projectId, sceneId, { kind, spec });
            if (!r.ok || !r.data) toast(r.ok ? "Could not start the preview." : r.error, "error");
            else setJobId(r.data.jobId);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Eye className="h-4 w-4" aria-hidden /> Preview this scene
      </Button>
      <span className="ml-2 text-xs text-zinc-500 dark:text-zinc-400">Free · about 10 seconds</span>
      {jobId ? (
        <JobProgress
          key={jobId}
          jobId={jobId}
          onFinished={async (job) => {
            setJobId(null);
            if (job.status !== "done") return;
            const r = await previewStillsAction(projectId, job.id);
            if (r.ok && r.data) setStills(r.data);
            else toast(r.ok ? "The preview is not ready." : r.error, "error");
          }}
        />
      ) : null}
      {stills.length ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {stills.map((st) => (
            <figure key={st.at} className="space-y-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={st.url} alt={`Scene preview — ${st.at}`} className="aspect-video w-full rounded-lg border border-zinc-200 object-cover dark:border-zinc-800" />
              <figcaption className="text-center text-xs capitalize text-zinc-500">{st.at}</figcaption>
            </figure>
          ))}
        </div>
      ) : null}
    </div>
  );
}
