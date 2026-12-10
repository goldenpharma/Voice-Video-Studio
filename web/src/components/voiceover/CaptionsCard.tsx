"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Film, Save } from "lucide-react";
import { Button, Card, CardHint, CardTitle, CostTag, NotConnected, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { isActive, type JobView } from "@/lib/jobs-core";
import {
  MAX_WORDS,
  MIN_WORDS,
  POP_MAX_WORDS,
  POSITIONS,
  SAMPLE_LINE,
  SIZES,
  STYLE_BLURB,
  chunkWords,
  sampleCss,
  wordsPerCaption,
  type CaptionOptions,
  type CaptionStyleRow,
} from "@/lib/captions-core";
import { captionDownloadAction, captionPreviewAction, captionPreviewUrlAction, saveCaptionChoiceAction } from "@/app/(app)/projects/[id]/captions-actions";

export type CaptionsData = {
  styles: CaptionStyleRow[];
  styleId: string;
  options: CaptionOptions;
  burn: boolean;
  ready: boolean;
  hasText: boolean;
  preview: JobView | null;
};

const POSITION_LABEL = { bottom: "Bottom", middle: "Middle", top: "Top" } as const;
const SIZE_LABEL = { S: "Small", M: "Medium", L: "Large" } as const;
const SAMPLE_WORDS = SAMPLE_LINE.split(" ");
const CARD_W = 320;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const m = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!m) return;
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** A looping sample of a style on the paper background (the real drawing is done by the worker). */
function StyleSample({ style, options }: { style: CaptionStyleRow; options: CaptionOptions }) {
  const reduced = useReducedMotion();
  const n = wordsPerCaption(style.config, options.maxWords);
  const cues = chunkWords(SAMPLE_WORDS, n);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => setTick((k) => k + 1), 380);
    return () => clearInterval(t);
  }, [reduced]);
  const perCue = Math.max(...cues.map((c) => c.length)) + 2;
  const cueIndex = reduced ? 0 : Math.floor(tick / perCue) % cues.length;
  const wordIndex = reduced ? cues[0]!.length - 1 : Math.min(tick % perCue, cues[cueIndex]!.length - 1);
  const cue = cues[cueIndex]!;
  const mode = style.config.mode ?? "line";
  const css = sampleCss(style.config, options.size, CARD_W);
  const place = options.position === "top" ? "items-start pt-[6%]" : options.position === "middle" ? "items-center" : "items-end pb-[7%]";
  return (
    <div className={cn("flex aspect-video w-full justify-center overflow-hidden rounded-lg px-[6%]", place)} style={{ background: "rgb(250,249,246)" }} aria-hidden>
      <span className="text-center" style={css}>
        {cue.map((w, k) => {
          const hidden = mode === "typewriter" && k > wordIndex;
          const lit = mode === "pop" && k === wordIndex && style.config.highlight;
          return (
            <span key={k} style={{ visibility: hidden ? "hidden" : "visible", color: lit ? style.config.highlight! : undefined }}>
              {w}
              {k < cue.length - 1 ? " " : ""}
            </span>
          );
        })}
      </span>
    </div>
  );
}

function saveBlob(text: string, name: string, type: string) {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Build tab → Captions: style, options, burn switch (off for long videos), SRT / text downloads and a 10-second preview. */
export function CaptionsCard({ projectId, fileStem, data, workerOn, isOwner, readOnly }: { projectId: string; fileStem: string; data: CaptionsData; workerOn: boolean; isOwner: boolean; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [styleId, setStyleId] = useState(data.styleId);
  const [options, setOptions] = useState<CaptionOptions>(data.options);
  const [burn, setBurn] = useState(data.burn);
  const [jobId, setJobId] = useState<string | null>(data.preview?.id ?? null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const style = data.styles.find((s) => s.id === styleId) ?? data.styles[0];
  const dirty = styleId !== data.styleId || burn !== data.burn || JSON.stringify(options) !== JSON.stringify(data.options);
  const isPop = style?.config.mode === "pop";

  const save = () =>
    start(async () => {
      const r = await saveCaptionChoiceAction(projectId, styleId, options, burn);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Saved.");
      router.refresh();
    });

  const preview = () =>
    start(async () => {
      setVideoUrl(null);
      const r = await captionPreviewAction(projectId, styleId, options);
      if (!r.ok || !r.data) return toast(r.ok ? "Could not start the preview." : r.error, "error");
      setJobId(r.data.jobId);
    });

  const openPreview = async (id: string) => {
    const r = await captionPreviewUrlAction(projectId, id);
    if (r.ok && r.data) setVideoUrl(r.data.url);
    else if (!r.ok) toast(r.error, "error");
  };

  const download = (kind: "srt" | "txt") =>
    start(async () => {
      const r = await captionDownloadAction(projectId, kind);
      if (!r.ok || !r.data) return toast(r.ok ? "Nothing to download yet." : r.error, "error");
      if (kind === "srt") saveBlob(r.data.text, `${fileStem}.srt`, "application/x-subrip;charset=utf-8");
      else saveBlob(r.data.text + "\n", `${fileStem}-captions.txt`, "text/plain;charset=utf-8");
    });

  const active = data.preview && isActive(data.preview.status) ? data.preview : null;

  return (
    <Card data-testid="captions-card">
      <CardTitle>Captions</CardTitle>
      <CardHint>YouTube subtitles go through Auto-sync with the clean transcript. These captions are for downloads, burned-in video and Shorts.</CardHint>

      {!data.ready ? (
        <p className="mt-3 rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-700" data-testid="captions-not-ready">
          Check the voiceover first.
        </p>
      ) : null}

      <fieldset className="mt-4" disabled={readOnly}>
        <legend className="mb-2 text-sm font-medium">Style</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {data.styles.map((s) => (
            <label
              key={s.id}
              className={cn(
                "block cursor-pointer rounded-xl border-2 p-2 transition-colors",
                s.id === styleId ? "border-indigo-600" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-700 dark:hover:border-zinc-600",
              )}
              data-testid={`caption-style-${s.slug}`}
            >
              <input type="radio" name="caption-style" className="sr-only" value={s.id} checked={s.id === styleId} onChange={() => setStyleId(s.id)} />
              <StyleSample style={s} options={options} />
              <span className="mt-2 block text-sm font-semibold">{s.name}</span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">{STYLE_BLURB[s.slug] ?? ""}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <fieldset disabled={readOnly}>
          <legend className="mb-1 text-sm font-medium">Position</legend>
          <div className="flex flex-wrap gap-1">
            {POSITIONS.map((p) => (
              <Button key={p} size="sm" className="min-h-11" variant={options.position === p ? "primary" : "secondary"} aria-pressed={options.position === p} onClick={() => setOptions((o) => ({ ...o, position: p }))}>
                {POSITION_LABEL[p]}
              </Button>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={readOnly}>
          <legend className="mb-1 text-sm font-medium">Size</legend>
          <div className="flex flex-wrap gap-1">
            {SIZES.map((z) => (
              <Button key={z} size="sm" className="min-h-11 min-w-11" variant={options.size === z ? "primary" : "secondary"} aria-pressed={options.size === z} aria-label={SIZE_LABEL[z]} onClick={() => setOptions((o) => ({ ...o, size: z }))}>
                {z}
              </Button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="caption-words" className="mb-1 block text-sm font-medium">
            Max words per caption: <span className="tabular-nums">{options.maxWords}</span>
          </label>
          <input
            id="caption-words"
            type="range"
            min={MIN_WORDS}
            max={MAX_WORDS}
            step={1}
            value={options.maxWords}
            disabled={readOnly}
            onChange={(e) => setOptions((o) => ({ ...o, maxWords: Number(e.target.value) }))}
            className="h-11 w-full accent-indigo-600"
          />
          {isPop && options.maxWords > POP_MAX_WORDS ? <p className="text-xs text-zinc-500 dark:text-zinc-400">Bold pop shows up to {POP_MAX_WORDS} words at a time.</p> : null}
        </div>
      </div>

      <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input type="checkbox" role="switch" className="h-5 w-5 accent-indigo-600" checked={burn} disabled={readOnly} onChange={(e) => setBurn(e.target.checked)} data-testid="burn-switch" />
        <span>
          Burn captions into the long video
          <span className="block text-xs text-zinc-500 dark:text-zinc-400">Off by default for long videos. Shorts turn it on later.</span>
        </span>
      </label>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {readOnly ? null : (
          <Button className="min-h-11" onClick={save} disabled={!dirty || pending} loading={pending && dirty}>
            <Save className="h-4 w-4" aria-hidden />
            Save caption choice
          </Button>
        )}
        <Button variant="secondary" className="min-h-11" disabled={!data.ready || pending} onClick={() => download("srt")}>
          <Download className="h-4 w-4" aria-hidden />
          Download SRT
        </Button>
        <Button variant="secondary" className="min-h-11" disabled={!data.hasText || pending} onClick={() => download("txt")}>
          <Download className="h-4 w-4" aria-hidden />
          Download plain text
        </Button>
        {readOnly ? null : (
          <span className="inline-flex flex-wrap items-center gap-2">
            <Button variant="secondary" className="min-h-11" disabled={!data.ready || !workerOn || pending || Boolean(active)} onClick={preview}>
              <Film className="h-4 w-4" aria-hidden />
              Preview 10 seconds
            </Button>
            <CostTag inr={0} free />
          </span>
        )}
      </div>
      {readOnly ? null : <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">Preview uses your current choice.</p>}
      {!workerOn && data.ready ? <NotConnected className="mt-3" isOwner={isOwner} what="Worker" /> : null}

      {jobId ? (
        <div className="mt-4">
          <JobProgress
            key={jobId}
            jobId={jobId}
            initial={data.preview?.id === jobId ? data.preview : null}
            onFinished={(j) => {
              if (j.status === "done") void openPreview(j.id);
            }}
            renderDone={(j) =>
              videoUrl ? (
                <video src={videoUrl} controls playsInline className="aspect-video w-full rounded-lg bg-black" data-testid="caption-preview-video" />
              ) : (
                <Button variant="secondary" className="min-h-11" onClick={() => openPreview(j.id)}>
                  Show the preview
                </Button>
              )
            }
          />
        </div>
      ) : null}
    </Card>
  );
}
