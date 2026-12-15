"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, RefreshCw, Trash2 } from "lucide-react";
import { Button, NotConnected, ProgressBar, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { startUpload } from "@/lib/upload-client";
import type { PackView, ThumbView } from "@/lib/upload-pack";
import { BROWSE_WIDTH, MADE_WITH, THUMB_H, THUMB_MAX_BYTES, THUMB_W, WORDS_MAX, bytesLine, countWords, nearPairs, sizeLine, thumbExt, wordsWarning, type MadeWith } from "@/lib/upload/thumbs";
import type { Slot } from "@/lib/upload/titles";
import { addThumbnailAction, prepareThumbUploadAction, removeThumbnailAction, setPackTickAction, updateThumbnailAction } from "@/app/(app)/projects/[id]/upload-actions";
import { Problems } from "./pack-ui";

const SLOT_LABEL: Record<Slot, string> = { A: "A (main)", B: "B (test)", C: "C (test)" };

/** Width and height read in the browser before anything is uploaded (the server and the worker check again). */
function measure(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve(null);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

function SlotCard({ t, projectId, readOnly, workerOn }: { t: ThumbView; projectId: string; readOnly: boolean; workerOn: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<number | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [madeWith, setMadeWith] = useState<MadeWith>(t.madeWith);
  const [drag, setDrag] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file || readOnly) return;
    setRefused(null);
    if (!thumbExt(file.name)) return setRefused("Upload a JPG or PNG picture.");
    if (file.size > THUMB_MAX_BYTES) return setRefused(`Too big for YouTube (${(file.size / (1024 * 1024)).toFixed(1)} MB). Save it as JPG and upload again.`);
    const size = await measure(file);
    if (!size) return setRefused("This picture could not be read. Save it again as JPG or PNG.");
    if (size.width !== THUMB_W || size.height !== THUMB_H) return setRefused(`${size.width} × ${size.height} — must be exactly ${THUMB_W} × ${THUMB_H}. This one was not uploaded.`);
    const spot = await prepareThumbUploadAction(projectId, t.slot, file.name, file.size);
    if (!spot.ok || !spot.data) return toast(spot.ok ? "Could not get the upload ready." : spot.error, "error");
    const target = spot.data;
    setBusy(0);
    startUpload(file, target, {
      onProgress: (sent, total) => setBusy(total ? Math.round((sent / total) * 100) : 0),
      onError: (msg) => {
        setBusy(null);
        toast(msg, "error");
      },
      onSuccess: () =>
        start(async () => {
          const r = await addThumbnailAction(projectId, { slot: t.slot, path: target.path, bytes: file.size, fileName: file.name, madeWith, width: size.width, height: size.height });
          setBusy(null);
          if (!r.ok) return toast(r.error, "error");
          if (r.data?.problem) setRefused(r.data.problem);
          else toast(r.message ?? "Thumbnail added.");
          router.refresh();
        }),
    });
  };

  const size = sizeLine(t);
  const bytes = bytesLine(t.bytes);
  const has = Boolean(t.id);
  const soon = t.countdown ? /Deleted in (\d+) min$|Deleted in [0-2] h/.test(t.countdown) : false;

  return (
    <div className="min-w-0 space-y-2" data-testid={`thumb-slot-${t.slot}`}>
      <p className="text-sm font-semibold">{SLOT_LABEL[t.slot]}</p>
      {has && !t.gone && t.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={t.url} alt={`Thumbnail ${t.slot}`} className="aspect-video w-full rounded-lg border border-zinc-200 object-cover dark:border-zinc-800" data-testid={`thumb-img-${t.slot}`} />
      ) : (
        <label
          className={cn(
            "flex aspect-video w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-3 text-center text-sm",
            drag ? "border-indigo-500 bg-indigo-500/10" : "border-zinc-300 dark:border-zinc-700",
            readOnly ? "cursor-not-allowed opacity-60" : "",
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            void pick(e.dataTransfer.files?.[0]);
          }}
        >
          <ImageUp className="h-6 w-6 text-zinc-400" aria-hidden />
          <span>{t.gone ? "This thumbnail was deleted by the 10-day cleanup. Upload it again." : "Drop the thumbnail made in ChatGPT or Gemini"}</span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">JPG or PNG, 1280 × 720, up to 2 MB</span>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            disabled={readOnly || busy !== null}
            aria-label={`Thumbnail ${t.slot} file`}
            data-testid={`thumb-file-${t.slot}`}
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {busy !== null ? <ProgressBar value={busy} label={`Uploading thumbnail ${t.slot} — ${busy}%`} /> : null}
      {refused ? (
        <p className="text-sm font-medium text-accent" data-testid={`thumb-refused-${t.slot}`} role="alert">
          {refused}
        </p>
      ) : null}
      {has ? (
        <>
          <p className={cn("text-sm", size.ok ? "text-green-700 dark:text-green-400" : "font-medium text-accent")} data-testid={`thumb-size-${t.slot}`}>
            {size.text}
          </p>
          {bytes.text ? <p className={cn("text-xs", bytes.ok ? "text-zinc-500 dark:text-zinc-400" : "font-medium text-accent")}>{bytes.text}</p> : null}
          {t.countdown && !t.gone ? <p className={cn("text-xs", soon ? "text-amber-600" : "text-zinc-500 dark:text-zinc-400")}>{t.countdown}</p> : null}
          {t.job ? <JobProgress jobId={t.job.id} initial={t.job} onFinished={() => router.refresh()} /> : null}
          {!t.checked && !t.job && !workerOn && t.ok ? <p className="text-xs text-zinc-500 dark:text-zinc-400">Size read by the app. The picture comparison runs once the worker is connected.</p> : null}
          {t.byStudio ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-300" data-testid={`thumb-studio-${t.slot}`}>
              Made by the studio from the video&apos;s real photos. Upload your own to replace it.
            </p>
          ) : (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Made with</span>
              <select
                className={inputClass}
                value={madeWith}
                disabled={readOnly || pending}
                onChange={(e) => {
                  const v = e.target.value as MadeWith;
                  setMadeWith(v);
                  start(async () => {
                    const r = await updateThumbnailAction(projectId, t.slot, { madeWith: v });
                    if (!r.ok) toast(r.error, "error");
                  });
                }}
              >
                {Object.entries(MADE_WITH).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {readOnly ? null : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" className="w-full sm:w-auto" disabled={pending || busy !== null} onClick={() => input.current?.click()}>
                <RefreshCw className="h-4 w-4" aria-hidden /> Replace
              </Button>
              <Button
                size="sm"
                variant="danger"
                className="w-full sm:w-auto"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await removeThumbnailAction(projectId, t.slot);
                    if (!r.ok) return toast(r.error, "error");
                    setRefused(null);
                    router.refresh();
                  })
                }
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Remove
              </Button>
              <input
                ref={has && !t.gone && t.url ? input : undefined}
                type="file"
                accept="image/png,image/jpeg"
                className="sr-only"
                tabIndex={-1}
                aria-label={`Replace thumbnail ${t.slot}`}
                data-testid={`thumb-replace-${t.slot}`}
                onChange={(e) => {
                  void pick(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function WordsField({ t, projectId, readOnly }: { t: ThumbView; projectId: string; readOnly: boolean }) {
  const toast = useToast();
  const [words, setWords] = useState(t.words);
  const [pending, start] = useTransition();
  const n = countWords(words);
  const warn = wordsWarning(words);
  return (
    <label className="mt-2 block text-sm">
      <span className="mb-1 flex items-center justify-between gap-2 font-medium">
        Words on this thumbnail
        <span className={cn("text-xs tabular-nums", n > WORDS_MAX ? "text-amber-600" : "text-zinc-500 dark:text-zinc-400")}>{n} words</span>
      </span>
      <input
        className={inputClass}
        value={words}
        maxLength={200}
        disabled={readOnly || !t.id || pending}
        placeholder={t.id ? "Type the words exactly as they appear" : "Upload the thumbnail first"}
        data-testid={`thumb-words-${t.slot}`}
        onChange={(e) => setWords(e.target.value)}
        onBlur={() => {
          if (words === t.words || !t.id) return;
          start(async () => {
            const r = await updateThumbnailAction(projectId, t.slot, { words });
            if (!r.ok) toast(r.error, "error");
          });
        }}
      />
      {warn ? <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">{warn}</span> : null}
    </label>
  );
}

/** Three thumbnails side by side at YouTube's browse size (246 px wide), on a dark and a light strip. */
function BrowseRow({ thumbs, titles, channelName, projectId, readOnly }: { thumbs: ThumbView[]; titles: Record<Slot, string>; channelName: string; projectId: string; readOnly: boolean }) {
  const strip = (dark: boolean) => (
    <div className={cn("flex flex-wrap gap-4 rounded-lg p-3", dark ? "bg-[#0f0f0f] text-white" : "border border-zinc-200 bg-white text-zinc-900")} data-testid={dark ? "browse-dark" : "browse-light"}>
      {thumbs.map((t) => {
        const src = t.gone ? null : (t.previewUrl ?? t.url);
        return (
          <figure key={t.slot} className="shrink-0" style={{ width: BROWSE_WIDTH }}>
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={`Thumbnail ${t.slot} at browse size`} width={BROWSE_WIDTH} height={138} className="aspect-video w-full rounded-lg object-cover" />
            ) : (
              <div className={cn("flex aspect-video w-full items-center justify-center rounded-lg text-xs", dark ? "bg-zinc-800 text-zinc-400" : "bg-zinc-100 text-zinc-500")}>{t.slot} — no thumbnail</div>
            )}
            <figcaption className="mt-2">
              <p className="line-clamp-2 text-sm font-medium leading-5" style={{ fontFamily: "Roboto, Arial, sans-serif" }}>
                {titles[t.slot] || `Title ${t.slot}`}
              </p>
              <p className={cn("mt-0.5 text-xs", dark ? "text-zinc-400" : "text-zinc-600")} style={{ fontFamily: "Roboto, Arial, sans-serif" }}>
                {channelName}
              </p>
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
  return (
    <div className="space-y-3" data-testid="browse-row">
      <h3 className="text-sm font-semibold">At browse size ({BROWSE_WIDTH} px wide)</h3>
      {strip(true)}
      {strip(false)}
      <div className="grid gap-3 sm:grid-cols-3">
        {thumbs.map((t) => (
          <div key={t.slot}>
            <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">{t.slot}</p>
            <WordsField key={`${t.slot}-${t.id}-${t.words}`} t={t} projectId={projectId} readOnly={readOnly} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Upload pack → A. Thumbnails (step 8). Rule 13: the owner makes them; the app checks them and never makes one. */
export function ThumbnailsSection({ data, titles, readOnly, isOwner }: { data: PackView; titles: Record<Slot, string>; readOnly: boolean; isOwner: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [ticks, setTicks] = useState(data.ticks);
  const near = nearPairs(data.thumbs.filter((t) => t.id && !t.gone));
  const s = data.sections.thumbnails;
  const notes = data.thumbs.filter((t) => t.slot !== "A").some((t) => !t.id || !t.ok || t.gone) ? ["Add B and C for the A/B test."] : [];

  const tick = (which: "spelling" | "readable", on: boolean) => {
    setTicks((x) => ({ ...x, [which]: on }));
    start(async () => {
      const r = await setPackTickAction(data.projectId, which, on);
      if (!r.ok) {
        setTicks((x) => ({ ...x, [which]: !on }));
        return toast(r.error, "error");
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">Make the three thumbnails in ChatGPT (or Gemini), then drop them here. The app checks each is exactly 1280 × 720 and shows them at the size people see while browsing YouTube.</p>
      <div className="grid gap-4 sm:grid-cols-3">
        {data.thumbs.map((t) => (
          <SlotCard key={`${t.slot}-${t.id ?? "empty"}-${t.gone}`} t={t} projectId={data.projectId} readOnly={readOnly} workerOn={data.workerOn} />
        ))}
      </div>
      {!data.workerOn && data.thumbs.some((t) => t.id) ? <NotConnected isOwner={isOwner} what="Worker" /> : null}
      <BrowseRow thumbs={data.thumbs} titles={titles} channelName={data.channel.name} projectId={data.projectId} readOnly={readOnly} />
      <Problems items={[...near, ...notes]} tone="amber" testId="thumb-notes" />
      <div className="space-y-1">
        {(
          [
            ["spelling", "I checked the spelling on each thumbnail"],
            ["readable", "Each is readable at small size"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={ticks[k]} disabled={readOnly || pending} onChange={(e) => tick(k, e.target.checked)} data-testid={`pack-tick-${k}`} />
            {label}
          </label>
        ))}
      </div>
      {s.done ? <p className="text-sm text-green-700 dark:text-green-400">Thumbnails ready — step 8 is ticked.</p> : <Problems items={s.problems} testId="thumb-problems" />}
    </div>
  );
}
