"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { ImageOff, Search, UserRound } from "lucide-react";
import { Button, Card, CardHint, CardTitle, CostTag, EmptyState, NotConnected, Pill, ProgressBar, cn, useToast, type PillTone } from "@/components/ui";
import { JobButton } from "@/components/jobs/JobButton";
import { JobProgress } from "@/components/jobs/JobProgress";
import { formatDuration, formatINR } from "@/lib/format";
import { SLOT_LABELS, SLOT_STATE_LABELS, topLine, type SlotState } from "@/lib/assets-core";
import type { PhotosView, PhotoSceneView } from "@/lib/assets";
import type { RecordingsView } from "@/lib/recordings";
import { RecordingsSection } from "./RecordingsSection";
import type { PhotoResult } from "@/lib/photo-search-core";
import { AssetCard, type AssetTarget } from "./AssetCard";
import { PhotoSearch } from "./PhotoSearch";
import { OtherWays } from "./OtherWays";
import { SavedPicker } from "./SavedPicker";
import { CreditsDrawer } from "./CreditsDrawer";
import { autoPickAction, ownerNeededAction, pickResultAction, syncAssetJobAction, pickOutcomeAction } from "@/app/(app)/projects/[id]/photos-actions";

const STATE_TONE: Record<SlotState, PillTone> = { to_find: "grey", picked: "green", auto_picked: "amber", rejected: "red", owner_needed: "indigo" };

function sceneDone(s: PhotoSceneView): boolean {
  return s.slots.every((x) => x.state === "picked" || x.state === "auto_picked");
}

function StatePills({ scene }: { scene: PhotoSceneView }) {
  return (
    <span className="flex flex-wrap gap-1">
      {scene.slots.map((x) => (
        <Pill key={x.slot} tone={STATE_TONE[x.state]}>
          {x.slot === "main" ? "" : `${SLOT_LABELS[x.slot]}: `}
          {SLOT_STATE_LABELS[x.state]}
        </Pill>
      ))}
    </span>
  );
}

/** Project → Photos tab (Phase 8): fill every "Needs photo" / "Needs recording" scene with a checked asset. */
export function PhotosTab({
  projectId,
  data,
  isOwner,
  workerOn,
  readOnly,
  recordings = null,
  initialScene,
}: {
  projectId: string;
  data: PhotosView;
  isOwner: boolean;
  workerOn: boolean;
  readOnly: boolean;
  /** Cards look only (Phase 10): the sides and their screen recordings. */
  recordings?: RecordingsView | null;
  /** Phase 12: "Add media" in the editor opens the Photos panel on its selected scene. */
  initialScene?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const firstOpen = data.scenes.find((s) => !sceneDone(s)) ?? data.scenes[0];
  const [selected, setSelected] = useState<string | null>((initialScene && data.scenes.some((s) => s.id === initialScene) ? initialScene : null) ?? firstOpen?.id ?? null);
  const [slotPick, setSlotPick] = useState<Record<string, "main" | "a" | "b">>({});
  const [using, setUsing] = useState<string | null>(null);
  /** The photo "Use" is fetching, and what happened to it (said on screen, not only in a toast). */
  const [useJob, setUseJob] = useState<{ jobId: string; assetId: string; sceneId: string } | null>(null);
  const [useNote, setUseNote] = useState<{ sceneId: string; ok: boolean; text: string } | null>(null);
  const [autoJobId, setAutoJobId] = useState<string | null>(data.autoJob?.id ?? null);
  const [starting, setStarting] = useState(false);
  const refresh = useCallback(() => router.refresh(), [router]);

  const scene = useMemo(() => data.scenes.find((s) => s.id === selected) ?? data.scenes[0] ?? null, [data.scenes, selected]);
  const slot = scene ? (slotPick[scene.id] ?? scene.slots[0]!.slot) : "main";
  const slotView = scene?.slots.find((x) => x.slot === slot) ?? null;
  const target: AssetTarget | null = scene ? { projectId, sceneId: scene.id, slot, need: scene.need, sceneKind: scene.kind, sceneIdx: scene.idx } : null;

  const recordingsCard = recordings ? <RecordingsSection projectId={projectId} data={recordings} isOwner={isOwner} workerOn={workerOn} readOnly={readOnly} /> : null;

  if (!data.ready) {
    return (
      <div className="space-y-4">
        {recordingsCard}
        <Card>
          <EmptyState icon={<ImageOff className="h-6 w-6" aria-hidden />} text={data.reason ?? "Plan the scenes first."} />
        </Card>
      </div>
    );
  }

  const pickResult = async (r: PhotoResult) => {
    if (!scene) return;
    setUsing(r.id);
    try {
      const res = await pickResultAction(projectId, scene.id, slot, r);
      if (!res.ok) toast(res.error, "error");
      else {
        setUseNote(null);
        if (res.data) setUseJob({ jobId: res.data.jobId, assetId: res.data.assetId, sceneId: scene.id });
        toast("Fetching the photo and checking its size and sharpness. It goes on the scene when it passes.");
      }
      refresh();
    } finally {
      setUsing(null);
    }
  };

  const tried = scene ? scene.tried.filter((a) => (slotView?.asset?.id ?? null) !== a.id) : [];

  return (
    <div className="space-y-4">
      {recordingsCard}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>Photos</CardTitle>
            <CardHint>Real photos and screen recordings for every scene that needs one. Each photo is checked for size and sharpness, and its credit is saved.</CardHint>
          </div>
          {data.scenes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <CreditsDrawer rows={data.credits} readOnly={readOnly} onChanged={refresh} />
              {!readOnly ? (
                <JobButton
                  connected={workerOn}
                  isOwner={isOwner}
                  disabled={starting || data.done === data.total}
                  onClick={async () => {
                    setStarting(true);
                    try {
                      const r = await autoPickAction(projectId);
                      if (!r.ok) toast(r.error, "error");
                      else {
                        if (r.data) setAutoJobId(r.data.jobId);
                        toast(r.message ?? "Finding photos.");
                      }
                    } finally {
                      setStarting(false);
                    }
                  }}
                >
                  <Search className="h-4 w-4" aria-hidden /> Find photos for all
                </JobButton>
              ) : null}
              {workerOn && !readOnly ? data.photoCheck ? <CostTag inr={data.photoCheck.typicalInr} /> : <CostTag inr={0} free /> : null}
            </div>
          ) : null}
        </div>
        {autoJobId ? (
          <JobProgress
            key={autoJobId}
            jobId={autoJobId}
            initial={data.autoJob?.id === autoJobId ? data.autoJob : null}
            onFinished={async (job) => {
              if (job.status === "done") await syncAssetJobAction(projectId, job.id);
              refresh();
            }}
            renderDone={() => <p className="text-sm">Done. Picked photos are marked “Picked — please check”. Scenes with nothing that passed stay “To find”.</p>}
          />
        ) : null}
        {workerOn && !readOnly && data.photoCheck ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400" data-testid="photo-check-line">
            Gemini looks at each photo before it is picked: the right product, no real person, no watermark. About {formatINR(data.photoCheck.typicalInr)} for {data.photoCheck.slots} slot{data.photoCheck.slots === 1 ? "" : "s"}; at most {formatINR(data.photoCheck.maxInr)} is set aside and only what is used is charged.
          </p>
        ) : null}
        {data.geminiSkipped ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm break-words text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="gemini-skipped">
            {data.geminiSkipped}
          </p>
        ) : null}
        <ProgressBar value={data.done} max={Math.max(1, data.total)} label={topLine(data.total, data.done)} tone={data.total > 0 && data.done === data.total ? "green" : "indigo"} />
      </Card>

      {data.scenes.length === 0 ? (
        <Card>
          <EmptyState icon={<ImageOff className="h-6 w-6" aria-hidden />} text="No scene in the plan needs a photo or a recording. Nothing to do here." />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
          {/* Phone: the scene list is a dropdown at the top. */}
          <label className="block lg:hidden">
            <span className="text-sm font-medium">Scene</span>
            <select
              className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-700 dark:bg-zinc-900"
              value={scene?.id ?? ""}
              onChange={(e) => setSelected(e.target.value)}
            >
              {data.scenes.map((s) => (
                <option key={s.id} value={s.id}>
                  {`Scene ${s.idx} · ${formatDuration(s.t0)} · ${s.slots.map((x) => SLOT_STATE_LABELS[x.state]).join(" / ")}`}
                </option>
              ))}
            </select>
          </label>
          <nav aria-label="Scenes that need media" className="hidden lg:block">
            <ul className="max-h-[75vh] space-y-2 overflow-y-auto pr-1">
              {data.scenes.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(s.id)}
                    aria-current={scene?.id === s.id ? "true" : undefined}
                    className={cn(
                      "w-full rounded-xl border p-3 text-left text-sm",
                      scene?.id === s.id ? "border-indigo-600 bg-indigo-600/5" : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium">Scene {s.idx}</span>
                      <span className="tabular-nums text-xs text-zinc-500 dark:text-zinc-400">{formatDuration(s.t0)}</span>
                    </span>
                    <span className="mt-1 line-clamp-2 block break-words text-zinc-700 dark:text-zinc-300">{s.line}</span>
                    <span className="mt-1 block truncate text-xs text-zinc-500 dark:text-zinc-400">{s.need === "recording" ? "Needs a screen recording" : s.slots.map((x) => x.words).join(" · ")}</span>
                    <span className="mt-2 block">
                      <StatePills scene={s} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          {scene && target && slotView ? (
            <section aria-label={`Scene ${scene.idx}`} className="min-w-0 space-y-4">
              <Card className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-heading text-xl">Scene {scene.idx}</h2>
                  <span className="text-sm tabular-nums text-zinc-500 dark:text-zinc-400">
                    {formatDuration(scene.t0)}–{formatDuration(scene.t1)}
                  </span>
                  <StatePills scene={scene} />
                </div>
                <p className="text-sm break-words">“{scene.line}”</p>
                {scene.slots.length > 1 ? (
                  <div role="tablist" aria-label="Which photo" className="flex gap-2">
                    {scene.slots.map((x) => (
                      <button
                        key={x.slot}
                        type="button"
                        role="tab"
                        aria-selected={slot === x.slot}
                        onClick={() => setSlotPick((p) => ({ ...p, [scene.id]: x.slot }))}
                        className={cn("min-h-11 rounded-lg border px-3 text-sm", slot === x.slot ? "border-indigo-600 bg-indigo-600/10 font-medium" : "border-zinc-300 dark:border-zinc-700")}
                      >
                        {SLOT_LABELS[x.slot]} photo
                      </button>
                    ))}
                  </div>
                ) : null}
                {slotView.asset ? (
                  <AssetCard key={slotView.asset.id} asset={slotView.asset} target={target} attached workerOn={workerOn} isOwner={isOwner} readOnly={readOnly} onChanged={refresh} />
                ) : null}
                {(slotView.state === "to_find" || slotView.state === "auto_picked") && slotView.why ? <p className="rounded-lg bg-amber-50 p-3 text-sm break-words text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{slotView.why}</p> : null}
                {slotView.state === "owner_needed" ? (
                  <p className="flex items-center gap-2 text-sm text-indigo-700 dark:text-indigo-300">
                    <UserRound className="h-4 w-4" aria-hidden /> The owner will supply this photo.
                  </p>
                ) : null}
              </Card>

              {scene.need === "photo" && !readOnly ? (
                <Card className="space-y-3">
                  <h3 className="font-heading text-lg">Find a photo</h3>
                  {!workerOn ? <NotConnected isOwner={isOwner} what="Worker" /> : null}
                  {useJob && useJob.sceneId === scene.id ? (
                    <JobProgress
                      key={useJob.jobId}
                      jobId={useJob.jobId}
                      onFinished={async (job) => {
                        const pick = useJob;
                        setUseJob(null);
                        if (job.status === "done") {
                          const r = await pickOutcomeAction(projectId, pick.jobId, pick.assetId);
                          if (!r.ok) toast(r.error, "error");
                          else if (r.data) {
                            const ok = r.data.state === "attached";
                            setUseNote({ sceneId: pick.sceneId, ok, text: r.data.message });
                            toast(r.data.message, ok ? undefined : "error");
                          }
                        }
                        refresh();
                      }}
                    />
                  ) : null}
                  {useNote && useNote.sceneId === scene.id ? (
                    <p
                      role="status"
                      className={cn(
                        "rounded-lg p-3 text-sm break-words",
                        useNote.ok ? "bg-green-50 text-green-900 dark:bg-green-950/40 dark:text-green-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
                      )}
                    >
                      {useNote.text}
                    </p>
                  ) : null}
                  <PhotoSearch key={`${scene.id}-${slot}`} initialWords={slotView.words} canUse={workerOn} usingId={using} onUse={(r) => void pickResult(r)} />
                </Card>
              ) : null}

              {scene.need === "photo" && !readOnly && target ? (
                <Card className="space-y-3">
                  <h3 className="font-heading text-lg">Saved images</h3>
                  <p className="text-sm text-zinc-500 dark:text-zinc-400">Photos your team saved for use in many videos.</p>
                  <SavedPicker key={`${scene.id}-${slot}`} target={target} workerOn={workerOn} isOwner={isOwner} onChanged={refresh} />
                </Card>
              ) : null}

              {!readOnly ? (
                <Card>
                  <OtherWays key={`${scene.id}-${slot}`} projectId={projectId} sceneId={scene.id} slot={slot} need={scene.need} isOwner={isOwner} workerOn={workerOn} onDone={refresh} />
                </Card>
              ) : null}

              {!readOnly && !slotView.asset ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      const r = await ownerNeededAction(projectId, scene.id, slot, slotView.state !== "owner_needed");
                      if (!r.ok) toast(r.error, "error");
                      else refresh();
                    }}
                  >
                    <UserRound className="h-4 w-4" aria-hidden />
                    {slotView.state === "owner_needed" ? "Find it here instead" : "Ask the owner for this photo"}
                  </Button>
                </div>
              ) : null}

              {tried.length ? (
                <Card className="space-y-3">
                  <h3 className="font-heading text-lg">Photos tried for this scene</h3>
                  {!readOnly ? <p className="text-sm text-zinc-500 dark:text-zinc-400">These are not on the scene. To use one, press “Attach to scene” on it.</p> : null}
                  <div className="grid gap-3 xl:grid-cols-2">
                    {tried
                      .filter((a) => (a.kind === "recording") === (scene.need === "recording"))
                      .map((a) => (
                        <AssetCard key={a.id} asset={a} target={target} attached={false} workerOn={workerOn} isOwner={isOwner} readOnly={readOnly} onChanged={refresh} />
                      ))}
                  </div>
                </Card>
              ) : null}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
