"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw, Smartphone } from "lucide-react";
import { Button, Card, cn, useToast } from "@/components/ui";
import { fetchJob } from "@/components/jobs/api";
import { usePoll } from "@/components/jobs/usePoll";
import { saveLookAction, startStillAction, stillUrlAction } from "@/app/(app)/shorts/actions";
import { fitBackgroundLabel, type CaptionSize, type Framing, type LookOptions } from "@/lib/shorts-core";
import { clock } from "@/lib/render-core";
import type { ShortCardData } from "@/lib/shorts";

type Preview = { state: "idle" } | { state: "drawing"; jobId: string } | { state: "ready"; url: string } | { state: "failed"; line: string };

const SIZES: { value: CaptionSize; label: string }[] = [
  { value: "S", label: "Small" },
  { value: "M", label: "Medium" },
  { value: "L", label: "Large" },
];

/** The Look: Fit or Fill, caption style and size, channel name; a 9:16 still of one moment follows the choices. */
export function LookPanel({
  sourceId,
  initial,
  styles,
  sourceLook,
  moments,
  canPreview,
  disabled,
  onSaved,
}: {
  sourceId: string;
  initial: LookOptions;
  styles: { id: string; name: string; slug: string }[];
  sourceLook: string;
  moments: ShortCardData[];
  canPreview: boolean;
  disabled: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [look, setLook] = useState<LookOptions>(initial);
  const firstPick = moments.find((m) => m.selected) ?? moments[0] ?? null;
  const [momentId, setMomentId] = useState<string | null>(firstPick?.id ?? null);
  const moment = moments.find((m) => m.id === momentId) ?? firstPick;
  const [preview, setPreview] = useState<Preview>({ state: "idle" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const momentKey = moment ? `${moment.id}:${moment.t0}:${moment.t1}:${moment.focus}:${moment.followAction}` : "";

  const draw = async (l: LookOptions) => {
    if (!moment || !canPreview) return;
    const r = await startStillAction(moment.id, l);
    if (!r.ok || !r.data) {
      setPreview({
        state: "failed",
        line: r.ok ? "Could not draw the preview." : r.error,
      });
      return;
    }
    setPreview({ state: "drawing", jobId: r.data.jobId });
  };

  // The still follows the choices (and the moment's edges and focus), a second after the last change.
  useEffect(() => {
    if (!moment || !canPreview) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void draw(look), 1000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, momentKey, canPreview]);

  usePoll(
    async () => {
      if (preview.state !== "drawing") return;
      const j = await fetchJob(preview.jobId);
      if (!j || j.status === "queued" || j.status === "running") return;
      if (j.status !== "done") {
        setPreview({
          state: "failed",
          line: j.errorWhat ?? "Could not draw the preview.",
        });
        return;
      }
      const u = await stillUrlAction(preview.jobId);
      setPreview(u.ok && u.data?.url ? { state: "ready", url: u.data.url } : { state: "failed", line: "Could not draw the preview." });
    },
    1500,
    preview.state === "drawing",
  );

  const change = async (patch: Partial<LookOptions>) => {
    const next = { ...look, ...patch };
    setLook(next);
    const r = await saveLookAction(sourceId, next);
    if (!r.ok) toast(r.error, "error");
    else onSaved();
  };

  return (
    <div className="space-y-4" data-testid="look-panel">
      <fieldset>
        <legend className="text-sm font-medium">Framing</legend>
        <div className="mt-2 grid gap-2">
          {(["fit", "fill"] as Framing[]).map((f) => (
            <label
              key={f}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm",
                look.framing === f ? "border-indigo-600 bg-indigo-600/5" : "border-zinc-200 dark:border-zinc-700",
              )}
            >
              <input type="radio" name="shorts-framing" className="mt-0.5" checked={look.framing === f} disabled={disabled} onChange={() => void change({ framing: f })} />
              <span>
                <span className="font-medium">{f === "fit" ? "Fit" : "Fill"}</span>
                <span className="block text-zinc-500 dark:text-zinc-400">
                  {f === "fit" ? `The whole picture across the width, on ${fitBackgroundLabel(sourceLook)}.` : "Cropped to the full height. Move the focus on each moment."}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor="shorts-style" className="mb-1 block text-sm font-medium">
          Caption style
        </label>
        <select
          id="shorts-style"
          value={look.styleId ?? ""}
          disabled={disabled}
          onChange={(e) => void change({ styleId: e.target.value || null })}
          className="min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-base dark:border-zinc-700 dark:bg-zinc-950 sm:text-sm"
        >
          {styles.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Caption size</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {SIZES.map((s) => (
            <label
              key={s.value}
              className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm", look.size === s.value ? "border-indigo-600" : "border-zinc-200 dark:border-zinc-700")}
            >
              <input type="radio" name="shorts-size" checked={look.size === s.value} disabled={disabled} onChange={() => void change({ size: s.value })} />
              {s.label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Captions sit in the lower third, burned into the Short.</p>
      </fieldset>

      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
        <span>Show the channel name at the top</span>
        <input
          type="checkbox"
          role="switch"
          className="h-5 w-5 accent-indigo-600"
          checked={look.showChannelName}
          disabled={disabled}
          onChange={(e) => void change({ showChannelName: e.target.checked })}
        />
      </label>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">Sound effects and music come from the long video as they are.</p>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Preview</h3>
          {moments.length > 1 ? (
            <select
              aria-label="Preview moment"
              value={moment?.id ?? ""}
              onChange={(e) => setMomentId(e.target.value)}
              className="min-h-11 rounded-lg border border-zinc-300 bg-white px-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            >
              {moments.map((m) => (
                <option key={m.id} value={m.id}>
                  #{m.rank} · {clock(m.t0)}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <div
          className="mx-auto flex aspect-[9/16] w-full items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 sm:max-w-[240px] dark:border-zinc-700 dark:bg-zinc-800"
          data-testid="shorts-preview"
        >
          {preview.state === "ready" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt="Tall preview of the Short" className="h-full w-full object-cover" />
          ) : (
            <div className="flex flex-col items-center gap-2 p-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
              <Smartphone className="h-6 w-6" aria-hidden />
              {!moment
                ? "Find or add a moment to see the tall preview."
                : !canPreview
                  ? "The preview needs the worker and the video."
                  : preview.state === "failed"
                    ? preview.line
                    : "Drawing the tall preview…"}
            </div>
          )}
        </div>
        {moment && canPreview ? (
          <Button variant="ghost" size="sm" onClick={() => void draw(look)} disabled={preview.state === "drawing"}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Draw again
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function LookCard(props: Parameters<typeof LookPanel>[0]) {
  return (
    <Card className="space-y-3">
      <h2 className="font-heading text-xl">Look</h2>
      <LookPanel {...props} />
    </Card>
  );
}
