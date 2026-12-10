"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Crop as CropIcon, Film, Plus, Trash2, X } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, EmptyState, NotConnected, Pill, cn, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { UploadDrop } from "@/components/voiceover/UploadDrop";
import { formatDuration, formatExpiresIn } from "@/lib/format";
import { checkMediaFile } from "@/lib/assets-core";
import {
  COLOUR_HEX,
  COLOUR_NAMES,
  NO_RECORDINGS,
  PRIVATE_TICK,
  RECORDING_EXPIRED,
  SIDE_COLOURS,
  clockText,
  containedRect,
  cropProblem,
  parseClock,
  sectionProblem,
  snapBox,
  type CropBox,
  type SideColour,
} from "@/lib/recordings-core";
import type { RecordingsView, SideView } from "@/lib/recordings";
import { addUploadAction, prepareAssetUploadAction } from "@/app/(app)/projects/[id]/photos-actions";
import {
  addCropAction,
  addSectionAction,
  addThirdSideAction,
  attachRecordingAction,
  deleteCropAction,
  deleteSectionAction,
  removeThirdSideAction,
  saveSideAction,
} from "@/app/(app)/projects/[id]/recordings-actions";

/**
 * Project → Photos tab → Recordings (cards look, Phase 10): one card per side (A, B, optional C) with its name, colour,
 * screen recording, the sections marked on a scrubber and named close-ups. Scenes can only loop inside one section.
 */
export function RecordingsSection({ projectId, data, isOwner, workerOn, readOnly }: { projectId: string; data: RecordingsView; isOwner: boolean; workerOn: boolean; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const refresh = useCallback(() => router.refresh(), [router]);
  const anyUploaded = data.sides.some((s) => s.recording);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);

  return (
    <Card className="space-y-4" data-testid="recordings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle>Recordings</CardTitle>
          <CardHint>The screen recording of each side of the test, its name and colour, and the sections scenes may loop.</CardHint>
        </div>
        {!readOnly ? (
          data.hasThird ? (
            <Button variant="ghost" onClick={() => setConfirmRemove(true)}>
              <X className="h-4 w-4" aria-hidden /> Remove side C
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={async () => {
                const r = await addThirdSideAction(projectId);
                if (!r.ok) toast(r.error, "error");
                else refresh();
              }}
            >
              <Plus className="h-4 w-4" aria-hidden /> Add side C
            </Button>
          )
        ) : null}
      </div>
      <Dialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove side C?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRemove(false)}>
              Keep side C
            </Button>
            <Button
              variant="danger"
              loading={removing}
              onClick={async () => {
                setRemoving(true);
                try {
                  const r = await removeThirdSideAction(projectId);
                  if (!r.ok) toast(r.error, "error");
                  else {
                    setConfirmRemove(false);
                    refresh();
                  }
                } finally {
                  setRemoving(false);
                }
              }}
            >
              Remove side C
            </Button>
          </>
        }
      >
        <p className="text-sm">Remove side C and its sections and close-ups?</p>
      </Dialog>
      {!anyUploaded ? <EmptyState icon={<Film className="h-6 w-6" aria-hidden />} text={NO_RECORDINGS} /> : null}
      {!workerOn ? <NotConnected isOwner={isOwner} what="Worker" /> : null}
      <div className={cn("grid gap-4", data.sides.length === 3 ? "xl:grid-cols-3" : "lg:grid-cols-2")}>
        {data.sides.map((s) => (
          <SideCard key={s.slot} projectId={projectId} side={s} workerOn={workerOn} readOnly={readOnly} onChanged={refresh} />
        ))}
      </div>
    </Card>
  );
}

function SideCard({ projectId, side, workerOn, readOnly, onChanged }: { projectId: string; side: SideView; workerOn: boolean; readOnly: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(side.name);
  const [colour, setColour] = useState<SideColour>(side.colour);
  const [ticked, setTicked] = useState(false);
  const [time, setTime] = useState(0);
  const video = useRef<HTMLVideoElement | null>(null);
  const rec = side.recording;
  const expires = rec ? formatExpiresIn(rec.expiresAt) : null;
  const dirty = name !== side.name || colour !== side.colour;

  useEffect(() => {
    setName(side.name);
    setColour(side.colour);
  }, [side.name, side.colour]);

  const seek = (t: number) => {
    if (video.current) video.current.currentTime = t;
    setTime(t);
  };

  return (
    <section aria-label={`Side ${side.slot}`} className="min-w-0 space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex items-center gap-2">
        <span className="h-4 w-4 shrink-0 rounded-full" style={{ background: COLOUR_HEX[colour] }} aria-hidden />
        <h3 className="font-heading text-lg">Side {side.slot}</h3>
      </div>
      <form
        className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await saveSideAction(projectId, side.slot, { name, colour });
          if (!r.ok) toast(r.error, "error");
          else {
            toast(r.message ?? "Saved.");
            onChanged();
          }
        }}
      >
        <label className="block text-sm">
          <span>Name</span>
          <input className={cn(inputClass, "mt-1 uppercase")} value={name} maxLength={40} disabled={readOnly} placeholder="CLAUDE APP" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span>Colour</span>
          <select className={cn(inputClass, "mt-1")} value={colour} disabled={readOnly} onChange={(e) => setColour(e.target.value as SideColour)}>
            {SIDE_COLOURS.map((c) => (
              <option key={c} value={c}>
                {COLOUR_NAMES[c]}
              </option>
            ))}
          </select>
        </label>
        {!readOnly && (dirty || !side.saved) ? (
          <Button type="submit" variant="secondary" className="sm:col-span-2">
            Save side {side.slot}
          </Button>
        ) : null}
      </form>

      {rec ? (
        rec.fileGone ? (
          <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">{RECORDING_EXPIRED}</p>
        ) : rec.fetchState === "fetching" ? (
          rec.job ? <JobProgress jobId={rec.job.id} initial={rec.job} onFinished={() => onChanged()} /> : <p className="text-sm text-zinc-500">Checking the recording…</p>
        ) : rec.fetchState === "failed" ? (
          <p className="text-sm text-accent">{rec.failure?.what ?? "The recording could not be read."} {rec.failure?.try ?? "Upload it again."}</p>
        ) : (
          <div className="space-y-2">
            {side.videoUrl ? (
              <video
                ref={video}
                src={side.videoUrl}
                poster={rec.previewUrl ?? undefined}
                controls
                preload="metadata"
                crossOrigin="anonymous"
                playsInline
                className="aspect-video w-full rounded-lg bg-black"
                onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                onSeeked={(e) => setTime(e.currentTarget.currentTime)}
              />
            ) : rec.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={rec.previewUrl} alt={`Side ${side.slot} recording`} className="aspect-video w-full rounded-lg object-contain" />
            ) : null}
            <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
              {rec.durationSeconds ? <span>Length {formatDuration(rec.durationSeconds)}</span> : null}
              {rec.width && rec.height ? <span>{`${rec.width}×${rec.height}`}</span> : null}
              {expires ? <Pill tone={expires.soon ? "amber" : "grey"}>{expires.text}</Pill> : null}
              {rec.privacyChecked ? <Pill tone="green">Checked for private details</Pill> : null}
            </div>
          </div>
        )
      ) : null}

      {!readOnly && workerOn && (!rec || rec.fileGone || rec.fetchState === "failed") ? (
        <div className="space-y-2">
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 h-5 w-5" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
            <span>{PRIVATE_TICK}</span>
          </label>
          <UploadDrop
            label={rec ? "Upload the recording again" : "Upload recording"}
            hint="MP4, MOV or WebM, up to 2 GB."
            accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
            disabled={!ticked}
            check={(n, bytes) => {
              if (!ticked) return "Tick that you checked this recording for private details first.";
              const c = checkMediaFile(n, bytes);
              if (!c.ok) return c.error;
              return c.kind === "recording" ? null : "Sides take a screen recording, not a photo.";
            }}
            prepare={(n, bytes) => prepareAssetUploadAction(projectId, n, bytes)}
            finish={async (target, file) => {
              const up = await addUploadAction(projectId, null, "main", { path: target.path, bytes: file.size, fileName: file.name, realPerson: false });
              if (!up.ok || !up.data) {
                toast(up.ok ? "Upload the file again." : up.error, "error");
                return false;
              }
              const r = await attachRecordingAction(projectId, side.slot, up.data.assetId, ticked);
              if (!r.ok) {
                toast(r.error, "error");
                return false;
              }
              toast("Uploaded. Checking the recording now.");
              setTicked(false);
              onChanged();
              return true;
            }}
          />
        </div>
      ) : null}

      {rec && !rec.fileGone && rec.fetchState === "ready" ? (
        <>
          <Sections projectId={projectId} side={side} time={time} duration={rec.durationSeconds} readOnly={readOnly} onSeek={seek} onChanged={onChanged} />
          <Crops projectId={projectId} side={side} video={video} width={rec.width} height={rec.height} readOnly={readOnly} onChanged={onChanged} />
        </>
      ) : null}
    </section>
  );
}

/** Sections marked on the scrubber: play or drag the video, press "Start here" and "End here", name it. */
function Sections({ projectId, side, time, duration, readOnly, onSeek, onChanged }: { projectId: string; side: SideView; time: number; duration: number | null; readOnly: boolean; onSeek: (t: number) => void; onChanged: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [t0, setT0] = useState("");
  const [t1, setT1] = useState("");
  const [error, setError] = useState<string | null>(null);
  const total = Math.max(0.1, duration ?? 0);

  return (
    <div className="space-y-2">
      <h4 className="font-medium">Sections</h4>
      {duration ? (
        <div className="relative h-12 w-full rounded bg-zinc-200 dark:bg-zinc-800" aria-label="Sections on the recording">
          {side.sections.map((s) => (
            <button
              key={s.id}
              type="button"
              title={`${s.name} ${clockText(s.t0)}–${clockText(s.t1)}`}
              aria-label={`Go to ${s.name}`}
              onClick={() => onSeek(s.t0)}
              className="absolute top-0.5 h-11 min-w-11 rounded"
              style={{ left: `${(s.t0 / total) * 100}%`, width: `${Math.max(1, ((s.t1 - s.t0) / total) * 100)}%`, background: COLOUR_HEX[side.colour], opacity: 0.75 }}
            />
          ))}
          <span className="pointer-events-none absolute top-0 h-12 w-0.5 bg-accent" style={{ left: `${Math.min(100, (time / total) * 100)}%` }} aria-hidden />
        </div>
      ) : null}
      {side.sections.length ? (
        <ul className="space-y-1 text-sm">
          {side.sections.map((s) => (
            <li key={s.id} className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 dark:border-zinc-800">
              <button type="button" className="min-w-0 truncate text-left" onClick={() => onSeek(s.t0)}>
                <span className="font-medium">{s.name}</span> <span className="tabular-nums text-zinc-500">{`${clockText(s.t0)}–${clockText(s.t1)}`}</span>
              </button>
              {!readOnly ? (
                <Button
                  variant="ghost"
                  aria-label={`Remove section ${s.name}`}
                  onClick={async () => {
                    const r = await deleteSectionAction(projectId, s.id);
                    if (!r.ok) toast(r.error, "error");
                    else onChanged();
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">No sections yet. Scenes need at least one section to show this recording.</p>
      )}
      {!readOnly ? (
        <form
          className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]"
          onSubmit={async (e) => {
            e.preventDefault();
            const a = parseClock(t0);
            const b = parseClock(t1);
            const bad = sectionProblem({ name, t0: a, t1: b }, duration);
            setError(bad);
            if (bad || a === null || b === null) return;
            const r = await addSectionAction(projectId, side.slot, { name, t0: a, t1: b });
            if (!r.ok) setError(r.error);
            else {
              setName("");
              setT0("");
              setT1("");
              onChanged();
            }
          }}
        >
          <label className="block text-sm">
            <span>Section name</span>
            <input className={cn(inputClass, "mt-1")} value={name} maxLength={60} placeholder="Step 3 — gears" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span>Start</span>
            <input className={cn(inputClass, "mt-1 tabular-nums")} value={t0} placeholder="0:14" inputMode="decimal" onChange={(e) => setT0(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span>End</span>
            <input className={cn(inputClass, "mt-1 tabular-nums")} value={t1} placeholder="0:21.5" inputMode="decimal" onChange={(e) => setT1(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <Button type="button" variant="ghost" onClick={() => setT0(clockText(time))}>
              Start here ({clockText(time)})
            </Button>
            <Button type="button" variant="ghost" onClick={() => setT1(clockText(time))}>
              End here ({clockText(time)})
            </Button>
            <Button type="submit" variant="secondary">
              Mark section
            </Button>
          </div>
          {error ? <p className="text-sm text-accent sm:col-span-3">{error}</p> : null}
        </form>
      ) : null}
    </div>
  );
}

/** Crop helper: pause on a frame, a grid appears, drag a box, name the close-up (box saved in source pixels). */
function Crops({ projectId, side, video, width, height, readOnly, onChanged }: { projectId: string; side: SideView; video: React.RefObject<HTMLVideoElement | null>; width: number | null; height: number | null; readOnly: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [frame, setFrame] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const w = width ?? 1920;
  const h = height ?? 1080;
  // The frame is drawn letterboxed inside the 16:9 box; the pointer is measured against the drawn picture only.
  const drawn = containedRect(w, h);

  const grab = () => {
    const v = video.current;
    if (!v || !v.videoWidth) {
      setFrame(side.recording?.previewUrl ?? null);
      return;
    }
    v.pause();
    try {
      const c = document.createElement("canvas");
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext("2d")?.drawImage(v, 0, 0);
      setFrame(c.toDataURL("image/jpeg", 0.8));
    } catch {
      setFrame(side.recording?.previewUrl ?? null);
    }
  };

  const at = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const source: CropBox | null = drag ? snapBox({ x0: drag.x0 * w, y0: drag.y0 * h, x1: drag.x1 * w, y1: drag.y1 * h }, w, h) : null;

  return (
    <div className="space-y-2">
      <h4 className="font-medium">Close-ups</h4>
      {side.crops.length ? (
        <ul className="flex flex-wrap gap-2 text-sm">
          {side.crops.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center gap-1 rounded-lg border border-zinc-200 pl-3 dark:border-zinc-800">
              <CropIcon className="h-4 w-4" aria-hidden /> {c.name}
              {!readOnly ? (
                <Button
                  variant="ghost"
                  aria-label={`Remove close-up ${c.name}`}
                  onClick={async () => {
                    const r = await deleteCropAction(projectId, c.id);
                    if (!r.ok) toast(r.error, "error");
                    else onChanged();
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!readOnly ? (
        frame ? (
          <div className="space-y-2">
            <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
              <div
                ref={box}
                data-testid="crop-area"
                className="absolute touch-none select-none"
                style={{ left: `${drawn.left}%`, top: `${drawn.top}%`, width: `${drawn.width}%`, height: `${drawn.height}%` }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const p = at(e);
                  setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
                }}
                onPointerMove={(e) => {
                  if (!drag || !e.buttons) return;
                  const p = at(e);
                  setDrag({ ...drag, x1: p.x, y1: p.y });
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={frame} alt="Frame to crop" className="absolute inset-0 h-full w-full object-fill" draggable={false} />
                <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3" aria-hidden>
                  {Array.from({ length: 9 }, (_, k) => (
                    <span key={k} className="border border-white/30" />
                  ))}
                </div>
                {source ? (
                  <span
                    className="pointer-events-none absolute border-2 border-accent bg-accent/10"
                    style={{ left: `${(source.x0 / w) * 100}%`, top: `${(source.y0 / h) * 100}%`, width: `${((source.x1 - source.x0) / w) * 100}%`, height: `${((source.y1 - source.y0) / h) * 100}%` }}
                  />
                ) : null}
              </div>
            </div>
            <form
              className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
              onSubmit={async (e) => {
                e.preventDefault();
                const bad = cropProblem(name, source, w, h);
                setError(bad);
                if (bad || !source) return;
                const r = await addCropAction(projectId, side.slot, { name, box: source });
                if (!r.ok) setError(r.error);
                else {
                  setName("");
                  setDrag(null);
                  setFrame(null);
                  onChanged();
                }
              }}
            >
              <input className={inputClass} aria-label="Close-up name" value={name} maxLength={40} placeholder="anchor close-up" onChange={(e) => setName(e.target.value)} />
              <Button type="submit" variant="secondary">
                Save close-up
              </Button>
              <Button type="button" variant="ghost" onClick={() => (setFrame(null), setDrag(null))}>
                Cancel
              </Button>
              {error ? <p className="text-sm text-accent sm:col-span-3">{error}</p> : null}
            </form>
          </div>
        ) : (
          <Button variant="ghost" onClick={grab}>
            <CropIcon className="h-4 w-4" aria-hidden /> Make a close-up from this frame
          </Button>
        )
      ) : null}
    </div>
  );
}
