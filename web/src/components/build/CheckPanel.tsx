"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Images, ShieldCheck, XCircle } from "lucide-react";
import { Button, Card, CardHint, CardTitle, CostTag, Dialog, NotConnected, Pill, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { CHECK_NAMES, MANUAL_TICKS, clock, deleteCountdown } from "@/lib/render-core";
import type { CheckView, SheetFrame } from "@/lib/render";
import { STATE_LABELS } from "@/lib/steps-core";
import { markQcDoneAction, moreFramesAction, overrideCheckAction, setTickAction } from "@/app/(app)/projects/[id]/build-actions";

type Props = { projectId: string; data: CheckView; isOwner: boolean; workerOn: boolean; readOnly: boolean };

function FrameTile({ f, projectId, onOpen }: { f: SheetFrame; projectId: string; onOpen: (f: SheetFrame) => void }) {
  return (
    <figure className="min-w-0" data-testid="sheet-frame">
      <button type="button" className="block w-full overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800" onClick={() => onOpen(f)} aria-label={`Enlarge the frame at ${clock(f.t)}`}>
        {f.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={f.url} alt="" className="aspect-video w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center bg-zinc-100 text-xs text-zinc-500 dark:bg-zinc-800">Deleted by the 10-day cleanup</div>
        )}
      </button>
      <figcaption className="mt-1 text-xs">
        <span className="font-medium tabular-nums">{clock(f.t)}</span>
        {f.chapter_label ? <span className="text-zinc-500 dark:text-zinc-400"> · {f.chapter_label}</span> : null}
        {f.words ? <span className="block break-words text-zinc-600 dark:text-zinc-300">“{f.words}”</span> : null}
        {f.sceneId ? (
          <Link href={`/projects/${projectId}?tab=scenes&scene=${f.sceneId}`} className="inline-flex min-h-11 items-center font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
            Open scene {f.scene_idx}
          </Link>
        ) : null}
      </figcaption>
    </figure>
  );
}

/** Project → Check tab (step 7): contact sheet, automatic checks with numbers, manual ticks, owner overrides. */
export function CheckPanel({ projectId, data, isOwner, workerOn, readOnly }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [big, setBig] = useState<SheetFrame | null>(null);
  const [overriding, setOverriding] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [page, setPage] = useState(0);
  // Ticks show at once; the server's answer (after refresh) is the truth and a refused tick goes back.
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const r = data.render;

  if (!r) {
    return (
      <Card data-testid="check-empty">
        <CardTitle>Quality check</CardTitle>
        <CardHint>Build the full video on the Build tab first. The check shows frames from across the video and the numbers for loudness and length.</CardHint>
        <Link href={`/projects/${projectId}?tab=build`} className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
          Open Build
        </Link>
      </Card>
    );
  }

  const ticks = new Map(data.ticks.map((t) => [t.key, t]));
  const done = data.step7?.state === "done";
  const countdown = deleteCountdown(data.videoExpiresAt);
  const act = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, quiet = false) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return toast(res.error ?? "Something went wrong.", "error");
      if (!quiet) toast(res.message ?? "Saved.");
      router.refresh();
    });

  return (
    <div className="space-y-4" data-testid="check-panel">
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Contact sheet</CardTitle>
          <Pill tone={done ? "green" : "grey"}>{data.step7 ? STATE_LABELS[data.step7.state] : "To do"}</Pill>
        </div>
        <CardHint>
          16 frames spread across the video, with the words being spoken at each. Length {clock(r.duration_video)}.{countdown ? ` ${countdown}.` : ""}
        </CardHint>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="contact-sheet">
          {data.frames.map((f, k) => (
            <FrameTile key={`${f.t}-${k}`} f={f} projectId={projectId} onOpen={setBig} />
          ))}
        </div>
        {data.more.length ? (
          <>
            <h3 className="mt-5 text-sm font-semibold">One late frame per scene</h3>
            <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="more-frames">
              {data.more.map((f, k) => (
                <FrameTile key={`m-${f.t}-${k}`} f={f} projectId={projectId} onOpen={setBig} />
              ))}
            </div>
          </>
        ) : null}
        {data.moreJob ? (
          <div className="mt-3">
            <JobProgress jobId={data.moreJob.id} initial={data.moreJob} onFinished={() => router.refresh()} />
          </div>
        ) : null}
        {readOnly ? null : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={pending || !workerOn || Boolean(data.moreJob) || page >= data.morePages}
              onClick={() =>
                act(async () => {
                  const res = await moreFramesAction(projectId, page);
                  if (res.ok) setPage((p) => p + 1);
                  return res;
                }, true)
              }
            >
              <Images className="h-4 w-4" aria-hidden /> More frames{data.morePages > 1 ? ` (page ${Math.min(page + 1, data.morePages)} of ${data.morePages})` : ""}
            </Button>
            <CostTag inr={0} free />
          </div>
        )}
        {!workerOn ? <NotConnected className="mt-3" isOwner={isOwner} what="Worker" /> : null}
      </Card>

      <Card data-testid="auto-checks">
        <CardTitle>Automatic checks</CardTitle>
        <ul className="mt-3 space-y-3">
          {r.auto_checks.map((c) => {
            const ov = ticks.get(`override_${c.key}`);
            return (
              <li key={c.key} className="text-sm" data-testid={`check-${c.key}`}>
                <div className="flex items-start gap-2">
                  {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden /> : ov ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />}
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{CHECK_NAMES[c.key] ?? c.key}:</span> {c.line}
                    {ov?.override_reason ? <span className="block text-xs text-amber-700 dark:text-amber-400">Accepted by the owner: {ov.override_reason}</span> : null}
                  </span>
                </div>
                {!c.ok && !ov && isOwner && !readOnly ? (
                  overriding === c.key ? (
                    <div className="mt-2 space-y-2 pl-6">
                      <textarea className={cn(inputClass, "min-h-16")} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why is this OK?" placeholder="Why is this OK?" />
                      <Button size="sm" onClick={() =>
                          act(async () => {
                            const res = await overrideCheckAction(projectId, r.id, c.key, reason);
                            if (res.ok) {
                              setOverriding(null);
                              setReason("");
                            }
                            return res;
                          })
                        } disabled={pending || reason.trim().length < 3}>
                        Accept with this reason
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="ghost" className="ml-4" onClick={() => setOverriding(c.key)}>
                      Override
                    </Button>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card data-testid="manual-ticks">
        <CardTitle>Your checks</CardTitle>
        <ul className="mt-3 space-y-1">
          {MANUAL_TICKS.map((m) => (
            <li key={m.key}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-indigo-600"
                  checked={local[m.key] ?? ticks.has(m.key)}
                  disabled={readOnly}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setLocal((l) => ({ ...l, [m.key]: on }));
                    act(async () => {
                      const res = await setTickAction(projectId, r.id, m.key, on);
                      if (!res.ok) setLocal((l) => ({ ...l, [m.key]: !on }));
                      return res;
                    }, true);
                  }}
                  data-testid={`tick-${m.key}`}
                />
                <span className="min-w-0">
                  {m.label}
                  {ticks.get(m.key)?.override_reason ? <span className="block text-xs text-zinc-500 dark:text-zinc-400">{ticks.get(m.key)!.override_reason}</span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {data.problems.length && !done ? (
          <ul className="mt-3 space-y-1 text-sm text-zinc-600 dark:text-zinc-300" data-testid="qc-problems">
            {data.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        {readOnly ? null : (
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href={`/projects/${projectId}?tab=build`} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
              Fix and build again
            </Link>
            <Button onClick={() => act(() => markQcDoneAction(projectId))} disabled={pending || done || data.problems.length > 0} data-testid="qc-done">
              {done ? "Quality check done" : "Mark quality check done"}
            </Button>
          </div>
        )}
      </Card>

      <Dialog open={Boolean(big)} onClose={() => setBig(null)} title={big ? `Frame at ${clock(big.t)}` : ""}>
        {big?.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={big.url} alt={`Frame at ${clock(big.t)}`} className="w-full rounded-lg" />
        ) : null}
        {big?.words ? <p className="mt-2 text-sm">“{big.words}”</p> : null}
      </Dialog>
    </div>
  );
}
