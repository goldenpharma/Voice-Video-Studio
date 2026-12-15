"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, FileText, Film, Lock, Scissors, Send, ThumbsUp, XCircle } from "lucide-react";
import { openBuiltVideoAction } from "@/app/(app)/edit-by-text/actions";
import { openShortsSourceAction } from "@/app/(app)/shorts/actions";
import { Button, Card, CardHint, CardTitle, CostTag, Dialog, NotConnected, Pill, inputClass, useToast } from "@/components/ui";
import { paintAllAction } from "@/app/(app)/projects/[id]/ai-actions";
import { paintedLine } from "@/lib/ai-core";
import { formatINR } from "@/lib/format";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import type { JobView } from "@/lib/jobs-core";
import {
  clock,
  deleteCountdown,
  sampleLengthText,
  sizeText,
  timeLeft,
  type AutoCheck,
} from "@/lib/render-core";
import type { BuildView, RenderCardView } from "@/lib/render";
import { SoundControls } from "@/components/build/SoundControls";
import {
  approveSampleAction,
  askSampleChangesAction,
  buildFullAction,
  buildSampleAction,
  markDownloadedAction,
  renderUrlAction,
  sendSampleAction,
} from "@/app/(app)/projects/[id]/build-actions";

type Props = { projectId: string; data: BuildView; workerOn: boolean; isOwner: boolean; readOnly: boolean };

function Tick({ ok, children, testId }: { ok: boolean; children: React.ReactNode; testId?: string }) {
  return (
    <li className="flex items-start gap-2 text-sm" data-testid={testId}>
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />}
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}

function ChecksList({ checks, keys }: { checks: AutoCheck[]; keys?: string[] }) {
  const shown = keys ? checks.filter((c) => keys.includes(c.key)) : checks;
  if (!shown.length) return null;
  return (
    <ul className="mt-3 space-y-1" data-testid="render-checks">
      {shown.map((c) => (
        <Tick key={c.key} ok={c.ok}>
          {c.line}
        </Tick>
      ))}
    </ul>
  );
}

function useVideoUrl(projectId: string, renderId: string | null, ready: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    setDownloadUrl(null);
    setError(null);
    if (!renderId || !ready) return;
    let live = true;
    void renderUrlAction(projectId, renderId).then((r) => {
      if (!live) return;
      if (r.ok && r.data) {
        setUrl(r.data.url);
        setDownloadUrl(r.data.downloadUrl);
      }
      else if (!r.ok) setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [projectId, renderId, ready]);
  return { url, downloadUrl, error };
}

function Player({ url, error, testId }: { url: string | null; error: string | null; testId: string }) {
  if (error) return <p className="mt-3 text-sm text-accent">{error}</p>;
  if (!url) return <div className="mt-3 aspect-video w-full animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" aria-label="Loading the video" />;
  return <video data-testid={testId} className="mt-3 aspect-video w-full rounded-lg bg-black" src={url} controls preload="metadata" playsInline />;
}

// ---------------------------------------------------------------- readiness

/** "AI pictures: 96 of 120 painted" + Paint all missing (one confirm with the total; stops at the budget by itself). */
function PaintAllLine({ projectId, data, isOwner, readOnly }: { projectId: string; data: BuildView; isOwner: boolean; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const r = data.readiness;
  const clipsMissing = r.ai.missing.filter((m) => m.need === "ai_clip");
  const q = r.paint;
  const allPainted = r.aiPictures.ready >= r.aiPictures.needed;
  const take = q ? Math.min(q.fits, q.missing) : 0;
  return (
    <>
      {r.aiPictures.needed > 0 ? (
        <Tick ok={allPainted} testId="ready-ai">
          {paintedLine(r.aiPictures.ready, r.aiPictures.needed)}
          {!allPainted ? <span className="block text-xs text-zinc-500 dark:text-zinc-400">The sample shows a quiet card for scenes not painted yet; the full video needs every picture.</span> : null}
          {!allPainted && q ? (
            <span className="mt-2 flex flex-wrap items-center gap-2">
              {q.connected ? (
                <>
                  <Button size="sm" variant="secondary" disabled={readOnly || busy || Boolean(jobId) || q.missing === 0 || q.fits === 0} onClick={() => setConfirm(true)}>
                    Paint all missing
                  </Button>
                  <CostTag inr={q.totalInr} />
                  {q.fits < q.missing ? <span className="text-xs text-amber-700 dark:text-amber-400">Only {q.fits} of {q.missing} fit in this month&apos;s budget.</span> : null}
                  {q.budget?.line ? (
                    <span className={cn("block w-full text-xs", q.budget.level === "stopped" ? "text-accent" : "text-amber-700 dark:text-amber-400")} data-testid="paint-all-budget">
                      {q.budget.line}
                    </span>
                  ) : null}
                </>
              ) : (
                <NotConnected isOwner={isOwner} what="RunPod" />
              )}
            </span>
          ) : null}
          {jobId ? (
            <span className="mt-2 block">
              <JobProgress
                jobId={jobId}
                onFinished={() => {
                  setJobId(null);
                  router.refresh();
                }}
              />
            </span>
          ) : null}
        </Tick>
      ) : null}
      {clipsMissing.length ? (
        <Tick ok={false} testId="ready-ai-clips">
          AI clip not chosen yet in scene{clipsMissing.length > 1 ? "s" : ""} {clipsMissing.map((m) => m.idx).join(", ")} — make it and press Use on the Scenes tab.
        </Tick>
      ) : null}
      {q && confirm ? (
        <li className="list-none">
        <Dialog
          open={confirm}
          onClose={() => setConfirm(false)}
          title="Paint all missing pictures?"
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                Cancel
              </Button>
              <Button
                loading={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await paintAllAction(projectId);
                    if (!res.ok || !res.data) toast(res.ok ? "Could not start painting." : res.error, "error");
                    else {
                      setJobId(res.data.jobId);
                      toast(res.message ?? "Painting.", "ok");
                    }
                  } finally {
                    setBusy(false);
                    setConfirm(false);
                  }
                }}
              >
                Paint {take} — about {formatINR(Math.round(take * q.unitInr * 100) / 100)}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {q.missing} picture{q.missing === 1 ? "" : "s"} × {formatINR(q.unitInr)} = about {formatINR(q.totalInr)}.{q.leftInr !== null ? ` This month's budget left: ${formatINR(q.leftInr)}.` : ""}
          </p>
          {q.fits < q.missing ? <p className="text-sm text-amber-700 dark:text-amber-400">It stops by itself at the budget: {q.fits} will be painted and {q.missing - q.fits} left for later.</p> : null}
        </Dialog>
        </li>
      ) : null}
    </>
  );
}

function ReadinessCard({ projectId, data, isOwner = false, readOnly = false }: { projectId: string; data: BuildView; isOwner?: boolean; readOnly?: boolean }) {
  const r = data.readiness;
  const allMedia = r.media.needed === 0 || r.media.ready === r.media.needed;
  return (
    <Card data-testid="readiness-card">
      <CardTitle>Ready to build?</CardTitle>
      <ul className="mt-3 space-y-1">
        <Tick ok={r.planApproved} testId="ready-plan">
          Scene plan approved{r.planApproved ? "" : " — open the Scenes tab"}
        </Tick>
        <Tick ok={r.voiceAccepted} testId="ready-voice">
          Voiceover accepted{r.voiceAccepted ? "" : " — open the Voice tab"}
        </Tick>
        <Tick ok={allMedia} testId="ready-photos">
          Photos: {r.media.ready} of {r.media.needed} ready
          {!allMedia ? (
            <>
              {" — "}
              <Link href={`/projects/${projectId}?tab=photos`} className="font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
                open the Photos tab
              </Link>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                Missing in scene{r.media.missing.length > 1 ? "s" : ""} {r.media.missing.slice(0, 8).map((m) => m.idx).join(", ")}. The sample shows a grey “Photo missing” card; the full video needs every photo.
              </span>
            </>
          ) : null}
        </Tick>
        {r.ai.needed > 0 ? <PaintAllLine projectId={projectId} data={data} isOwner={isOwner} readOnly={readOnly} /> : null}
        {r.look === "cards" ? (
          <Tick ok={!r.footage.length} testId="ready-recordings">
            Recordings{r.footage.length ? "" : ": every footage scene has its side and section"}
            {r.footage.length ? (
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                {r.footage[0]} The sample shows a quiet panel; the full video needs every recording.
              </span>
            ) : null}
          </Tick>
        ) : null}
      </ul>
      {r.problem && r.planApproved && r.voiceAccepted ? <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">{r.problem}</p> : null}
    </Card>
  );
}

// ---------------------------------------------------------------- sound and music

// ---------------------------------------------------------------- step 5: the sample (STOP 2)

function SampleCard({ projectId, data, isOwner, readOnly, workerOn }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [comment, setComment] = useState("");
  const [asking, setAsking] = useState(false);
  const card = data.sample;
  const r = card?.render ?? null;
  const ready = Boolean(r && (r.status === "ready" || r.status === "approved" || r.status === "changes_asked") && r.video_path);
  const { url, downloadUrl, error } = useVideoUrl(projectId, r?.id ?? null, ready);
  const building = r?.status === "building";
  const canBuild = data.readiness.planApproved && data.readiness.voiceAccepted && !data.readiness.problem;
  const act = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return toast(res.error ?? "Something went wrong.", "error");
      toast(res.message ?? "Done.");
      setAsking(false);
      router.refresh();
    });

  return (
    <Card data-testid="sample-card">
      <div className="flex flex-wrap items-center gap-2">
        <CardTitle>2-minute sample (STOP 2)</CardTitle>
        {r?.status === "approved" ? <Pill tone="green">Approved</Pill> : r?.status === "changes_asked" ? <Pill tone="amber">Changes asked</Pill> : r?.status === "ready" ? <Pill tone="amber">{isOwner ? "Needs your approval" : "Waiting for the owner"}</Pill> : null}
      </div>
      <CardHint>Builds the first 2 minutes in full final quality.</CardHint>
      {!workerOn ? <NotConnected className="mt-3" isOwner={isOwner} what="Worker" /> : null}
      {readOnly ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button onClick={() => act(() => buildSampleAction(projectId))} disabled={!canBuild || !workerOn || building || pending} loading={pending && !r} data-testid="build-sample">
            <Film className="h-4 w-4" aria-hidden /> {r ? "Build sample again" : "Build 2-minute sample"}
          </Button>
          <CostTag inr={0} free />
        </div>
      )}
      {r?.status === "changes_asked" && r.change_comment ? (
        <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm" data-testid="sample-comment">
          <span className="font-medium">The owner asked for changes:</span> {r.change_comment}
        </p>
      ) : null}
      {building && card?.job ? (
        <div className="mt-4">
          <JobProgress key={card.job.id} jobId={card.job.id} initial={card.job} onFinished={() => router.refresh()} />
        </div>
      ) : null}
      {r?.status === "failed" && card?.failure ? (
        <div className="mt-3 rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm" data-testid="sample-failed">
          <p className="font-medium">{card.failure.what}</p>
          <p className="mt-1">{card.failure.try}</p>
        </div>
      ) : null}
      {ready && r ? (
        <>
          <Player url={url} error={error} testId="sample-player" />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="tabular-nums">Length {sampleLengthText(r.t_end)}</span>
            {downloadUrl ? (
              <a href={downloadUrl} download data-testid="download-link" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-200 px-3 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
                <Download className="h-4 w-4" aria-hidden /> Download sample
              </a>
            ) : null}
          </div>
          <ChecksList checks={r.auto_checks} keys={["av_sync", "spelling", "loudness", "labels"]} />
          {card?.sheetUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={card.sheetUrl} alt="Frames from the sample" className="mt-3 w-full rounded-lg border border-zinc-200 dark:border-zinc-800" data-testid="sample-sheet" />
          ) : null}
          {r.status === "ready" && !readOnly ? (
            isOwner ? (
              <div className="mt-4 space-y-2" data-testid="sample-owner">
                <div className="flex flex-wrap gap-2">
                  <Button variant="accent" onClick={() => act(() => approveSampleAction(projectId))} disabled={pending} data-testid="approve-sample">
                    <ThumbsUp className="h-4 w-4" aria-hidden /> Approve sample
                  </Button>
                  <Button variant="secondary" onClick={() => setAsking((v) => !v)} disabled={pending}>
                    Ask for changes
                  </Button>
                </div>
                {asking ? (
                  <div className="space-y-2">
                    <textarea className={cn(inputClass, "min-h-20")} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} placeholder="What should change?" aria-label="What should change?" />
                    <Button onClick={() => act(() => askSampleChangesAction(projectId, comment))} disabled={pending || !comment.trim()}>
                      Send back
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-2" data-testid="sample-editor">
                <Button variant="secondary" disabled>
                  Waiting for the owner
                </Button>
                <Button onClick={() => act(() => sendSampleAction(projectId))} disabled={pending}>
                  <Send className="h-4 w-4" aria-hidden /> Send to owner
                </Button>
              </div>
            )
          ) : null}
          {r.status === "approved" ? <p className="mt-3 text-sm text-green-700 dark:text-green-400">Approved{card?.approverName ? ` by ${card.approverName}` : ""}. Build the full video below.</p> : null}
        </>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------- step 6: the full video

/** Phase 13: opens the finished video in Edit by text (its words come from the voiceover's timings). */
function EditByTextButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      loading={pending}
      data-testid="edit-by-text"
      onClick={() =>
        start(async () => {
          const r = await openBuiltVideoAction(projectId);
          if (!r.ok || !r.data) return toast(r.ok ? "Could not open the video." : r.error, "error");
          router.push(`/edit-by-text/${r.data.editId}`);
        })
      }
    >
      <FileText className="h-4 w-4" aria-hidden /> Edit this video by text
    </Button>
  );
}

/** Phase 14: the full video's best 30–60 s moments as tall Shorts. */
function CutShortsButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      loading={pending}
      data-testid="cut-shorts"
      onClick={() =>
        start(async () => {
          const r = await openShortsSourceAction("project", projectId);
          if (!r.ok || !r.data) return toast(r.ok ? "Could not open Shorts." : r.error, "error");
          router.push(`/shorts/${r.data.sourceId}`);
        })
      }
    >
      <Scissors className="h-4 w-4" aria-hidden /> Cut Shorts
    </Button>
  );
}

function FullCard({ projectId, data, isOwner, readOnly, workerOn }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const card: RenderCardView | null = data.full;
  const r = card?.render ?? null;
  const ready = Boolean(r && r.status === "ready" && r.video_path);
  const { url, downloadUrl, error } = useVideoUrl(projectId, r?.id ?? null, ready);
  const building = r?.status === "building";
  const locked = !data.sampleApproved;
  const [downloaded, setDownloaded] = useState(Boolean(card?.downloadedAt));
  useEffect(() => setDownloaded(Boolean(card?.downloadedAt)), [card?.downloadedAt]);
  // Keep rule 2: until someone downloads it, the full video is never deleted.
  const countdown = downloaded ? deleteCountdown(card?.expiresAt, now) : null;
  const onDownload = () => {
    if (!r || downloaded) return;
    setDownloaded(true);
    void markDownloadedAction(projectId, r.id);
  };
  const [live, setLive] = useState<{ id: string; percent: number; startedAt: string | null } | null>(null);
  const liveJob = card?.job ? (live && live.id === card.job.id ? live : { id: card.job.id, percent: card.job.percent, startedAt: card.job.startedAt ?? null }) : null;
  const left = liveJob ? timeLeft(liveJob.percent, liveJob.startedAt, now) : null;
  const onJobUpdate = useCallback((j: JobView) => {
    setLive({ id: j.id, percent: j.percent, startedAt: j.startedAt ?? null });
    setNow(Date.now());
  }, []);
  const build = () =>
    start(async () => {
      const res = await buildFullAction(projectId);
      if (!res.ok) return toast(res.error, "error");
      toast(res.message ?? "Building.");
      router.refresh();
    });

  return (
    <Card data-testid="full-card">
      <CardTitle>Full video</CardTitle>
      {locked ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400" data-testid="full-locked">
          <Lock className="h-4 w-4" aria-hidden /> Approve the 2-minute sample first
        </p>
      ) : (
        <>
          {!workerOn ? <NotConnected className="mt-3" isOwner={isOwner} what="Worker" /> : null}
          {readOnly ? null : (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button onClick={build} disabled={!workerOn || building || pending} loading={pending} data-testid="build-full">
                <Film className="h-4 w-4" aria-hidden /> {r ? "Build again" : "Build full video"}
              </Button>
              <CostTag inr={0} free />
              {r ? <span className="text-xs text-zinc-500 dark:text-zinc-400">Only changed scenes are drawn again.</span> : null}
            </div>
          )}
        </>
      )}
      {building && card?.job ? (
        <div className="mt-4">
          <JobProgress key={card.job.id} jobId={card.job.id} initial={card.job} onFinished={() => router.refresh()} onUpdate={onJobUpdate} />
          {left ? <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{left}</p> : null}
        </div>
      ) : null}
      {r?.status === "failed" && card?.failure ? (
        <div className="mt-3 rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm" data-testid="full-failed">
          <p className="font-medium">{card.failure.what}</p>
          <p className="mt-1">{card.failure.try}</p>
        </div>
      ) : null}
      {ready && r ? (
        <>
          <Player url={url} error={error} testId="full-player" />
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="tabular-nums">Length {clock(r.duration_video)}</span>
            <span className="tabular-nums">Size {sizeText(r.bytes)}</span>
            {r.scenes_drawn !== null ? (
              <span className="text-zinc-500 dark:text-zinc-400">
                {r.scenes_drawn} scenes drawn, {r.scenes_reused ?? 0} reused
              </span>
            ) : null}
            {downloadUrl ? (
              <a href={downloadUrl} download onClick={onDownload} data-testid="download-link" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-200 px-3 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
                <Download className="h-4 w-4" aria-hidden /> Download video (MP4)
              </a>
            ) : null}
            {readOnly ? null : <EditByTextButton projectId={projectId} />}
            {readOnly ? null : <CutShortsButton projectId={projectId} />}
          </div>
          {!downloaded ? (
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300" data-testid="full-kept">
              Kept until you download it. The cleanup will not delete it before then.
            </p>
          ) : countdown ? (
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400" data-testid="full-countdown">
              Downloaded. {countdown}.
            </p>
          ) : null}
          <p className="mt-2 text-sm">
            <Link href={`/projects/${projectId}?tab=check`} className="font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
              Open the quality check
            </Link>
          </p>
        </>
      ) : null}
    </Card>
  );
}

/** Project → Build tab (Phase 9): readiness, sound + music, the 2-minute sample (STOP 2) and the full video. */
export function BuildPanel(props: Props) {
  return (
    <div className="space-y-4" data-testid="build-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
        <p className="text-sm">Watch the build on a timeline and fix any scene, caption, sound effect or the music.</p>
        <Link href={`/projects/${props.projectId}/editor`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500" data-testid="open-editor">
          <Film className="h-4 w-4" aria-hidden /> Open editor
        </Link>
      </div>
      <ReadinessCard projectId={props.projectId} data={props.data} isOwner={props.isOwner} readOnly={props.readOnly} />
      <SoundControls projectId={props.projectId} data={props.data} isOwner={props.isOwner} readOnly={props.readOnly} workerOn={props.workerOn} />
      <SampleCard {...props} />
      <FullCard {...props} />
    </div>
  );
}

