"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, History, Search } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, NotConnected, Pill, cn, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { claudeCostLine } from "@/lib/claude-core";
import { contentHitsByLine, mentionsSentence } from "@/lib/content-rules";
import { formatDate, formatDuration, formatUSD } from "@/lib/format";
import { formatViews, MAX_PICKS, type ResultRow } from "@/lib/youtube-core";
import {
  createVideoCheck,
  joinParts,
  lengthLine,
  openMatches,
  scriptWords,
  similarityLine,
  STEP_LABELS,
  topicKey,
  type ButtonCosts,
  type ResearchKind,
  type ResearchState,
  type TitleRow,
} from "@/lib/research-core";
import {
  choicesAction,
  claudeAction,
  createVideoAction,
  ignoreMatchAction,
  pasteTranscriptAction,
  picksAction,
  saveScriptAction,
  searchAction,
  syncJobAction,
  transcriptsAction,
} from "@/app/(app)/research/actions";

export type ResearchData = {
  channels: { id: string; slug: string; name: string }[];
  channel: { id: string; slug: string; name: string; titleMax: number; wpm: number; minWords: number };
  session: { id: string; topic: string; projectId: string | null; totalUsd: number; state: ResearchState; createdAt: string } | null;
  videos: { id: string; title: string; picked: boolean; hasTranscript: boolean; source: "auto" | "pasted" | null; dropReason: string | null }[];
  history: { id: string; topic: string; createdAt: string; totalUsd: number; madeVideo: boolean }[];
  claude: { connected: boolean; pill: string; line: { tone: "amber" | "red"; text: string } | null; stopped: boolean; costs: ButtonCosts };
  youtube: { connected: boolean; searchesLeft: number };
  worker: boolean;
  isOwner: boolean;
  /** Jobs of this session still running or that failed (their progress card shows). */
  activeJobs?: Partial<Record<ResearchKind, string>>;
};

type Kind = ResearchKind;

export function ResearchView({ data }: { data: ResearchData }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const s = data.session;
  const state = s?.state ?? null;
  const readOnly = Boolean(s?.projectId);
  const [step, setStepLocal] = useState(state?.step ?? 1);
  const [jobs, setJobs] = useState<Partial<Record<Kind, string>>>(data.activeJobs ?? {});
  const [historyOpen, setHistoryOpen] = useState(false);

  const goStep = (n: number) => {
    setStepLocal(n);
    if (s && !readOnly) void choicesAction(s.id, { step: n });
  };

  const run = useCallback(
    <T,>(fn: () => Promise<{ ok: true; data?: T; message?: string } | { ok: false; error: string }>, after?: (d: T | undefined) => void) => {
      startTransition(async () => {
        const r = await fn();
        if (!r.ok) {
          toast(r.error, "error");
          return;
        }
        if (r.message) toast(r.message);
        after?.(r.data);
        router.refresh();
      });
    },
    [router, toast],
  );

  const startJobFor = (kind: Kind, fn: () => ReturnType<typeof claudeAction>) =>
    run(fn, (d) => {
      if (d?.jobId) setJobs((j) => ({ ...j, [kind]: d.jobId }));
    });

  const onFinished = useCallback(
    async (jobId: string) => {
      await syncJobAction(jobId);
      router.refresh();
    },
    [router],
  );

  const progress = (kind: Kind) => {
    const id = jobs[kind];
    if (!id) return null;
    return (
      <div className="mt-3">
        <JobProgress jobId={id} onFinished={() => void onFinished(id)} />
      </div>
    );
  };

  const searchedFresh = Boolean(state && s && state.searchedTopic && state.searchedTopic === topicKey(s.topic) && state.searchedAt && Date.now() - Date.parse(state.searchedAt) < 24 * 3600 * 1000);

  const claudeButton = (label: string, inr: number, onClick: () => void, opts: { disabled?: boolean; why?: string; searches?: number; variant?: "primary" | "secondary" } = {}) => {
    if (!data.worker) return <NotConnected isOwner={data.isOwner} what="Worker" />;
    if (!data.claude.connected) return <NotConnected isOwner={data.isOwner} what="Claude" />;
    const blocked = data.claude.stopped || opts.disabled || readOnly;
    return (
      <div className="flex flex-col items-start gap-1">
        <Button variant={opts.variant ?? "primary"} onClick={onClick} disabled={blocked} loading={pending}>
          {label}
        </Button>
        <span className="text-xs text-amber-700 dark:text-amber-400">{claudeCostLine(inr, opts.searches ?? 0)}</span>
        {opts.why ? <span className="text-xs text-zinc-500 dark:text-zinc-400">{opts.why}</span> : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top: channel, credit, history */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="list" aria-label="Channel">
          {data.channels.map((c) => (
            <Link
              key={c.id}
              role="listitem"
              href={`/research?channel=${c.slug}`}
              aria-current={c.id === data.channel.id ? "true" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium",
                c.id === data.channel.id ? "border-indigo-600 bg-indigo-600 text-white" : "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800",
              )}
            >
              {c.name}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="indigo">Claude credit: {data.claude.pill}</Pill>
          <Button variant="secondary" size="sm" onClick={() => setHistoryOpen(true)}>
            <History className="h-4 w-4" aria-hidden /> History
          </Button>
        </div>
      </div>
      {data.claude.line ? (
        <p className={cn("rounded-lg px-3 py-2 text-sm", data.claude.line.tone === "red" ? "bg-accent/10 text-accent" : "bg-amber-500/15 text-amber-800 dark:text-amber-300")} role="status">
          {data.claude.line.text}
        </p>
      ) : null}
      {readOnly && s?.projectId ? (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">This research already made a video, so it opens read-only.</p>
          <Link href={`/projects/${s.projectId}`} className="inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
            Open the video
          </Link>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Stepper: a list on desktop, a sideways strip of chips on a phone (scrolls inside itself). */}
        <nav aria-label="Research steps" className="-mx-1 overflow-x-auto px-1 lg:mx-0 lg:overflow-visible lg:px-0">
          <ol className="flex gap-2 lg:flex-col">
            {STEP_LABELS.map((label, i) => {
              const n = i + 1;
              const active = n === step;
              return (
                <li key={label} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => goStep(n)}
                    aria-current={active ? "step" : undefined}
                    className={cn(
                      "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium whitespace-nowrap",
                      active ? "bg-indigo-600 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700",
                    )}
                  >
                    <span className={cn("grid h-6 w-6 place-items-center rounded-full text-xs", active ? "bg-white/20" : "bg-white dark:bg-zinc-900")}>{n}</span>
                    {label}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="min-w-0">
          {step === 1 ? <StepSearch data={data} pending={pending} run={run} /> : null}
          {step === 2 ? (
            <StepPick data={data} pending={pending} run={run} readOnly={readOnly} onTranscripts={() => s && startJobFor("transcripts", () => transcriptsAction(s.id))} progress={progress("transcripts")} />
          ) : null}
          {step === 3 ? (
            <StepCard n={3} title="Topic and angle" hint="Up to 5 angles, each with why it is not already covered.">
              {!s ? (
                <p className="text-sm text-zinc-500">Search YouTube first (step 1).</p>
              ) : (
                <StepAngles
                  data={data}
                  pending={pending}
                  run={run}
                  readOnly={readOnly}
                  button={claudeButton("Suggest angles", data.claude.costs.angles, () => startJobFor("angles", () => claudeAction(s.id, { kind: "angles" })), {
                    disabled: !searchedFresh,
                    why: searchedFresh ? undefined : "Search YouTube first",
                  })}
                  progress={progress("angles")}
                />
              )}
            </StepCard>
          ) : null}
          {step === 4 ? (
            <StepCard n={4} title="Titles" hint={`A (main), B and C, each under ${data.channel.titleMax} characters.`}>
              {!s ? (
                <p className="text-sm text-zinc-500">Search YouTube first (step 1).</p>
              ) : (
                <StepTitles
                  key={JSON.stringify(state?.titles)}
                  data={data}
                  pending={pending}
                  run={run}
                  readOnly={readOnly}
                  button={claudeButton("Suggest 3 titles", data.claude.costs.titles, () => startJobFor("titles", () => claudeAction(s.id, { kind: "titles" })), {
                    disabled: !searchedFresh,
                    why: searchedFresh ? undefined : "Search YouTube first",
                  })}
                  progress={progress("titles")}
                />
              )}
            </StepCard>
          ) : null}
          {step === 5 ? (
            <StepCard n={5} title="Script" hint="Written in two parts. Read Part 1 before you ask for Part 2.">
              {!s ? (
                <p className="text-sm text-zinc-500">Search YouTube first (step 1).</p>
              ) : (
                <StepScript
                  key={`${state?.script.length}-${state?.part1.length}-${state?.part2.length}`}
                  data={data}
                  pending={pending}
                  run={run}
                  readOnly={readOnly}
                  part1Button={claudeButton("Write Part 1", data.claude.costs.part1, () => startJobFor("script_part", () => claudeAction(s.id, { kind: "script_part", part: 1 })), {
                    disabled: !searchedFresh,
                    why: searchedFresh ? undefined : "Search YouTube first",
                    variant: state?.part1 ? "secondary" : "primary",
                  })}
                  part2Button={
                    state?.part1
                      ? claudeButton("Write Part 2", data.claude.costs.part2, () => startJobFor("script_part", () => claudeAction(s.id, { kind: "script_part", part: 2 })), {
                          disabled: !searchedFresh,
                          why: searchedFresh ? undefined : "Search YouTube first",
                        })
                      : null
                  }
                  rewrite={(lineIndex, line) =>
                    claudeButton("Rewrite", data.claude.costs.rewrite, () => startJobFor("rewrite_line", () => claudeAction(s.id, { kind: "rewrite_line", lineIndex, reason: "content", line })), { variant: "secondary" })
                  }
                  progress={progress("script_part") ?? progress("rewrite_line")}
                />
              )}
            </StepCard>
          ) : null}
          {step === 6 ? (
            <StepCard n={6} title="Similarity check" hint="Free. Your lines are compared with the competitors' transcripts after every edit.">
              {!s ? (
                <p className="text-sm text-zinc-500">Search YouTube first (step 1).</p>
              ) : (
                <StepSimilarity
                  data={data}
                  pending={pending}
                  run={run}
                  readOnly={readOnly}
                  rewrite={(lineIndex) =>
                    claudeButton("Rewrite this line", data.claude.costs.rewrite, () => startJobFor("rewrite_line", () => claudeAction(s.id, { kind: "rewrite_line", lineIndex, reason: "similar" })), { variant: "secondary" })
                  }
                  onCheck={() => run(() => saveScriptAction(s.id, state?.script ?? ""), (d) => d?.jobId && setJobs((j) => ({ ...j, similarity: d.jobId })))}
                  progress={progress("similarity") ?? progress("rewrite_line")}
                />
              )}
            </StepCard>
          ) : null}
          {step === 7 ? <StepCreate data={data} pending={pending} run={run} readOnly={readOnly} /> : null}
        </div>
      </div>

      <Dialog open={historyOpen} onClose={() => setHistoryOpen(false)} title={`Past research — ${data.channel.name}`}>
        {data.history.length === 0 ? (
          <p className="text-sm text-zinc-500">No research for this channel yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
            {data.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{h.topic || "(no topic)"}</p>
                  <p className="text-xs text-zinc-500">
                    {formatDate(h.createdAt)} · {formatUSD(h.totalUsd)} of Claude credit{h.madeVideo ? " · made a video" : ""}
                  </p>
                </div>
                <Link href={`/research?session=${h.id}`} className="inline-flex min-h-11 items-center rounded-lg border border-zinc-300 px-3 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
                  {h.madeVideo ? "Reopen" : "Continue"}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

type Run = <T>(fn: () => Promise<{ ok: true; data?: T; message?: string } | { ok: false; error: string }>, after?: (d: T | undefined) => void) => void;
type StepProps = { data: ResearchData; pending: boolean; run: Run; readOnly?: boolean };

function StepCard({ n, title, hint, children }: { n: number; title: string; hint: string; children: ReactNode }) {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Step {n} of 7</p>
      <CardTitle className="mt-1">{title}</CardTitle>
      <CardHint>{hint}</CardHint>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </Card>
  );
}

function ResultTags({ r }: { r: ResultRow }) {
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {r.competitor ? <Pill tone="indigo">Already covered by a competitor</Pill> : null}
      {r.close ? <Pill tone="grey">Covers this closely</Pill> : null}
      {r.contentLabels.map((l) => (
        <Pill key={l} tone="amber">
          Mentions {l}
        </Pill>
      ))}
    </div>
  );
}

function StepSearch({ data, pending, run }: StepProps) {
  const router = useRouter();
  const s = data.session;
  const [topic, setTopic] = useState(s?.topic ?? "");
  const rows = s?.state.results ?? [];
  return (
    <StepCard n={1} title="Search YouTube" hint="See what already exists before anything is suggested. Free (YouTube's daily quota).">
      {!data.youtube.connected ? (
        <NotConnected isOwner={data.isOwner} what="Google" />
      ) : (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => searchAction(data.channel.id, s && !s.projectId ? s.id : null, topic),
              (d) => d?.sessionId && router.replace(`/research?session=${d.sessionId}`),
            );
          }}
        >
          <label className="flex-1">
            <span className="mb-1 block text-sm font-medium">What topic or idea?</span>
            <input className={inputClass} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} placeholder="e.g. Why the BlackBerry Storm failed" />
          </label>
          <Button type="submit" loading={pending} disabled={topic.trim().length < 3}>
            <Search className="h-4 w-4" aria-hidden /> Search
          </Button>
        </form>
      )}
      <p className="text-xs text-zinc-500 dark:text-zinc-400">YouTube searches left today: about {data.youtube.searchesLeft}</p>
      {s && rows.length ? (
        <>
          <p className={cn("text-sm font-medium", s.state.coverage.startsWith("No video") ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400")}>{s.state.coverage}</p>
          <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
            {rows.map((r) => (
              <li key={r.id} className={cn("flex gap-3 py-3", r.dropReason ? "opacity-70" : "")}>
                {r.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element -- YouTube thumbnails, small and remote
                  <img src={r.thumbnail} alt="" className="hidden h-16 w-28 shrink-0 rounded-md object-cover sm:block" />
                ) : null}
                <div className="min-w-0 flex-1">
                  <a href={`https://www.youtube.com/watch?v=${r.id}`} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-sm font-medium hover:underline">
                    {r.title} <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                  </a>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {r.channelTitle} · {formatViews(r.views)} views{r.publishedAt ? ` · ${formatDate(r.publishedAt)}` : ""}
                    {r.durationSeconds ? ` · ${formatDuration(r.durationSeconds)}` : ""}
                  </p>
                  <ResultTags r={r} />
                  {r.dropReason ? <p className="mt-1 text-xs text-zinc-500">{r.dropReason}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : s ? (
        <p className="text-sm text-zinc-500">No videos found for this topic.</p>
      ) : null}
    </StepCard>
  );
}

function StepPick({ data, pending, run, readOnly, onTranscripts, progress }: StepProps & { onTranscripts: () => void; progress: ReactNode }) {
  const s = data.session;
  const allowed = (s?.state.results ?? []).filter((r) => !r.dropReason);
  const [picked, setPicked] = useState<string[]>(data.videos.filter((v) => v.picked).map((v) => v.id));
  const fetched = Boolean(s?.state.jobs.transcripts);
  if (!s) {
    return (
      <StepCard n={2} title="Pick competitors" hint={`Tick up to ${MAX_PICKS} videos to learn structure from.`}>
        <p className="text-sm text-zinc-500">Search YouTube first (step 1).</p>
      </StepCard>
    );
  }
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_PICKS ? p : [...p, id]));
  const byId = new Map(data.videos.map((v) => [v.id, v]));
  return (
    <StepCard n={2} title="Pick competitors" hint={`Tick up to ${MAX_PICKS} videos to learn structure from. Videos that break your competitor rules are not listed.`}>
      {allowed.length === 0 ? <p className="text-sm text-zinc-500">No video passed your competitor rules. Try another search.</p> : null}
      <ul className="flex flex-col gap-2">
        {allowed.map((r) => {
          const v = byId.get(r.id);
          const on = picked.includes(r.id);
          return (
            <li key={r.id} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <label className="flex min-h-11 cursor-pointer items-start gap-3">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={on} disabled={readOnly || (!on && picked.length >= MAX_PICKS)} onChange={() => toggle(r.id)} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{r.title}</span>
                  <span className="block text-xs text-zinc-500">
                    {r.channelTitle} · {formatViews(r.views)} views
                  </span>
                  <ResultTags r={r} />
                </span>
              </label>
              {v?.picked ? (
                v.hasTranscript ? (
                  <p className="mt-2 flex items-center gap-1 text-xs text-green-700 dark:text-green-400">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Transcript ready ({v.source === "pasted" ? "pasted" : "fetched"})
                  </p>
                ) : (
                  <PasteBox sessionId={s.id} videoId={r.id} showFailed={fetched} pending={pending} run={run} readOnly={readOnly} />
                )
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => run(() => picksAction(s.id, picked))} loading={pending} disabled={readOnly}>
          Save picks ({picked.length} of {MAX_PICKS})
        </Button>
        {data.worker ? (
          <div className="flex flex-col items-start gap-1">
            <Button onClick={onTranscripts} loading={pending} disabled={readOnly || !data.videos.some((v) => v.picked && !v.hasTranscript)}>
              Get transcripts
            </Button>
            <span className="text-xs text-green-700 dark:text-green-400">Free</span>
          </div>
        ) : (
          <NotConnected isOwner={data.isOwner} what="Worker" />
        )}
      </div>
      {progress}
    </StepCard>
  );
}

function PasteBox({ sessionId, videoId, showFailed, pending, run, readOnly }: { sessionId: string; videoId: string; showFailed: boolean; pending: boolean; run: Run; readOnly?: boolean }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(showFailed);
  return (
    <div className="mt-2">
      {showFailed ? <p className="text-xs text-amber-700 dark:text-amber-400">Could not fetch this transcript. Open the video, copy the transcript and paste it here.</p> : null}
      {open ? (
        <div className="mt-2 flex flex-col gap-2">
          <textarea className={cn(inputClass, "min-h-24 py-2")} value={text} onChange={(e) => setText(e.target.value)} aria-label="Paste the transcript" disabled={readOnly} />
          <Button size="sm" variant="secondary" className="self-start" loading={pending} disabled={readOnly || text.trim().length < 40} onClick={() => run(() => pasteTranscriptAction(sessionId, videoId, text))}>
            Save transcript
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} disabled={readOnly}>
          Paste the transcript myself
        </Button>
      )}
    </div>
  );
}

function StepAngles({ data, pending, run, readOnly, button, progress }: StepProps & { button: ReactNode; progress: ReactNode }) {
  const s = data.session!;
  const [angle, setAngle] = useState(s.state.angle);
  return (
    <>
      {button}
      {progress}
      {s.state.angles.length ? (
        <ul className="flex flex-col gap-2">
          {s.state.angles.map((a) => (
            <li key={a.angle} className={cn("rounded-lg border p-3", angle === a.angle ? "border-indigo-600" : "border-zinc-200 dark:border-zinc-800")}>
              <label className="flex min-h-11 cursor-pointer items-start gap-3">
                <input type="radio" name="angle" className="mt-1 h-5 w-5" checked={angle === a.angle} onChange={() => setAngle(a.angle)} disabled={readOnly} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{a.angle}</span>
                  <span className="block text-sm text-zinc-600 dark:text-zinc-400">Why it is not already covered: {a.why_not_covered}</span>
                  {a.nearest_video_ids.length ? (
                    <span className="mt-1 flex flex-wrap gap-2 text-xs">
                      Nearest videos:
                      {a.nearest_video_ids.map((id) => (
                        <a key={id} href={`https://www.youtube.com/watch?v=${id}`} target="_blank" rel="noreferrer" className="text-indigo-600 underline dark:text-indigo-400">
                          {s.state.results.find((r) => r.id === id)?.title ?? id}
                        </a>
                      ))}
                    </span>
                  ) : null}
                  {a.content_labels.length ? <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">{mentionsSentence(a.content_labels)}</span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      <label>
        <span className="mb-1 block text-sm font-medium">Angle you will use</span>
        <textarea className={cn(inputClass, "min-h-20 py-2")} value={angle} onChange={(e) => setAngle(e.target.value)} maxLength={500} disabled={readOnly} />
      </label>
      <Button variant="secondary" className="self-start" loading={pending} disabled={readOnly} onClick={() => run(() => choicesAction(s.id, { angle }))}>
        Save angle
      </Button>
    </>
  );
}

function StepTitles({ data, pending, run, readOnly, button, progress }: StepProps & { button: ReactNode; progress: ReactNode }) {
  const s = data.session!;
  const max = data.channel.titleMax;
  const [titles, setTitles] = useState<TitleRow[]>(
    (["A", "B", "C"] as const).map((slot) => s.state.titles.find((t) => t.slot === slot) ?? { slot, title: "", content_labels: [] }),
  );
  const [preferred, setPreferred] = useState<"A" | "B" | "C">(s.state.preferred ?? "A");
  return (
    <>
      {button}
      {progress}
      {titles.map((t, i) => {
        const hits = contentHitsByLine(t.title)[0]?.labels ?? [];
        return (
          <div key={t.slot}>
            <label className="mb-1 flex items-center justify-between text-sm font-medium" htmlFor={`title-${t.slot}`}>
              <span>
                Title {t.slot}
                {t.slot === "A" ? " (main)" : ""}
              </span>
              <span className={cn("text-xs", t.title.length >= max ? "text-accent" : "text-zinc-500")}>
                {t.title.length} / {max}
              </span>
            </label>
            <input
              id={`title-${t.slot}`}
              className={inputClass}
              value={t.title}
              maxLength={max + 20}
              disabled={readOnly}
              onChange={(e) => setTitles((all) => all.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
            />
            <label className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="radio" name="preferred" className="h-5 w-5" checked={preferred === t.slot} onChange={() => setPreferred(t.slot)} disabled={readOnly} /> I prefer this one
            </label>
            {hits.length ? <p className="text-xs text-amber-700 dark:text-amber-400">{mentionsSentence(hits)}</p> : null}
          </div>
        );
      })}
      {s.state.why ? <p className="text-sm text-zinc-600 dark:text-zinc-400">Why I prefer {s.state.preferred ?? "A"}: {s.state.why}</p> : null}
      <Button variant="secondary" className="self-start" loading={pending} disabled={readOnly || titles.some((t) => t.title.length >= max)} onClick={() => run(() => choicesAction(s.id, { titles, preferred }))}>
        Save titles
      </Button>
    </>
  );
}

function StepScript({
  data,
  pending,
  run,
  readOnly,
  part1Button,
  part2Button,
  rewrite,
  progress,
}: StepProps & { part1Button: ReactNode; part2Button: ReactNode; rewrite: (lineIndex: number, line: string) => ReactNode; progress: ReactNode }) {
  const s = data.session!;
  const initial = s.state.script || joinParts(s.state.part1, s.state.part2);
  const [text, setText] = useState(initial);
  const [minutes, setMinutes] = useState(s.state.targetMinutes);
  const words = scriptWords(text);
  const hits = useMemo(() => contentHitsByLine(text), [text]);
  const ch = { min_length_seconds: 0, min_words: null, words_per_minute: data.channel.wpm };
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className="mb-1 block text-sm font-medium">Target length (minutes)</span>
          <input type="number" min={1} max={60} className={cn(inputClass, "w-28")} value={minutes} disabled={readOnly} onChange={(e) => setMinutes(Number(e.target.value) || 1)} />
        </label>
        <p className="pb-3 text-sm text-zinc-500">About {Math.round(minutes * data.channel.wpm).toLocaleString("en-IN")} words at {data.channel.wpm} words a minute</p>
        <Button variant="ghost" loading={pending} disabled={readOnly || minutes === s.state.targetMinutes} onClick={() => run(() => choicesAction(s.id, { targetMinutes: minutes }))}>
          Save length
        </Button>
      </div>
      <div className="flex flex-wrap gap-4">
        {part1Button}
        {part2Button}
      </div>
      {progress}
      {hits.length ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4" aria-hidden /> Lines that break the channel&apos;s content rules
          </p>
          <ul className="mt-2 flex flex-col gap-3">
            {hits.map((h) => (
              <li key={h.lineIndex} className="flex flex-col gap-2 text-sm">
                <span>
                  “{h.line}” — {mentionsSentence(h.labels)}
                </span>
                {rewrite(h.lineIndex, h.line)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <label>
        <span className="mb-1 block text-sm font-medium">Script (lines starting with # are chapter headings)</span>
        <textarea className={cn(inputClass, "min-h-80 py-2 font-mono text-sm")} value={text} onChange={(e) => setText(e.target.value)} disabled={readOnly} />
      </label>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{lengthLine(words, ch)}</p>
      <Button className="self-start" variant="secondary" loading={pending} disabled={readOnly || text === s.state.script} onClick={() => run(() => saveScriptAction(s.id, text))}>
        Save script
      </Button>
      {s.state.facts.length ? (
        <div>
          <h3 className="text-sm font-semibold">Facts to check ({s.state.facts.length})</h3>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {s.state.facts.map((f, i) => (
              <li key={i}>{f.claim}</li>
            ))}
          </ol>
          <p className="mt-1 text-xs text-zinc-500">These go to the video&apos;s Fact check when you create it.</p>
        </div>
      ) : null}
    </>
  );
}

function StepSimilarity({ data, pending, run, readOnly, rewrite, onCheck, progress }: StepProps & { rewrite: (lineIndex: number) => ReactNode; onCheck: () => void; progress: ReactNode }) {
  const s = data.session!;
  const sim = s.state.similarity;
  const line = similarityLine(sim);
  const rows = openMatches(sim);
  const hasTranscripts = data.videos.some((v) => v.picked && v.hasTranscript);
  return (
    <>
      {!hasTranscripts ? <p className="text-sm text-zinc-500">Add competitor transcripts in step 2 to compare.</p> : null}
      {line ? <p className={cn("text-sm font-medium", line.tone === "green" ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400")}>{line.text}</p> : null}
      {progress}
      {rows.length ? (
        <ul className="flex flex-col gap-3">
          {rows.map((m) => (
            <li key={m.line_index} className="rounded-lg border border-amber-500/40 p-3">
              <div className="grid gap-2 md:grid-cols-2">
                <div>
                  <p className="text-xs font-medium uppercase text-zinc-500">Your line</p>
                  <p className="text-sm">{m.line}</p>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase text-zinc-500">Competitor&apos;s line</p>
                  <p className="text-sm">{m.competitor_line}</p>
                  <p className="text-xs text-zinc-500">{m.title}</p>
                </div>
              </div>
              <p className="mt-2 text-sm font-medium">{m.percent}% alike{m.run >= 6 ? ` · ${m.run} words in a row are the same` : ""}</p>
              <div className="mt-2 flex flex-wrap items-start gap-3">
                {rewrite(m.line_index)}
                <Button variant="ghost" disabled={readOnly} onClick={() => run(() => ignoreMatchAction(s.id, m.line_index))}>
                  Ignore
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {hasTranscripts && data.worker ? (
        <div className="flex flex-col items-start gap-1">
          <Button variant="secondary" onClick={onCheck} loading={pending} disabled={readOnly || !s.state.script.trim()}>
            Check again
          </Button>
          <span className="text-xs text-green-700 dark:text-green-400">Free</span>
        </div>
      ) : null}
    </>
  );
}

function StepCreate({ data, pending, run, readOnly }: StepProps) {
  const router = useRouter();
  const s = data.session;
  const ch = { min_length_seconds: 0, min_words: data.channel.minWords, words_per_minute: data.channel.wpm };
  const script = s ? s.state.script || joinParts(s.state.part1, s.state.part2) : "";
  const check = s ? createVideoCheck(script, ch, s.state.titles) : ({ ok: false, reason: "Search YouTube first (step 1)." } as const);
  const words = scriptWords(script);
  return (
    <StepCard n={7} title="Create video" hint="Makes a video with this script, the 3 titles and the facts to check.">
      <p className="text-sm">
        Script: {words.toLocaleString("en-IN")} words · this channel needs at least {data.channel.minWords.toLocaleString("en-IN")}.
      </p>
      {s?.projectId ? (
        <Link href={`/projects/${s.projectId}`} className="inline-flex min-h-11 items-center self-start rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
          Open the video
        </Link>
      ) : (
        <>
          <Button
            className="self-start"
            loading={pending}
            disabled={readOnly || !check.ok}
            onClick={() => s && run(() => createVideoAction(s.id), (d) => d?.projectId && router.push(`/projects/${d.projectId}`))}
          >
            Create video
          </Button>
          {!check.ok ? <p className="text-sm text-zinc-500">{check.reason}</p> : null}
        </>
      )}
    </StepCard>
  );
}
