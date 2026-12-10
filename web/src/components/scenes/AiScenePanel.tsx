"use client";

import Link from "next/link";
import { LimitNote } from "@/components/ui/LimitNote";
import { useCallback, useEffect, useState } from "react";
import { Check, Clapperboard, Paintbrush, Trash2 } from "lucide-react";
import { Button, CostTag, NotConnected, Skeleton, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { aiPanelAction, makeClipAction, paintPictureAction, removeAiResultAction, pickAiResultAction } from "@/app/(app)/projects/[id]/ai-actions";
import { AI_MOVES, CLIP_SECONDS, PAINTING_LINE, clipCost, clipSeconds } from "@/lib/ai-core";
import type { AiPanelView } from "@/lib/ai";
import { formatINR } from "@/lib/format";

type Props = {
  projectId: string;
  sceneId: string;
  kind: "ai_picture" | "ai_clip";
  look: string;
  spec: Record<string, unknown>;
  onSpec: (key: string, value: unknown) => void;
  sceneSeconds: number;
  readOnly: boolean;
  /** A content rule or a real product in the prompt (the line itself is shown above by the edit panel). */
  promptBlocked: boolean;
  /** Saves the panel's draft without closing it (the worker paints what is saved). */
  saveDraft: () => Promise<boolean>;
  isOwner: boolean;
};

/** Style tiles: our own names on simple cards (A11.6) until the owner's real sample tiles exist. */
const TILE_TINTS = ["from-indigo-500/30", "from-amber-500/30", "from-emerald-500/30", "from-rose-500/30", "from-sky-500/30", "from-violet-500/30"];

/**
 * Scene edit panel → AI picture / AI clip (Phase 11). The ₹ cost shows before every run (rule 4); the server checks the
 * monthly cap, the clip limits (rule 5) and real products (rule 2) again. People, faces and animals are never checked.
 */
export function AiScenePanel({ projectId, sceneId, kind, look, spec, onSpec, sceneSeconds, readOnly, promptBlocked, saveDraft, isOwner }: Props) {
  const toast = useToast();
  const [view, setView] = useState<AiPanelView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClip, setConfirmClip] = useState(false);

  const load = useCallback(async () => {
    const r = await aiPanelAction(projectId, sceneId);
    if (r.ok && r.data) {
      setView(r.data);
      setLoadError(null);
      if (r.data.job) setJobId(r.data.job.id);
    } else setLoadError(r.ok ? "Could not load the AI panel." : r.error);
  }, [projectId, sceneId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) return <p className="text-sm text-accent">{loadError}</p>;
  if (!view) return <Skeleton className="h-40 w-full" />;

  const isClip = kind === "ai_clip";
  const styleSlug = typeof spec.style === "string" && spec.style ? spec.style : view.style;
  const styles = view.styles.filter((s) => s.enabled);
  const seconds = clipSeconds(spec.seconds ?? view.clipSecondsDefault);
  const costInr = isClip ? clipCost(seconds, view.clipUsdPerSecond, view.usdInrRate).inr : view.pictureCostInr;
  const stopped = view.money.level === "stopped";
  const capBlocked = isClip && view.clipCap ? !view.clipCap.canMake : false;
  const disabled = readOnly || busy || Boolean(jobId) || stopped || promptBlocked || capBlocked || !view.connected;
  const inUse = view.results.find((r) => r.inUse);

  const start = async (fn: () => Promise<{ ok: boolean; data?: { jobId: string }; error?: string; message?: string }>) => {
    setBusy(true);
    try {
      if (!(await saveDraft())) return;
      const r = await fn();
      if (!r.ok || !r.data) toast(r.ok ? "Could not start it." : (r.error ?? "Could not start it."), "error");
      else {
        setJobId(r.data.jobId);
        if (r.message) toast(r.message, "ok");
      }
    } finally {
      setBusy(false);
      setConfirmClip(false);
    }
  };

  const act = async (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => {
    setBusy(true);
    try {
      const r = await fn();
      toast(r.ok ? (r.message ?? "Done.") : (r.error ?? "That did not work."), r.ok ? "ok" : "error");
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800" data-testid="ai-panel" aria-label={isClip ? "AI clip" : "AI picture"}>
      {isClip && view.clipCap ? (
        <p className="text-sm">
          <span data-testid="clip-count">{view.clipCap.usedLine}</span>
          {isOwner ? (
            <>
              {" · "}
              <Link href="/settings?tab=budget" className="inline-flex min-h-11 items-center text-indigo-600 underline dark:text-indigo-400">
                Change limit
              </Link>
            </>
          ) : null}
        </p>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{isClip ? "Style" : "Style"}</legend>
        {isClip ? (
          <select className={inputClass} value={styleSlug ?? ""} disabled={readOnly} onChange={(e) => onSpec("style", e.target.value || undefined)} aria-label="Clip style">
            {styles.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Picture style">
            {styles.map((s, k) => {
              const on = s.slug === styleSlug;
              return (
                <button
                  key={s.slug}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={readOnly}
                  onClick={() => onSpec("style", s.slug)}
                  className={`relative min-h-16 rounded-xl border bg-gradient-to-br ${TILE_TINTS[k % TILE_TINTS.length]} to-transparent p-2 text-left text-sm font-medium ${on ? "border-indigo-600 ring-2 ring-indigo-600" : "border-zinc-200 dark:border-zinc-700"}`}
                >
                  {s.name}
                  {on ? <Check className="absolute right-2 top-2 h-4 w-4 text-indigo-600" aria-hidden /> : null}
                </button>
              );
            })}
          </div>
        )}
      </fieldset>

      {!isClip ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Move</span>
            <select className={inputClass} value={String(spec.move ?? "push_in")} disabled={readOnly} onChange={(e) => onSpec("move", e.target.value)}>
              {AI_MOVES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          {look === "doodle" ? (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Frame</span>
              <select className={inputClass} value={String(spec.frame ?? "card")} disabled={readOnly} onChange={(e) => onSpec("frame", e.target.value === "card" ? undefined : e.target.value)}>
                <option value="card">In a photo card</option>
                <option value="full">Full screen</option>
              </select>
            </label>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Length</span>
            <select className={inputClass} value={seconds} disabled={readOnly} onChange={(e) => onSpec("seconds", Number(e.target.value))}>
              {Array.from({ length: CLIP_SECONDS.max - CLIP_SECONDS.min + 1 }, (_, k) => CLIP_SECONDS.min + k).map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Start from this picture</span>
            <select className={inputClass} value={String(spec.start_asset_id ?? "")} disabled={readOnly} onChange={(e) => onSpec("start_asset_id", e.target.value || undefined)}>
              <option value="">No start picture</option>
              {view.startOptions.map((o) => (
                <option key={o.assetId} value={o.assetId}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {seconds < sceneSeconds - 0.05 ? (
            <p className="text-sm text-zinc-500 sm:col-span-2 dark:text-zinc-400">
              The scene is {sceneSeconds.toFixed(1)} s, so the clip&apos;s last frame is held for {(sceneSeconds - seconds).toFixed(1)} s with a gentle push-in.
            </p>
          ) : null}
        </div>
      )}

      {!view.connected ? <NotConnected isOwner={isOwner} what="RunPod" /> : null}
      {view.money.line ? (
        <div data-testid="ai-budget-line">
          <LimitNote line={{ tone: stopped ? "red" : "amber", text: view.money.line }} />
        </div>
      ) : null}
      {isClip && view.clipCap?.reason ? (
        <p className="text-sm text-accent" data-testid="clip-cap-line">
          {view.clipCap.reason}
        </p>
      ) : null}

      {view.connected ? (
        <div className="flex flex-wrap items-center gap-2">
          {isClip ? (
            <Button disabled={disabled} loading={busy && !confirmClip} onClick={() => setConfirmClip(true)}>
              <Clapperboard className="h-4 w-4" aria-hidden /> {view.results.length ? "Make again" : "Make AI clip"}
            </Button>
          ) : (
            <Button disabled={disabled} loading={busy} onClick={() => start(() => paintPictureAction(projectId, sceneId))}>
              <Paintbrush className="h-4 w-4" aria-hidden /> {view.results.length ? "Paint again" : "Paint with AI"}
            </Button>
          )}
          <CostTag inr={costInr} />
          {isClip && view.clipCap ? <span className="text-xs text-zinc-500 dark:text-zinc-400">{view.clipCap.attemptsLine}</span> : null}
          {inUse ? (
            <Button variant="ghost" disabled={readOnly || busy} onClick={() => act(() => removeAiResultAction(projectId, sceneId))}>
              <Trash2 className="h-4 w-4" aria-hidden /> Remove
            </Button>
          ) : null}
        </div>
      ) : null}

      {confirmClip ? (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="alertdialog" aria-label="Confirm AI clip">
          <p>
            Make a {seconds}-second AI clip for about {formatINR(costInr)}? It is paid even if you do not use it.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => setConfirmClip(false)}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => start(() => makeClipAction(projectId, sceneId, { seconds, startAssetId: typeof spec.start_asset_id === "string" ? spec.start_asset_id : null }))}>
              Make it — about {formatINR(costInr)}
            </Button>
          </div>
        </div>
      ) : null}

      {jobId ? (
        <div>
          {!isClip ? <p className="mb-1 text-sm text-zinc-500 dark:text-zinc-400">{PAINTING_LINE}</p> : null}
          <JobProgress
            key={jobId}
            jobId={jobId}
            onFinished={() => {
              setJobId(null);
              void load();
            }}
          />
        </div>
      ) : null}

      {view.results.length ? (
        <div>
          <p className="mb-1 text-sm font-medium">{isClip ? "Clips made for this scene" : "Pictures painted for this scene"}</p>
          <ul className="grid grid-cols-2 gap-2">
            {view.results.map((r) => (
              <li key={r.id} className={`space-y-1 rounded-lg border p-1 ${r.inUse ? "border-indigo-600" : "border-zinc-200 dark:border-zinc-800"}`}>
                {r.status === "done" && (r.previewUrl || r.fileUrl) ? (
                  isClip && r.fileUrl ? (
                    <video src={r.fileUrl} poster={r.previewUrl ?? undefined} controls muted playsInline className="aspect-video w-full rounded" aria-label="AI clip" />
                  ) : (
                    <button type="button" disabled={readOnly || busy || r.inUse} onClick={() => act(() => pickAiResultAction(projectId, sceneId, r.id))} className="block w-full" aria-label={r.inUse ? "Picture in use" : "Use this picture"}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.previewUrl!} alt="" className="aspect-video w-full rounded object-cover" />
                    </button>
                  )
                ) : (
                  <div className="flex aspect-video items-center justify-center rounded bg-zinc-100 text-xs text-zinc-500 dark:bg-zinc-800">{r.status === "failed" ? "Not made" : r.status === "done" ? "File deleted" : "Making…"}</div>
                )}
                <div className="flex min-h-11 items-center justify-between gap-1 px-1 text-xs">
                  <span>{r.inUse ? "In use" : r.costInr ? formatINR(r.costInr) : ""}</span>
                  {isClip && r.status === "done" && !r.inUse ? (
                    <Button size="sm" variant="secondary" disabled={readOnly || busy} onClick={() => act(() => pickAiResultAction(projectId, sceneId, r.id))}>
                      Use
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
