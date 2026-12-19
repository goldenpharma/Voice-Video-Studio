"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookmarkCheck, BookmarkPlus, FileX2, ImageOff, RotateCw } from "lucide-react";
import { Button, Card, Dialog, EmptyState, Pill, cn, inputClass, useToast } from "@/components/ui";
import { JobButton } from "@/components/jobs/JobButton";
import { JobProgress } from "@/components/jobs/JobProgress";
import { formatDate, formatExpiresIn } from "@/lib/format";
import { ASSET_KINDS, KIND_NAMES, SLOT_LABELS, defaultTreatment, type AssetKind, type Slot } from "@/lib/assets-core";
import type { LibraryFilter, LibraryItem, SceneTarget } from "@/lib/assets";
import { attachAssetAction, fetchAgainAction, mediaTargetsAction, saveImageAction, unsaveImageAction } from "@/app/(app)/projects/[id]/photos-actions";
import { OtherWays } from "./OtherWays";

/** Photos & media (/assets): everything collected across videos, with filters, uploads and "Use in a project". */
export function MediaLibrary({
  items,
  projects,
  filter,
  isOwner,
  workerOn,
  savedCount = 0,
  savedLimit = 500,
}: {
  items: LibraryItem[];
  projects: { id: string; title: string }[];
  filter: LibraryFilter;
  isOwner: boolean;
  workerOn: boolean;
  savedCount?: number;
  savedLimit?: number;
}) {
  const router = useRouter();
  const refresh = useCallback(() => router.refresh(), [router]);
  const [using, setUsing] = useState<LibraryItem | null>(null);
  const filtered = Boolean(filter.projectId || filter.kind || filter.file || filter.saved);

  const go = (patch: Partial<LibraryFilter>) => {
    const next = { ...filter, ...patch };
    const p = new URLSearchParams();
    if (next.projectId) p.set("project", next.projectId);
    if (next.kind) p.set("kind", next.kind);
    if (next.file) p.set("file", next.file);
    if (next.saved) p.set("saved", "1");
    const qs = p.toString();
    router.push(qs ? `/assets?${qs}` : "/assets");
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
        <Button variant={filter.saved ? "ghost" : "secondary"} aria-pressed={!filter.saved} onClick={() => go({ saved: false })}>
          Everything
        </Button>
        <Button variant={filter.saved ? "secondary" : "ghost"} aria-pressed={Boolean(filter.saved)} onClick={() => go({ saved: true, file: null })}>
          <BookmarkCheck className="h-4 w-4" aria-hidden /> Saved images ({savedCount})
        </Button>
      </div>
      {filter.saved ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Photos kept for future videos: {savedCount} of {savedLimit}. These are not deleted by the 10-day cleanup. To use one, open a video’s Photos tab and press “Pick from Saved images”, or press “Use in a project” here.
        </p>
      ) : null}
      <Card className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="font-medium">Video</span>
            <select className={cn(inputClass, "mt-1")} value={filter.projectId ?? ""} onChange={(e) => go({ projectId: e.target.value || null })}>
              <option value="">All videos</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">Kind</span>
            <select className={cn(inputClass, "mt-1")} value={filter.kind ?? ""} onChange={(e) => go({ kind: (e.target.value || null) as AssetKind | null })}>
              <option value="">All kinds</option>
              {ASSET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_NAMES[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">File</span>
            <select className={cn(inputClass, "mt-1")} value={filter.file ?? ""} onChange={(e) => go({ file: (e.target.value || null) as LibraryFilter["file"] })}>
              <option value="">Still here or deleted</option>
              <option value="here">File still here</option>
              <option value="deleted">File deleted (record kept)</option>
            </select>
          </label>
        </div>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Files are deleted 10 days after they are made. The record (title, credit, licence, numbers) is kept.</p>
      </Card>

      <Card>
        <OtherWays projectId={null} sceneId={null} slot="main" need={null} isOwner={isOwner} workerOn={workerOn} onDone={refresh} library />
      </Card>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ImageOff className="h-6 w-6" aria-hidden />}
            text={filter.saved ? "No saved photos yet. Press “Save for future videos” on a photo to keep it here." : filtered ? "Nothing matches these filters." : "No photos yet. Open a video's Photos tab to start."}
          />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Photos and media">
          {items.map((it) => (
            <li key={it.id}>
              <LibraryCard item={it} isOwner={isOwner} workerOn={workerOn} onUse={() => setUsing(it)} onChanged={refresh} />
            </li>
          ))}
        </ul>
      )}

      {using ? <UseInProject item={using} projects={projects} onClose={() => setUsing(null)} onDone={refresh} /> : null}
    </div>
  );
}

function LibraryCard({ item, isOwner, workerOn, onUse, onChanged }: { item: LibraryItem; isOwner: boolean; workerOn: boolean; onUse: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const usable = item.fetchState === "ready" && !item.fileGone && item.gate !== "reject" && (item.kind === "photo" || item.kind === "recording");
  const expires = formatExpiresIn(item.expiresAt);

  const [confirmUnsave, setConfirmUnsave] = useState(false);
  const save = async (on: boolean) => {
    setBusy(true);
    try {
      const r = on ? await saveImageAction(item.id) : await unsaveImageAction(item.id);
      if (!r.ok) toast(r.error, "error");
      else if (r.message) toast(r.message);
      setConfirmUnsave(false);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const again = async () => {
    setBusy(true);
    try {
      const r = await fetchAgainAction(item.id);
      if (!r.ok) toast(r.error, "error");
      else toast("Fetching the photo again.");
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex h-full flex-col gap-2 p-3">
      <div className="aspect-video overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-800">
        {item.fetchState === "ready" && !item.fileGone && item.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.previewUrl} alt={item.title} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center text-sm text-zinc-500 dark:text-zinc-400">
            <FileX2 className="h-5 w-5" aria-hidden />
            {item.fetchState === "fetching" ? "Checking…" : item.fetchState === "failed" ? "Could not fetch" : "File deleted — record kept"}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Pill tone="grey">{KIND_NAMES[item.kind]}</Pill>
        {item.gate === "reject" ? <Pill tone="red">Too blurry</Pill> : item.gate === "small_only" ? <Pill tone="amber">Use smaller</Pill> : null}
        {item.autoPicked ? <Pill tone="amber">Picked — please check</Pill> : null}
        {item.saved ? (
          <Pill tone="indigo">
            <BookmarkCheck className="h-3.5 w-3.5" aria-hidden /> Saved
          </Pill>
        ) : null}
      </div>
      <p className="font-medium break-words">{item.title}</p>
      <p className="text-sm break-words text-zinc-600 dark:text-zinc-300">{item.creditLine || <span className="text-accent">Add a credit line</span>}</p>
      {item.lines.length ? (
        <ul className="space-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          {item.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {item.projectTitle ? `${item.projectTitle} · ` : ""}Added {formatDate(item.createdAt)}
        {expires && !item.fileGone ? (
          <>
            {" · "}
            <span className={expires.soon ? "text-amber-600 dark:text-amber-400" : undefined}>{expires.text}</span>
          </>
        ) : null}
      </p>
      {item.usedIn.length ? (
        <p className="text-xs">
          Used in:{" "}
          {item.usedIn.map((u, i) => (
            <span key={`${u.projectId}-${u.sceneIdx}`}>
              {i ? ", " : ""}
              <Link href={`/projects/${u.projectId}?tab=photos`} className="inline-flex min-h-11 items-center text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
                {u.projectTitle}, scene {u.sceneIdx}
              </Link>
            </span>
          ))}
        </p>
      ) : (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Not used in a scene yet.</p>
      )}
      {item.fetchState === "fetching" && item.job ? <JobProgress jobId={item.job.id} initial={item.job} onFinished={() => onChanged()} /> : null}
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {usable ? (
          <Button variant="secondary" onClick={onUse}>
            Use in a project
          </Button>
        ) : null}
        {item.canFetchAgain ? (
          <JobButton connected={workerOn} isOwner={isOwner} variant="secondary" disabled={busy} onClick={() => void again()}>
            <RotateCw className="h-4 w-4" aria-hidden /> Fetch again
          </JobButton>
        ) : null}
        {item.kind === "photo" && usable && !item.saved ? (
          <Button variant="ghost" disabled={busy} onClick={() => void save(true)}>
            <BookmarkPlus className="h-4 w-4" aria-hidden /> Save for future videos
          </Button>
        ) : null}
        {item.saved && !confirmUnsave ? (
          <Button variant="ghost" disabled={busy} onClick={() => setConfirmUnsave(true)}>
            Remove from saved
          </Button>
        ) : null}
      </div>
      {item.saved && confirmUnsave ? (
        <div className="space-y-2 rounded-lg bg-zinc-100 p-3 text-sm dark:bg-zinc-800/60">
          <p>Remove it from Saved images? Its file is deleted in 10 days, also from videos that still use it.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void save(false)}>
              Yes, remove
            </Button>
            <Button variant="ghost" onClick={() => setConfirmUnsave(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function UseInProject({ item, projects, onClose, onDone }: { item: LibraryItem; projects: { id: string; title: string }[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [projectId, setProjectId] = useState(item.projectId && projects.some((p) => p.id === item.projectId) ? item.projectId : "");
  const [targets, setTargets] = useState<SceneTarget[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
  const [credit, setCredit] = useState(item.creditLine);
  const [privacy, setPrivacy] = useState(item.privacyChecked);
  const [busy, setBusy] = useState(false);
  const kindNeed = item.kind === "recording" ? "recording" : "photo";

  const apply = useCallback(
    (r: Awaited<ReturnType<typeof mediaTargetsAction>>) => {
      if (!r.ok) setLoadError(r.error);
      else setTargets((r.data ?? []).filter((t) => t.need === kindNeed));
    },
    [kindNeed],
  );

  // The asset's own video is read when the dialog opens; a later pick wins over an earlier answer.
  const first = useRef(projectId);
  useEffect(() => {
    let alive = true;
    const id = first.current;
    if (id) void mediaTargetsAction(id).then((r) => alive && first.current === id && apply(r));
    return () => {
      alive = false;
    };
  }, [apply]);

  const pick = async (id: string) => {
    first.current = id;
    setProjectId(id);
    setTargets(null);
    setLoadError(null);
    setChoice("");
    if (!id) return;
    const r = await mediaTargetsAction(id);
    if (first.current === id) apply(r);
  };

  const [sceneId, slot] = choice ? (choice.split("|") as [string, Slot]) : ["", "main" as Slot];
  const scene = targets?.find((t) => t.sceneId === sceneId) ?? null;
  const needsPrivacy = item.source === "upload" && !item.privacyChecked;

  const attach = async () => {
    if (!projectId || !scene) return;
    setBusy(true);
    try {
      const treatment = item.kind === "photo" ? (item.treatment ?? defaultTreatment(item, scene.kind)) : null;
      const r = await attachAssetAction(projectId, scene.sceneId, slot, item.id, { treatment, creditLine: credit, privacyChecked: privacy });
      if (!r.ok) toast(r.error, "error");
      else {
        toast(r.message ?? "Attached.");
        onDone();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Use in a project"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !scene || !credit.trim() || (needsPrivacy && !privacy)} onClick={() => void attach()}>
            Attach to scene
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm break-words">{item.title}</p>
        <label className="block text-sm">
          <span className="font-medium">Video</span>
          <select className={cn(inputClass, "mt-1")} value={projectId} onChange={(e) => void pick(e.target.value)}>
            <option value="">Choose a video…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        {loadError ? <p className="text-sm text-accent">{loadError}</p> : null}
        {projectId && !targets && !loadError ? <p className="text-sm text-zinc-500">Reading the scenes…</p> : null}
        {targets && targets.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No scene in this video takes a {item.kind === "recording" ? "recording" : "photo"}.</p>
        ) : null}
        {targets && targets.length > 0 ? (
          <label className="block text-sm">
            <span className="font-medium">Scene</span>
            <select className={cn(inputClass, "mt-1")} value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Choose a scene…</option>
              {targets.flatMap((t) =>
                t.slots.map((s) => (
                  <option key={`${t.sceneId}|${s.slot}`} value={`${t.sceneId}|${s.slot}`}>
                    Scene {t.idx}
                    {s.slot !== "main" ? ` (${SLOT_LABELS[s.slot]})` : ""} — {t.description.slice(0, 60)}
                    {s.filled ? " · has a photo (replaces it)" : ""}
                  </option>
                )),
              )}
            </select>
          </label>
        ) : null}
        <label className="block text-sm">
          <span className="font-medium">Credit line</span>
          <input className={cn(inputClass, "mt-1")} value={credit} maxLength={500} onChange={(e) => setCredit(e.target.value)} />
        </label>
        {needsPrivacy ? (
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 h-5 w-5" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
            <span>I checked this for private details (phone numbers, prices, addresses)</span>
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
