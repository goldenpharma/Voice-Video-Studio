"use client";

import { useState } from "react";
import { Copy, Download, PackageOpen, RotateCcw } from "lucide-react";
import { Button, Card, EmptyState, Pill, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { makeShortsAction, zipShortsAction } from "@/app/(app)/shorts/actions";
import { clock } from "@/lib/render-core";
import type { ShortsPageData } from "@/lib/shorts";

const linkBtn = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium";

/** The made Shorts: tall cards with a player, Download MP4, Copy title, Make again; Download all as one zip. */
export function MadeTab({ data, locked, onChanged }: { data: ShortsPageData; locked: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [zipBusy, setZipBusy] = useState(false);
  const [again, setAgain] = useState<string | null>(null);
  const made = data.shorts.filter((s) => s.status === "ready");
  const zipRunning = data.zip.job && (data.zip.job.status === "queued" || data.zip.job.status === "running");

  if (!made.length) return <EmptyState text="No Shorts made yet. Tick the moments you like and press Make Shorts." />;

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium">
            {made.length} Short{made.length === 1 ? "" : "s"} made
          </p>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Shorts are deleted 10 days after they are made. Download them before then.</p>
        </div>
        {data.zip.fresh && data.zip.url ? (
          <div className="flex flex-col items-end gap-1">
            <a href={data.zip.url} download className={`${linkBtn} bg-indigo-600 text-white hover:bg-indigo-500`}>
              <PackageOpen className="h-4 w-4" aria-hidden /> Download all
            </a>
            {data.zip.countdown ? <span className="text-xs text-zinc-500 dark:text-zinc-400">{data.zip.countdown}</span> : null}
          </div>
        ) : (
          <Button
            loading={zipBusy}
            disabled={locked || Boolean(zipRunning)}
            onClick={async () => {
              setZipBusy(true);
              const r = await zipShortsAction(data.source.id);
              setZipBusy(false);
              if (!r.ok) toast(r.error, "error");
              onChanged();
            }}
          >
            <PackageOpen className="h-4 w-4" aria-hidden /> Download all
          </Button>
        )}
      </Card>
      {data.zip.job && (zipRunning || data.zip.job.status === "failed") ? <JobProgress jobId={data.zip.job.id} initial={data.zip.job} onFinished={onChanged} /> : null}

      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Made Shorts">
        {made.map((s) => (
          <li key={s.id}>
            <Card className="flex h-full flex-col gap-2" data-testid="made-card">
              {s.videoUrl ? (
                <video src={s.videoUrl} controls preload="metadata" playsInline className="mx-auto aspect-[9/16] w-full max-w-[280px] rounded-lg bg-black" aria-label={`Short ${s.rank}`} />
              ) : (
                <div className="mx-auto flex aspect-[9/16] w-full max-w-[280px] items-center justify-center rounded-lg bg-zinc-100 p-4 text-center text-sm text-zinc-500 dark:bg-zinc-800">
                  Deleted by the 10-day cleanup. Make it again.
                </div>
              )}
              <p className="break-words font-medium">{s.title || `Short ${s.rank}`}</p>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {clock(s.duration ?? s.t1 - s.t0)} · from {clock(s.t0)}
                {s.lufs !== null ? ` · ${s.lufs} LUFS` : ""}
              </p>
              {s.countdown ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  <Pill tone={s.countdown === "Deleted" ? "red" : "grey"}>{s.countdown}</Pill>
                </p>
              ) : null}
              <div className="mt-auto flex flex-wrap gap-2 pt-2">
                {s.downloadUrl ? (
                  <a href={s.downloadUrl} download className={`${linkBtn} bg-indigo-600 text-white hover:bg-indigo-500`}>
                    <Download className="h-4 w-4" aria-hidden /> Download MP4
                  </a>
                ) : null}
                <Button
                  variant="secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(s.title);
                      toast("Title copied.");
                    } catch {
                      toast("Could not copy. Select the title and copy it.", "error");
                    }
                  }}
                  disabled={!s.title}
                >
                  <Copy className="h-4 w-4" aria-hidden /> Copy title
                </Button>
                <Button
                  variant="ghost"
                  loading={again === s.id}
                  disabled={locked}
                  onClick={async () => {
                    setAgain(s.id);
                    const r = await makeShortsAction(data.source.id, s.id);
                    setAgain(null);
                    if (!r.ok) toast(r.error, "error");
                    else toast("Making it again — see Moments.");
                    onChanged();
                  }}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden /> Make again
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
