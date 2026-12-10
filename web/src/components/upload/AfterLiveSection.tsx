"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button, useToast } from "@/components/ui";
import { inputClass } from "@/components/ui/Field";
import { cn } from "@/components/ui/cn";
import type { AfterLiveView } from "@/lib/uploads";
import { afterLiveReport, step12Problem, type AfterLiveKey } from "@/lib/schedule/summary";
import { checkOnYouTubeAction, markStep12DoneAction, tickAfterLiveAction } from "@/app/(app)/projects/[id]/schedule-actions";
import { CopyButton, DoneMark } from "./pack-ui";

type Tick = { ok: boolean; note: string; auto: boolean };

/** Project → Upload tab → "After it goes live" (step 12, Phase 16). Anyone on the team can tick; no email or push. */
export function AfterLiveSection({ projectId, data, meName, readOnly }: { projectId: string; data: AfterLiveView; meName: string; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const fromData = () => Object.fromEntries(data.items.map((i) => [i.key, { ok: i.ok, note: i.note, auto: i.auto }])) as Record<AfterLiveKey, Tick>;
  const [ticks, setTicks] = useState<Record<AfterLiveKey, Tick>>(fromData);
  const [busy, setBusy] = useState<string | null>(null);
  const saved = JSON.stringify(data.items);
  useEffect(() => setTicks(fromData()), [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = data.items.map((i) => ({ key: i.key, ok: ticks[i.key].ok, note: ticks[i.key].note }));
  const problem = step12Problem(list);
  const report = data.report.length ? data.report : afterLiveReport(list, meName, new Date());
  const locked = readOnly || !data.live || data.done;

  async function save(key: AfterLiveKey, next: Tick) {
    setTicks((t) => ({ ...t, [key]: next }));
    const r = await tickAfterLiveAction(projectId, key, next.ok, next.note);
    if (!r.ok) toast(r.error, "error");
  }

  return (
    <section id="after-live" className="scroll-mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="after-live">
      <h2 className="flex items-center gap-2">
        <DoneMark done={data.done} />
        <span className="font-heading text-xl leading-tight">After it goes live</span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Step 12</span>
      </h2>
      {!data.live ? (
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400" data-testid="after-live-wait">
          {data.goesLive} Check these after that.
        </p>
      ) : null}

      <ul className="mt-3 space-y-3">
        {data.items.map((i) => {
          const t = ticks[i.key];
          return (
            <li key={i.key} className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950" data-testid={`after-live-${i.key}`}>
              <label className="flex min-h-11 items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5 shrink-0"
                  checked={t.ok}
                  disabled={locked}
                  onChange={(e) => save(i.key, { ...t, ok: e.target.checked, auto: false })}
                />
                <span className="text-sm">
                  <span className="font-medium">{i.label}</span>
                  <span className="block text-xs text-zinc-500 dark:text-zinc-400">{i.help}</span>
                  {t.auto ? <span className="block text-xs text-indigo-600 dark:text-indigo-400">Filled in from YouTube</span> : null}
                </span>
              </label>
              <input
                className={cn(inputClass, "mt-2")}
                placeholder={t.ok ? "Note (optional)" : "What is not right yet?"}
                value={t.note}
                disabled={locked}
                maxLength={500}
                onChange={(e) => setTicks((x) => ({ ...x, [i.key]: { ...t, note: e.target.value } }))}
                onBlur={(e) => save(i.key, { ...t, note: e.target.value, auto: false })}
                aria-label={`Note: ${i.label}`}
              />
            </li>
          );
        })}
      </ul>

      {data.canCheckOnYouTube && data.live && !data.done && !readOnly ? (
        <Button
          variant="secondary"
          className="mt-3 w-full sm:w-auto"
          loading={busy === "check"}
          onClick={async () => {
            setBusy("check");
            const r = await checkOnYouTubeAction(projectId);
            setBusy(null);
            if (!r.ok) toast(r.error, "error");
            else {
              toast(r.message ?? "Filled in from YouTube.");
              router.refresh();
            }
          }}
          data-testid="after-live-check"
        >
          <RefreshCw className="h-4 w-4" aria-hidden /> Check on YouTube
        </Button>
      ) : null}

      {data.live ? (
        <div className="mt-4">
          <p className="mb-1 text-sm font-medium">Report</p>
          <ol className="space-y-0.5 rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950" data-testid="after-live-report">
            {report.map((l, k) => (
              <li key={k} className="break-words">
                {l}
              </li>
            ))}
          </ol>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <CopyButton text={report.join("\n")} label="Copy" what="Report" testId="after-live-copy" />
            {!data.done && !readOnly ? (
              <Button
                disabled={Boolean(problem)}
                loading={busy === "done"}
                onClick={async () => {
                  setBusy("done");
                  const r = await markStep12DoneAction(projectId);
                  setBusy(null);
                  if (!r.ok) toast(r.error, "error");
                  else {
                    toast(r.message ?? "Step 12 done.");
                    router.refresh();
                  }
                }}
                data-testid="after-live-done"
              >
                Mark step 12 done
              </Button>
            ) : null}
          </div>
          {problem && !data.done ? <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{problem}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
