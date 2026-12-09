"use client";

import { useMemo, useState } from "react";
import { Button, Dialog, inputClass } from "@/components/ui";
import { ContentCheckLine } from "@/components/content/ContentCheckLine";
import { checkContent, type ContentCheck } from "@/lib/content-check";
import { KIND_LABELS, SFX_LABELS, SFX_NAMES, AI_KINDS, type Look } from "@/lib/scenes/schema";
import { onScreenTexts, spellingProblems } from "@/lib/scenes/validate";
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
export function SceneEditPanel({ open, onClose, scene, look, kinds, script, brandTerms, products, saving, readOnly, onSave, onSwitchToPhoto }: Props) {
  const [kind, setKind] = useState(scene.kind);
  const [description, setDescription] = useState(scene.description);
  const [spec, setSpec] = useState<Record<string, unknown>>(scene.spec);
  const [raw, setRaw] = useState(JSON.stringify(scene.spec, null, 2));
  const [rawError, setRawError] = useState<string | null>(null);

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
  const spelling = useMemo(() => spellingProblems(texts, script, brandTerms), [texts, script, brandTerms]);
  const textCheck = merge([checkContent(description), ...texts.map((t) => checkContent(t)), checkContent(String(spec.photo_query ?? ""))]);
  const promptCheck = checkContent(prompt, { ai: isAi, products });
  const blocked = Boolean(textCheck.message || promptCheck.message);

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
        </div>
      )}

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
