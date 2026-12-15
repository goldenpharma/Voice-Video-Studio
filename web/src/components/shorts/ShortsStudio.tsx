"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Clapperboard, Palette, Search, Sparkles } from "lucide-react";
import { Button, Card, CostTag, Dialog, EmptyState, NotConnected, Tabs, useLiftToasts, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { askClaudeAction, findMomentsAction, makeShortsAction } from "@/app/(app)/shorts/actions";
import { clock } from "@/lib/render-core";
import { DEFAULT_COUNT, MAX_COUNT, MAX_PICKED, lengthState } from "@/lib/shorts-core";
import { formatINR } from "@/lib/format";
import type { ShortsPageData } from "@/lib/shorts";
import { MomentCard } from "./MomentCard";
import { AddMoment } from "./AddMoment";
import { LookCard, LookPanel } from "./LookPanel";
import { MadeTab } from "./MadeTab";

/** Two columns (moments | Look) from 1024 px; below that the Look opens as a bottom sheet. */
function useTwoColumns(): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

const LOOK_NAME: Record<string, string> = {
  doodle: "Doodle",
  cards: "Cards",
  maps: "Maps",
  painted: "Painted",
  recording: "Recording",
};

export function ShortsStudio({ data, workerOn, isOwner, initialTab }: { data: ShortsPageData; workerOn: boolean; isOwner: boolean; initialTab: "moments" | "made" }) {
  const router = useRouter();
  const toast = useToast();
  const [makeBar, setMakeBar] = useState<HTMLDivElement | null>(null);
  useLiftToasts(makeBar);
  const [tab, setTab] = useState<"moments" | "made">(initialTab);
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [busy, setBusy] = useState<"find" | "claude" | null>(null);
  const [confirmClaude, setConfirmClaude] = useState(false);
  const [lookOpen, setLookOpen] = useState(false);
  const twoCols = useTwoColumns();
  const refresh = useCallback(() => router.refresh(), [router]);
  const { source } = data;
  const locked = source.expired || !workerOn;
  const finding = data.findJob && (data.findJob.status === "queued" || data.findJob.status === "running");
  const picking = data.pickJob && (data.pickJob.status === "queued" || data.pickJob.status === "running");
  const made = data.shorts.filter((s) => s.status === "ready");
  const picked = data.shorts.filter((s) => s.selected && s.status !== "making");
  const makingJob = data.shorts.find((s) => s.status === "making" && s.job)?.job ?? null;
  const [making, setMaking] = useState(false);
  const pickedBad = picked.some((s) => lengthState(s.t1 - s.t0) === "bad");
  const make = async () => {
    setMaking(true);
    const r = await makeShortsAction(source.id);
    setMaking(false);
    if (!r.ok) toast(r.error, "error");
    else toast(`Making ${r.data?.count ?? picked.length} Short${(r.data?.count ?? picked.length) === 1 ? "" : "s"}.`);
    refresh();
  };
  const styleName = data.styles.find((x) => x.id === data.look.styleId)?.name ?? "Bold pop";
  const lookProps = {
    sourceId: source.id,
    initial: data.look,
    styles: data.styles,
    sourceLook: source.look,
    moments: data.shorts,
    canPreview: workerOn && !source.expired,
    disabled: source.expired,
    onSaved: refresh,
  };

  const find = async () => {
    setBusy("find");
    const r = await findMomentsAction(source.id, count);
    setBusy(null);
    if (!r.ok) toast(r.error, "error");
    refresh();
  };
  const askClaude = async () => {
    setConfirmClaude(false);
    setBusy("claude");
    const r = await askClaudeAction(source.id, count);
    setBusy(null);
    if (!r.ok) toast(r.error, "error");
    else if (r.message) toast(r.message);
    refresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <Link
          href="/shorts"
          aria-label="Back to Shorts"
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="break-words font-heading text-2xl">{source.title}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {clock(source.duration)} · {LOOK_NAME[source.look] ?? source.look}
            {source.countdown ? ` · ${source.countdown}` : ""}
          </p>
        </div>
      </div>

      {source.expired ? (
        <Card className="border-accent/40" role="status">
          <p className="font-medium text-accent">This video was deleted by the 10-day cleanup.</p>
          <p className="text-sm">Rebuild it to cut Shorts.</p>
        </Card>
      ) : null}
      {!workerOn ? <NotConnected isOwner={isOwner} what="Worker" /> : null}
      {source.hasBurnedCaptions ? (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          This video already has captions burned in. The Shorts add their own big captions too; turn burned-in captions off and rebuild for a cleaner Short.
        </p>
      ) : null}

      <Tabs
        label="Shorts"
        active={tab}
        onChange={(id) => setTab(id as "moments" | "made")}
        items={[
          { id: "moments", label: `Moments (${data.shorts.length})` },
          { id: "made", label: `Made (${made.length})` },
        ]}
      />

      {tab === "moments" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
          <div className="min-w-0 space-y-4">
            {twoCols === false ? (
              <Button variant="secondary" className="w-full justify-between" onClick={() => setLookOpen(true)}>
                <span className="inline-flex items-center gap-2">
                  <Palette className="h-4 w-4" aria-hidden /> Look
                </span>
                <span className="truncate text-zinc-500 dark:text-zinc-400">
                  {data.look.framing === "fit" ? "Fit" : "Fill"} · {styleName} · {data.look.size}
                </span>
              </Button>
            ) : null}
            <Card className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="shorts-count" className="mb-1 block text-sm font-medium">
                    How many?
                  </label>
                  <select
                    id="shorts-count"
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                    className="min-h-11 rounded-lg border border-zinc-300 bg-white px-3 text-base dark:border-zinc-700 dark:bg-zinc-950 sm:text-sm"
                  >
                    {Array.from({ length: MAX_COUNT }, (_, k) => k + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <Button loading={busy === "find"} disabled={locked || Boolean(finding) || Boolean(picking)} onClick={find}>
                    <Search className="h-4 w-4" aria-hidden /> Find moments
                  </Button>
                  <CostTag inr={0} free />
                </div>
                <div className="flex flex-col gap-1">
                  <Button variant="secondary" loading={busy === "claude"} disabled={locked || !data.claude.connected || Boolean(finding) || Boolean(picking)} onClick={() => setConfirmClaude(true)}>
                    <Sparkles className="h-4 w-4" aria-hidden /> Ask Claude to pick
                  </Button>
                  {data.claude.connected ? <CostTag inr={data.claude.costInr} /> : <span className="text-xs text-zinc-500 dark:text-zinc-400">Not connected yet — add your key in Settings</span>}
                </div>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Finding moments is free. Asking Claude is optional and uses the Claude credit.</p>
              {data.findJob && (finding || data.findJob.status === "failed") ? <JobProgress jobId={data.findJob.id} initial={data.findJob} onFinished={refresh} /> : null}
              {data.pickJob && (picking || data.pickJob.status === "failed") ? <JobProgress jobId={data.pickJob.id} initial={data.pickJob} onFinished={refresh} /> : null}
              {finding || picking ? <p className="text-sm text-zinc-600 dark:text-zinc-300">Looking for good moments…</p> : null}
            </Card>

            {data.shorts.length === 0 ? (
              source.findStatus === "found" ? (
                <EmptyState text="No clear 30–60 second moments. Add your own with 'Add my own'." />
              ) : (
                <EmptyState text="Press Find moments to get about 5 suggestions of 30–60 seconds, each with a reason." />
              )
            ) : (
              <ul className="space-y-3" aria-label="Moments">
                {data.shorts.map((m) => (
                  <li key={m.id}>
                    <MomentCard
                      sourceId={source.id}
                      moment={m}
                      videoUrl={source.videoUrl}
                      starts={data.starts}
                      ends={data.ends}
                      pauses={data.pauses}
                      duration={source.duration}
                      fill={data.look.framing === "fill"}
                      canFollow={source.hasScenes}
                      disabled={source.expired}
                      onChanged={refresh}
                    />
                  </li>
                ))}
              </ul>
            )}
            <AddMoment sourceId={source.id} pauses={data.pauses} duration={source.duration} disabled={source.expired} onAdded={refresh} />
            {makingJob ? (
              <JobProgress
                jobId={makingJob.id}
                initial={makingJob}
                onFinished={(j) => {
                  if (j.status === "done") setTab("made");
                  refresh();
                }}
              />
            ) : null}
            <div ref={setMakeBar} data-testid="make-shorts-bar" className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-white/95 p-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95">
              <Button disabled={locked || picked.length === 0 || picked.length > MAX_PICKED || pickedBad} loading={making} onClick={make}>
                <Clapperboard className="h-4 w-4" aria-hidden /> Make Shorts ({picked.length})
              </Button>
              <CostTag inr={0} free />
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {picked.length === 0 ? "Tick the moments you like." : pickedBad ? "Each Short must be 15–60 s." : "1080×1920 with big captions. Deleted 10 days after they are made."}
              </span>
            </div>
          </div>
          {twoCols ? (
            <aside className="lg:sticky lg:top-4">
              <LookCard {...lookProps} />
            </aside>
          ) : null}
        </div>
      ) : (
        <MadeTab data={data} locked={locked} onChanged={refresh} />
      )}

      <Dialog open={lookOpen && twoCols === false} onClose={() => setLookOpen(false)} title="Look">
        <LookPanel {...lookProps} />
      </Dialog>

      <Dialog
        open={confirmClaude}
        onClose={() => setConfirmClaude(false)}
        title="Ask Claude to pick?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmClaude(false)}>
              Cancel
            </Button>
            <Button onClick={askClaude}>Ask Claude — about {formatINR(data.claude.costInr)}</Button>
          </>
        }
      >
        <p className="text-sm">
          Claude reads the timed sentences and ranks the best {count} moments with a reason and a title. This costs about {formatINR(data.claude.costInr)} from the Claude credit.
        </p>
      </Dialog>
    </div>
  );
}
