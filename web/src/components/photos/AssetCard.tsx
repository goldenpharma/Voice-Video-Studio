"use client";

import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AlertTriangle, BookmarkCheck, BookmarkPlus, CheckCircle2, Crop, ExternalLink, RotateCcw, XCircle } from "lucide-react";
import { Button, CostTag, Pill, Slider, cn, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { JobButton } from "@/components/jobs/JobButton";
import { formatDuration, formatExpiresIn } from "@/lib/format";
import { TREATMENT_LABELS, attachProblem, indian, treatmentsFor, defaultTreatment, type Slot, type Treatment } from "@/lib/assets-core";
import type { AssetView } from "@/lib/assets";
import { attachAssetAction, fetchAgainAction, removeAssetAction, saveCreditAction, saveImageAction, syncAssetJobAction, treatAssetAction, unsaveImageAction } from "@/app/(app)/projects/[id]/photos-actions";

export type AssetTarget = { projectId: string; sceneId: string; slot: Slot; need: "photo" | "recording"; sceneKind: string; sceneIdx: number };
type Crop = { x: number; y: number; w: number; h: number };

/** Drag a box over the preview to crop (for example to trim a watermark margin). */
function CropBox({ src, alt, crop, onChange }: { src: string; alt: string; crop: Crop | null; onChange: (c: Crop | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Crop | null>(null);
  const at = (e: ReactPointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const shown = draft ?? crop;
  return (
    <div
      ref={box}
      className="relative touch-none select-none overflow-hidden rounded-lg"
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        start.current = at(e);
        setDraft({ ...start.current, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const p = at(e);
        const s = start.current;
        setDraft({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
      }}
      onPointerUp={() => {
        start.current = null;
        if (draft && draft.w > 0.05 && draft.h > 0.05) onChange(draft);
        setDraft(null);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="block w-full" draggable={false} />
      {shown ? (
        <div
          className="pointer-events-none absolute border-2 border-accent shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
          style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%`, width: `${shown.w * 100}%`, height: `${shown.h * 100}%` }}
        />
      ) : null}
    </div>
  );
}

function Preview({ asset, treatment }: { asset: AssetView; treatment: Treatment | null }) {
  const src = asset.previewUrl;
  if (!src) return null;
  if (treatment === "cutout") {
    return (
      <div className="studio-checker flex aspect-video items-center justify-center overflow-hidden rounded-lg">
        {asset.cutoutUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={asset.cutoutUrl} alt={`${asset.title} with the background removed`} className="max-h-full max-w-full object-contain" />
        ) : (
          <p className="rounded bg-white/90 px-3 py-2 text-sm text-zinc-700">Press Make cut-out to see the background removed.</p>
        )}
      </div>
    );
  }
  if (treatment === "photo_card") {
    return (
      <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-[rgb(250,249,246)] p-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`${asset.title} as a photo card`} className="max-h-full max-w-[80%] -rotate-2 border-[6px] border-white object-contain shadow-[6px_10px_18px_rgba(24,24,28,0.35)]" />
      </div>
    );
  }
  if (treatment === "portrait_pan") {
    return (
      <div className="aspect-video overflow-hidden rounded-lg bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`${asset.title}, panning down`} className="studio-portrait-pan h-full w-full object-cover" />
      </div>
    );
  }
  return (
    <div className="aspect-video overflow-hidden rounded-lg bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={`${asset.title}, full screen`} className={cn("h-full w-full object-cover", treatment === "full" && "studio-push-in")} />
    </div>
  );
}

function QualityLines({ asset }: { asset: AssetView }) {
  if (asset.kind === "recording") {
    return (
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {asset.width && asset.height ? `${indian(asset.width)} × ${indian(asset.height)}` : ""}
        {asset.fps ? ` · ${asset.fps} fps` : ""}
        {asset.durationSeconds ? ` · ${formatDuration(asset.durationSeconds)}` : ""}
      </p>
    );
  }
  return (
    <ul className="space-y-1 text-sm">
      {asset.lines.map((l) => {
        const bad = /too blurry/.test(l);
        const warn = /too narrow/.test(l);
        const Icon = bad ? XCircle : warn ? AlertTriangle : CheckCircle2;
        return (
          <li key={l} className={cn("flex items-start gap-2", bad ? "text-accent" : warn ? "text-amber-700 dark:text-amber-400" : "text-green-700 dark:text-green-400")}>
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{l}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One photo or recording: preview, quality numbers (always shown), treatments with live previews, crop, credit
 * and Attach / Remove. The server enforces the same gate (rule 18) and the private-details tick for uploads.
 */
export function AssetCard({
  asset,
  target,
  attached,
  workerOn,
  isOwner,
  readOnly,
  onChanged,
}: {
  asset: AssetView;
  target: AssetTarget | null;
  attached: boolean;
  workerOn: boolean;
  isOwner: boolean;
  readOnly: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [treatment, setTreatment] = useState<Treatment | null>(asset.treatment ?? (target ? defaultTreatment(asset, target.sceneKind) : null));
  const [crop, setCrop] = useState<Crop | null>((asset.crop as Crop | null) ?? null);
  const [tolerance, setTolerance] = useState(asset.cutoutTolerance);
  const [credit, setCredit] = useState(asset.creditLine);
  const [privacy, setPrivacy] = useState(asset.privacyChecked);
  const [cropOpen, setCropOpen] = useState(false);
  const [job, setJob] = useState<string | null>(asset.job?.id ?? null);
  const [confirmUnsave, setConfirmUnsave] = useState(false);
  const expires = formatExpiresIn(asset.expiresAt);
  const allowed = treatmentsFor(asset);

  const done = useCallback(async () => {
    if (job) await syncAssetJobAction(asset.projectId, job);
    setJob(null);
    onChanged();
  }, [asset.projectId, job, onChanged]);

  const call = async <T,>(fn: () => Promise<{ ok: true; data?: T; message?: string } | { ok: false; error: string }>, after?: (d: T | undefined) => void) => {
    setBusy(true);
    try {
      const r = await fn();
      if (!r.ok) toast(r.error, "error");
      else {
        if (r.message) toast(r.message);
        after?.(r.data);
      }
    } finally {
      setBusy(false);
    }
  };

  const saveTreatment = (t: Treatment, c: Crop | null = crop, tol = tolerance) =>
    call(
      () => treatAssetAction(asset.id, { treatment: t, crop: c, tolerance: tol }),
      (d) => {
        if (d?.jobId) setJob(d.jobId);
        else onChanged();
      },
    );

  if (asset.fetchState === "fetching") {
    return (
      <div className="space-y-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
        <p className="text-sm font-medium break-words">{asset.title}</p>
        {asset.job ? <JobProgress jobId={asset.job.id} initial={asset.job} onFinished={() => onChanged()} /> : <p className="text-sm text-zinc-500">Checking this photo…</p>}
      </div>
    );
  }

  if (asset.fetchState === "failed") {
    return (
      <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
        <p className="text-sm font-medium break-words">{asset.title}</p>
        <p className="text-sm text-accent">{asset.failure?.what ?? "Could not download this photo."}</p>
        <p className="text-sm">Try this instead: {asset.failure?.try ?? "open the source page, save the original file and upload it."}</p>
        <div className="flex flex-wrap gap-2">
          {asset.canFetchAgain && !readOnly ? (
            <JobButton connected={workerOn} isOwner={isOwner} variant="secondary" disabled={busy} onClick={() => call(() => fetchAgainAction(asset.id), () => onChanged())}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Fetch again
            </JobButton>
          ) : null}
          {asset.pageUrl ? (
            <a href={asset.pageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
              Open source page <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          ) : null}
        </div>
      </div>
    );
  }

  const problem = target ? attachProblem({ ...asset, fetch_state: asset.fetchState }, target.need, target.need === "photo" ? treatment : null) : null;
  const needsPrivacy = asset.source === "upload";

  return (
    <div className={cn("space-y-3 rounded-xl border p-3", attached ? "border-green-600/50" : "border-zinc-200 dark:border-zinc-800")}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-medium break-words">{asset.title}</p>
        {attached ? <Pill tone="green">{asset.autoPicked ? "Picked — please check" : "On this scene"}</Pill> : null}
        {asset.saved ? (
          <Pill tone="indigo">
            <BookmarkCheck className="h-3.5 w-3.5" aria-hidden /> Saved
          </Pill>
        ) : null}
        {asset.realPerson ? <Pill tone="indigo">Real person (owner supplied)</Pill> : null}
        <Pill>{asset.sourceName}</Pill>
        {asset.licence ? <Pill tone="grey">{asset.licence}</Pill> : null}
      </div>

      {asset.fileGone ? (
        <div className="rounded-lg bg-zinc-100 p-4 text-sm dark:bg-zinc-800/60">
          <p>{asset.source === "upload" ? "This file was deleted by the 10-day cleanup. Upload it again to use it." : "This photo was deleted by the 10-day cleanup. Press 'Fetch again' to get it back."}</p>
          {asset.canFetchAgain && !readOnly ? (
            <JobButton connected={workerOn} isOwner={isOwner} className="mt-2" variant="secondary" disabled={busy} onClick={() => call(() => fetchAgainAction(asset.id), () => onChanged())}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Fetch again
            </JobButton>
          ) : null}
        </div>
      ) : cropOpen && asset.previewUrl ? (
        <div className="space-y-2">
          <CropBox src={asset.previewUrl} alt={`${asset.title}, crop`} crop={crop} onChange={setCrop} />
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Drag a box over the part to keep (use it to trim watermark margins).</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy || readOnly}
              onClick={() => {
                setCropOpen(false);
                if (treatment) void saveTreatment(treatment, crop);
              }}
            >
              Use this crop
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setCrop(null);
                setCropOpen(false);
                if (treatment) void saveTreatment(treatment, null);
              }}
            >
              Clear crop
            </Button>
          </div>
        </div>
      ) : (
        <Preview asset={asset} treatment={treatment} />
      )}

      <QualityLines asset={asset} />
      {!attached && asset.notAttached ? (
        <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm break-words text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Not put on the scene: {asset.notAttached}
        </p>
      ) : null}
      {expires && !asset.fileGone ? <p className={cn("text-xs", expires.soon ? "text-amber-600" : "text-zinc-500 dark:text-zinc-400")}>{expires.text}</p> : null}

      {job ? <JobProgress jobId={job} onFinished={() => void done()} /> : null}

      {asset.kind === "photo" && allowed.length && !asset.fileGone ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">How it is shown</legend>
          <div className="flex flex-wrap gap-2">
            {(["full", "photo_card", "cutout", "portrait_pan"] as Treatment[])
              .filter((t) => allowed.includes(t))
              .map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={readOnly || busy}
                  aria-pressed={treatment === t}
                  onClick={() => {
                    setTreatment(t);
                    if (t !== "cutout") void saveTreatment(t);
                  }}
                  className={cn(
                    "min-h-11 rounded-lg border px-3 text-sm",
                    treatment === t ? "border-indigo-600 bg-indigo-600/10 font-medium text-indigo-700 dark:text-indigo-300" : "border-zinc-300 dark:border-zinc-700",
                  )}
                >
                  {TREATMENT_LABELS[t]}
                </button>
              ))}
            <Button variant="ghost" disabled={readOnly || !asset.previewUrl} onClick={() => setCropOpen(true)}>
              <Crop className="h-4 w-4" aria-hidden /> Crop{crop ? " (on)" : ""}
            </Button>
          </div>
          {asset.gate === "small_only" ? <p className="text-xs text-amber-700 dark:text-amber-400">Full screen is not offered: this photo is narrower than about 2,400 px.</p> : null}
          {treatment === "cutout" ? (
            <div className="space-y-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <Slider label="Clean edges less ← → more" value={tolerance} min={2} max={60} onChange={setTolerance} />
              <div className="flex flex-wrap items-center gap-2">
                <JobButton connected={workerOn} isOwner={isOwner} variant="secondary" disabled={readOnly || busy || Boolean(job)} onClick={() => void saveTreatment("cutout", crop, tolerance)}>
                  {asset.cutoutUrl ? "Make cut-out again" : "Make cut-out"}
                </JobButton>
                <CostTag inr={0} free />
              </div>
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {target && !asset.fileGone ? (
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="font-medium">Credit line</span>
            <input className={cn(inputClass, "mt-1")} value={credit} maxLength={500} disabled={readOnly} onChange={(e) => setCredit(e.target.value)} />
          </label>
          {needsPrivacy ? (
            <label className="flex min-h-11 items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 h-5 w-5" checked={privacy} disabled={readOnly} onChange={(e) => setPrivacy(e.target.checked)} />
              <span>I checked this photo for private details (phone numbers, prices, addresses)</span>
            </label>
          ) : null}
          {problem && !attached ? <p className="text-sm text-accent">{problem}</p> : null}
          <div className="flex flex-wrap gap-2">
            {!readOnly ? (
              <Button
                disabled={busy || Boolean(problem) || !credit.trim() || (needsPrivacy && !privacy)}
                onClick={() =>
                  call(
                    () => attachAssetAction(target.projectId, target.sceneId, target.slot, asset.id, { treatment: target.need === "photo" ? treatment : null, creditLine: credit, privacyChecked: privacy }),
                    () => onChanged(),
                  )
                }
              >
                {attached ? (asset.autoPicked ? "Looks good — keep it" : "Save") : "Attach to scene"}
              </Button>
            ) : null}
            {attached && !readOnly ? (
              <Button variant="danger" disabled={busy} onClick={() => call(() => removeAssetAction(target.projectId, target.sceneId, target.slot), () => onChanged())}>
                Remove
              </Button>
            ) : null}
            {asset.pageUrl ? (
              <a href={asset.pageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 px-2 text-sm font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
                Open source page <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            ) : null}
          </div>
        </div>
      ) : !target && !asset.fileGone && !readOnly ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-0 flex-1 text-sm">
            <span className="font-medium">Credit line</span>
            <input className={cn(inputClass, "mt-1")} value={credit} maxLength={500} onChange={(e) => setCredit(e.target.value)} />
          </label>
          <Button variant="secondary" disabled={busy || !credit.trim() || credit === asset.creditLine} onClick={() => call(() => saveCreditAction(asset.id, credit), () => onChanged())}>
            Save credit
          </Button>
        </div>
      ) : null}

      {asset.kind === "photo" && !asset.fileGone && !readOnly && asset.gate !== "reject" && asset.gate !== "not_checked" ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 pt-3 text-sm dark:border-zinc-800">
          {!asset.saved ? (
            <Button variant="ghost" disabled={busy} onClick={() => call(() => saveImageAction(asset.id), () => onChanged())}>
              <BookmarkPlus className="h-4 w-4" aria-hidden /> Save for future videos
            </Button>
          ) : confirmUnsave ? (
            <>
              <span className="text-zinc-600 dark:text-zinc-300">Remove it? Its file is deleted in 10 days, also from videos that still use it.</span>
              <Button variant="danger" disabled={busy} onClick={() => call(() => unsaveImageAction(asset.id), () => { setConfirmUnsave(false); onChanged(); })}>
                Yes, remove
              </Button>
              <Button variant="ghost" onClick={() => setConfirmUnsave(false)}>
                Keep it
              </Button>
            </>
          ) : (
            <>
              <span className="text-zinc-600 dark:text-zinc-300">In Saved images — kept for future videos.</span>
              <Button variant="ghost" disabled={busy} onClick={() => setConfirmUnsave(true)}>
                Remove from saved
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
