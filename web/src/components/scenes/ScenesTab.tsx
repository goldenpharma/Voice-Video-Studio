"use client";

import { LimitLine } from "@/components/ui/LimitLine";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Music, Volume2 } from "lucide-react";
import { Button, Card, CardHint, CardTitle, CostTag, Dialog, NotConnected, Pill, cn, inputClass, useToast, type PillTone } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { ContentCheckLine } from "@/components/content/ContentCheckLine";
import { SceneEditPanel } from "@/components/scenes/SceneEditPanel";
import { paintedEstimate } from "@/lib/ai-core";
import { checkContent } from "@/lib/content-check";
import { formatDuration } from "@/lib/format";
import { LOOK_LABELS, LOOKS } from "@/lib/channels-core";
import { KIND_LABELS, SFX_LABELS } from "@/lib/scenes/schema";
import { NEED_LABELS, type Need } from "@/lib/scenes/needs";
import { SCENE_FILTERS, checkSceneLine, matchesFilter, parseClock, timeLabel, type SceneFilter } from "@/lib/scenes/ui";
import type { ScenesView, SceneItem } from "@/lib/scenes";
import {
  addSceneAction,
  approveScenePlanAction,
  askSceneChangesAction,
  mergeSceneAction,
  planScenesAction,
  redoSceneAction,
  saveSceneAction,
  sendScenePlanAction,
  splitSceneAction,
  switchToPhotoAction,
  syncSceneJobAction,
} from "@/app/(app)/projects/[id]/scenes-actions";

type Res<T> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  planning: { label: "Planning", tone: "indigo" },
  draft: { label: "Draft", tone: "grey" },
  awaiting_owner: { label: "Waiting for owner", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  changes_asked: { label: "Changes asked", tone: "red" },
};

const STYLES = [
  { id: "stick", label: "Stick figures" },
  { id: "round_head", label: "Round-head characters" },
  { id: "none", label: "No characters" },
] as const;

const CHECK_TONE = { ok: "border-green-600/40 text-green-700 dark:text-green-400", red: "border-accent/60 bg-accent/10 text-accent", amber: "border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300" } as const;

/** Project → Scenes tab (Phase 7, step 4 = STOP 1). */
export function ScenesTab({ projectId, data, isOwner, workerOn, readOnly }: { projectId: string; data: ScenesView; isOwner: boolean; workerOn: boolean; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const plan = data.plan;
  const [look, setLook] = useState(data.look);
  const [paintedStyle, setPaintedStyle] = useState<string>(data.painted.style ?? "");
  const [style, setStyle] = useState(data.characterStyle);
  const [musicOn, setMusicOn] = useState(data.musicOn);
  const [notes, setNotes] = useState(plan?.notes ?? "");
  const [planJob, setPlanJob] = useState<string | null>(data.job?.id ?? null);
  // The plan buttons wait only while Claude is really planning; a failed or stopped job frees them again.
  const [planRunning, setPlanRunning] = useState<boolean>(Boolean(data.job && (data.job.status === "queued" || data.job.status === "running")));
  const planBusy = Boolean(planJob) && planRunning;
  const [redoJobs, setRedoJobs] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<SceneFilter>("all");
  // "Jump to scene" from a red check: shows every scene, then scrolls to it and outlines it for a moment.
  const [jump, setJump] = useState<{ idx: number; n: number } | null>(null);
  const jumpTo = useCallback((idx: number) => {
    setFilter("all");
    setJump((j) => ({ idx, n: (j?.n ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!jump) return;
    const el = document.getElementById(`scene-${jump.idx}`);
    if (!el) return;
    const d = el.closest("details");
    if (d && !d.open) d.open = true;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.focus({ preventScroll: true });
    const t = setTimeout(() => setJump(null), 2500);
    return () => clearTimeout(t);
  }, [jump]);
  const [editing, setEditing] = useState<SceneItem | null>(null);
  const [redoFor, setRedoFor] = useState<SceneItem | null>(null);
  const [hint, setHint] = useState("");
  const [changesOpen, setChangesOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [addAt, setAddAt] = useState("");
  const [showPlanCard, setShowPlanCard] = useState(!plan);

  const act = useCallback(
    <T,>(fn: () => Promise<Res<T>>, after?: (d: T | undefined) => void) =>
      start(async () => {
        const r = await fn();
        if (!r.ok) return toast(r.error, "error");
        if (r.message) toast(r.message);
        after?.(r.data);
        router.refresh();
      }),
    [router, toast],
  );

  const synced = useCallback(
    async (jobId: string, kind: "plan" | "redo") => {
      await syncSceneJobAction(projectId, jobId, kind);
      router.refresh();
    },
    [projectId, router],
  );

  const notesCheck = checkContent(notes);
  const approved = plan?.status === "approved";
  const canPlan = data.ready.ok && !readOnly;
  const chapters = data.chapters;
  const shown = useMemo(() => data.scenes.filter((s) => matchesFilter(s, filter)), [data.scenes, filter]);
  const blocking = data.blocking;
  const waiting = data.step4 === "needs_owner";

  const claudeGate = (node: React.ReactNode) => {
    if (!workerOn) return <NotConnected isOwner={isOwner} what="Worker" />;
    if (!data.claude.connected) return <NotConnected isOwner={isOwner} what="Claude" />;
    return node;
  };

  const planCard = (
    <Card>
      <CardTitle>{plan ? "Plan the scenes again" : "Plan the scenes"}</CardTitle>
      <CardHint>Claude reads the timed script and proposes what to show for every sentence. You see the cost first.</CardHint>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Look</span>
          <select className={inputClass} value={look} disabled={approved || readOnly} onChange={(e) => setLook(e.target.value as typeof look)}>
            {LOOKS.map((l) => (
              <option key={l} value={l}>
                {LOOK_LABELS[l]}
              </option>
            ))}
          </select>
          {approved ? <span className="mt-1 block text-xs text-zinc-500">The look is fixed after approval. Planning again needs the owner&apos;s OK again.</span> : null}
        </label>
        {look === "doodle" ? (
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium">Doodle character style</legend>
            <div className="flex flex-wrap gap-2">
              {STYLES.map((s) => (
                <label key={s.id} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3", style === s.id ? "border-indigo-600 bg-indigo-600/10" : "border-zinc-300 dark:border-zinc-700")}>
                  <input type="radio" name="character-style" value={s.id} checked={style === s.id} disabled={readOnly} onChange={() => setStyle(s.id)} />
                  {s.label}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        {look === "painted" ? (
          <div className="text-sm sm:col-span-2" data-testid="painted-style">
            <label className="block">
              <span className="mb-1 block font-medium">Painting style for the whole video</span>
              <select className={inputClass} value={paintedStyle} disabled={approved || readOnly} onChange={(e) => setPaintedStyle(e.target.value)}>
                {data.painted.styles.map((s) => (
                  <option key={s.slug} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-1 text-zinc-600 dark:text-zinc-400" data-testid="painted-estimate">
              {paintedEstimate(data.painted.pictures, data.painted.unitInr, data.painted.leftInr)}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Real products and buildings still use real photos. Pictures are paid when they are painted, after the plan is approved.</p>
          </div>
        ) : null}
        <p className="text-sm">
          <span className="font-medium">AI clips allowed in this video: {data.aiClipCap}</span>
          <span className="block text-xs text-zinc-500 dark:text-zinc-400">{isOwner ? "Change it in Settings → Budget." : "Set by the owner in Settings."}</span>
        </p>
        <fieldset className="text-sm">
          <legend className="mb-1 font-medium">Background music</legend>
          <div className="flex gap-2">
            {[false, true].map((v) => (
              <label key={String(v)} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3", musicOn === v ? "border-indigo-600 bg-indigo-600/10" : "border-zinc-300 dark:border-zinc-700")}>
                <input type="radio" name="music" checked={musicOn === v} disabled={readOnly} onChange={() => setMusicOn(v)} />
                {v ? "On" : "Off"}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <label className="mt-4 block text-sm">
        <span className="mb-1 block font-medium">Anything special?</span>
        <textarea className={`${inputClass} min-h-20 py-2`} value={notes} maxLength={2000} disabled={readOnly} placeholder="e.g. Use real photos for every phone" onChange={(e) => setNotes(e.target.value)} />
      </label>
      <ContentCheckLine check={notesCheck} />
      {data.claude.line ? <LimitLine className="mt-3" tone={data.claude.line.tone} text={data.claude.line.text} /> : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {claudeGate(
          <>
            <Button
              disabled={!canPlan || pending || Boolean(notesCheck.message) || data.claude.stopped || planBusy}
              loading={pending}
              onClick={() => act(() => planScenesAction(projectId, { look, characterStyle: style, musicOn, notes, paintedStyle: look === "painted" ? paintedStyle : null }), (d) => d?.jobId && (setPlanJob(d.jobId), setPlanRunning(true), setShowPlanCard(false)))}
            >
              Plan scenes with Claude
            </Button>
            {data.ready.ok ? <CostTag inr={data.costs.plan} /> : null}
          </>,
        )}
        <Button variant="secondary" disabled={!canPlan || pending || planBusy || data.scenes.length > 0} onClick={() => act(() => addSceneAction(projectId, null, { look, characterStyle: style, musicOn }))}>
          Start by hand
        </Button>
      </div>
      {!data.ready.ok ? <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{data.ready.reason}</p> : null}
    </Card>
  );

  const summaryCard = plan ? (
    <Card className="border-2 border-accent/40">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Plan summary — STOP 1</CardTitle>
          <CardHint>Version {plan.version}. The owner approves this before anything is built.</CardHint>
        </div>
        <Pill tone={STATUS[plan.status]?.tone ?? "grey"}>{STATUS[plan.status]?.label ?? plan.status}</Pill>
      </div>
      {data.summary.length ? (
        <ol className="mt-3 space-y-1 text-sm" aria-label="Plan summary">
          {data.summary.map((l, k) => (
            <li key={k} className="break-words">
              {l}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-zinc-500">No scenes yet.</p>
      )}
      {plan.status === "changes_asked" && plan.changes_comment ? (
        <p className="mt-3 rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent">
          <span className="font-medium">The owner asked for changes: </span>
          {plan.changes_comment}
        </p>
      ) : null}
      {plan.status === "awaiting_owner" && plan.approved_at ? <p className="mt-3 rounded-lg bg-amber-500/15 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">This changes the approved plan — needs the owner&apos;s OK again.</p> : null}
      {blocking && data.scenes.length ? <p className="mt-3 text-sm text-accent">{blocking}</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {isOwner ? (
          <>
            <Button variant="accent" disabled={readOnly || pending || approved || Boolean(blocking)} loading={pending} onClick={() => act(() => approveScenePlanAction(projectId))}>
              Approve scene plan
            </Button>
            <Button variant="secondary" disabled={readOnly || pending || approved || !waiting} onClick={() => setChangesOpen(true)}>
              Ask for changes
            </Button>
          </>
        ) : (
          <>
            <Button variant="accent" disabled aria-describedby="scenes-waiting">
              Approve scene plan
            </Button>
            <Button variant="secondary" disabled>
              Ask for changes
            </Button>
            <span id="scenes-waiting" className="text-sm text-zinc-500 dark:text-zinc-400">
              Waiting for the owner
            </span>
          </>
        )}
        {!approved && !waiting ? (
          <Button variant={isOwner ? "ghost" : "primary"} disabled={readOnly || pending || Boolean(blocking)} onClick={() => act(() => sendScenePlanAction(projectId))}>
            Send to owner for approval
          </Button>
        ) : null}
        {approved ? (
          <Pill tone="green">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Step 4 done
          </Pill>
        ) : null}
      </div>
    </Card>
  ) : null;

  const checksStrip = data.checks.length ? (
    <ul className="flex flex-wrap gap-2" aria-label="Checks">
      {data.checks.map((c) => {
        const body = (
          <>
            {c.level === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />}
            <span>
              {c.text}
              {checkSceneLine(c)}
            </span>
          </>
        );
        const jumpable = c.level !== "ok" && c.scenes.length > 0;
        return (
          <li key={c.id}>
            {jumpable ? (
              <button
                type="button"
                onClick={() => jumpTo(c.scenes[0]!)}
                aria-label={`${c.text}${checkSceneLine(c)} — go to scene ${c.scenes[0]}`}
                className={cn("flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-left text-sm", CHECK_TONE[c.level])}
                data-testid="check-jump"
              >
                {body}
              </button>
            ) : (
              <span className={cn("flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm", CHECK_TONE[c.level])}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  ) : null;

  const row = (s: SceneItem) => {
    const sfx = Array.isArray(s.spec.sfx) ? (s.spec.sfx as { name?: string }[]).map((e) => SFX_LABELS[e?.name ?? ""] ?? e?.name).filter(Boolean) : [];
    const redo = redoJobs[s.id];
    return (
      <li
        key={s.id}
        id={`scene-${s.idx}`}
        tabIndex={-1}
        className={cn("scroll-mt-4 rounded-xl border border-zinc-200 p-3 outline-none dark:border-zinc-800", jump?.idx === s.idx && "ring-2 ring-accent")}
        data-testid="scene-row"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-heading text-lg">{s.idx}</span>
          <span className="text-sm text-zinc-500 dark:text-zinc-400">{timeLabel(s.t0, s.t1)}</span>
          <Pill tone="indigo">{KIND_LABELS[s.kind] ?? s.kind}</Pill>
          {s.needs.map((nd) => (
            <button
              key={nd}
              type="button"
              disabled={readOnly}
              onClick={() => setEditing(s)}
              aria-label={`${NEED_LABELS[nd as Need] ?? nd} — fix scene ${s.idx}`}
              className="inline-flex min-h-11 items-center disabled:cursor-default"
            >
              <Pill tone={nd === "attention" ? "red" : "amber"}>{NEED_LABELS[nd as Need] ?? nd}</Pill>
            </button>
          ))}
          {sfx.length ? (
            <Pill>
              <Volume2 className="h-3.5 w-3.5" aria-hidden /> {sfx.join(", ")}
            </Pill>
          ) : null}
        </div>
        <p className="mt-1 break-words text-sm italic text-zinc-600 dark:text-zinc-300">{s.words || "(no words)"}</p>
        {s.description ? <p className="mt-1 break-words text-sm">{s.description}</p> : null}
        {redo ? (
          <div className="mt-2">
            <JobProgress
              jobId={redo}
              onFinished={() => {
                void synced(redo, "redo");
                setRedoJobs((j) => {
                  const next = { ...j };
                  delete next[s.id];
                  return next;
                });
              }}
            />
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={readOnly} onClick={() => setEditing(s)}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" disabled={readOnly || pending} onClick={() => act(() => splitSceneAction(projectId, s.id))}>
            Split
          </Button>
          <Button size="sm" variant="ghost" disabled={readOnly || pending} onClick={() => act(() => mergeSceneAction(projectId, s.id))}>
            Merge with next
          </Button>
          {workerOn && data.claude.connected ? (
            <Button size="sm" variant="ghost" disabled={readOnly || pending || Boolean(redo) || data.claude.stopped} onClick={() => (setHint(""), setRedoFor(s))}>
              Ask Claude to redo this scene
            </Button>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      {summaryCard}
      {planJob ? (
        <JobProgress
          jobId={planJob}
          initial={data.job && data.job.id === planJob ? data.job : null}
          onFinished={(j) => {
            void synced(planJob, "plan");
            setPlanRunning(false);
            if (j.status === "done") setPlanJob(null);
          }}
        />
      ) : null}
      {data.planFailed ? (
        <Card className="border-accent/40">
          <p className="font-medium">{data.job?.errorWhat || "Claude could not finish the plan."}</p>
          <p className="mt-1 text-sm">{data.job?.errorTry || "Try this instead: plan one chapter at a time with 'Plan this chapter', or add scenes by hand."}</p>
        </Card>
      ) : null}
      {showPlanCard || !plan ? (
        planCard
      ) : (
        <Button variant="ghost" onClick={() => setShowPlanCard(true)} disabled={readOnly}>
          <ChevronDown className="h-4 w-4" aria-hidden /> Plan the whole video again
        </Button>
      )}

      {plan ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Scenes</CardTitle>
              <CardHint>
                {data.scenes.length} scenes · {formatDuration(data.duration)} · {LOOK_LABELS[plan.look]}
                {plan.music_on ? (
                  <>
                    {" "}
                    · <Music className="inline h-3.5 w-3.5" aria-hidden /> music on
                  </>
                ) : null}
              </CardHint>
            </div>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const t = parseClock(addAt);
                if (t === null) return toast("Type a time like 1:05.", "error");
                act(() => addSceneAction(projectId, t), () => setAddAt(""));
              }}
            >
              <label className="text-sm">
                <span className="mb-1 block font-medium">Add scene by hand at</span>
                <input className={`${inputClass} w-28`} value={addAt} placeholder="1:05" disabled={readOnly} onChange={(e) => setAddAt(e.target.value)} inputMode="decimal" />
              </label>
              <Button type="submit" variant="secondary" disabled={readOnly || pending || !data.scenes.length}>
                Add scene
              </Button>
            </form>
          </div>
          <div className="mt-3">{checksStrip}</div>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Show scenes">
            {SCENE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn("min-h-11 rounded-full border px-3 text-sm", filter === f.id ? "border-indigo-600 bg-indigo-600 text-white" : "border-zinc-300 dark:border-zinc-700")}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="mt-4 space-y-3">
            {chapters.map((c) => {
              const list = shown.filter((s) => s.chapter_no === c.no);
              const all = data.scenes.filter((s) => s.chapter_no === c.no);
              return (
                <details key={c.no} open className="rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 p-3">
                    <span className="font-medium">
                      Chapter {c.no}: {c.title}
                    </span>
                    <span className="flex items-center gap-1 text-sm text-zinc-500 dark:text-zinc-400">
                      <Clock className="h-3.5 w-3.5" aria-hidden /> {formatDuration(c.t0)} · {all.length} scenes
                    </span>
                  </summary>
                  <div className="space-y-2 px-3 pb-3">
                    {workerOn && data.claude.connected ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={readOnly || pending || planBusy || data.claude.stopped || !data.ready.ok}
                          onClick={() => act(() => planScenesAction(projectId, { look: plan.look, characterStyle: plan.character_style, musicOn: plan.music_on, notes: plan.notes, chapterNo: c.no }), (d) => d?.jobId && (setPlanJob(d.jobId), setPlanRunning(true)))}
                        >
                          Plan this chapter
                        </Button>
                        <CostTag inr={data.costs.chapters[c.no] ?? 0} />
                      </div>
                    ) : null}
                    {list.length ? <ul className="space-y-2">{list.map(row)}</ul> : <p className="text-sm text-zinc-500">{all.length ? "No scenes match this filter." : "No scenes in this chapter yet."}</p>}
                  </div>
                </details>
              );
            })}
          </div>
        </Card>
      ) : null}

      {editing ? (
        <SceneEditPanel
          key={editing.id}
          open
          onClose={() => setEditing(null)}
          scene={editing}
          look={plan?.look ?? data.look}
          kinds={data.kinds}
          script={data.script}
          brandTerms={data.brandTerms}
          products={data.products}
          saving={pending}
          readOnly={readOnly}
          onSave={(patch) => act(() => saveSceneAction(projectId, editing.id, patch), () => setEditing(null))}
          onSwitchToPhoto={() => act(() => switchToPhotoAction(projectId, editing.id), () => setEditing(null))}
          projectId={projectId}
          sides={data.sides}
          wordTimes={data.wordTimes}
          workerOn={workerOn}
          isOwner={isOwner}
        />
      ) : null}

      <Dialog
        open={Boolean(redoFor)}
        onClose={() => setRedoFor(null)}
        title={redoFor ? `Ask Claude to redo scene ${redoFor.idx}` : "Redo"}
        footer={
          <>
            <CostTag inr={data.costs.redo} />
            <Button
              loading={pending}
              disabled={Boolean(checkContent(hint).message)}
              onClick={() => {
                const s = redoFor!;
                act(() => redoSceneAction(projectId, s.id, hint), (d) => {
                  if (d?.jobId) setRedoJobs((j) => ({ ...j, [s.id]: d.jobId }));
                  setRedoFor(null);
                });
              }}
            >
              Ask Claude
            </Button>
          </>
        }
      >
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Hint (optional)</span>
          <textarea className={`${inputClass} min-h-20 py-2`} value={hint} maxLength={500} placeholder="e.g. Show it as a chart instead" onChange={(e) => setHint(e.target.value)} />
        </label>
        <ContentCheckLine check={checkContent(hint)} />
      </Dialog>

      <Dialog
        open={changesOpen}
        onClose={() => setChangesOpen(false)}
        title="Ask for changes"
        footer={
          <Button
            loading={pending}
            disabled={!comment.trim()}
            onClick={() =>
              act(() => askSceneChangesAction(projectId, comment), () => {
                setChangesOpen(false);
                setComment("");
              })
            }
          >
            Send back
          </Button>
        }
      >
        <label className="block text-sm">
          <span className="mb-1 block font-medium">What should change?</span>
          <textarea className={`${inputClass} min-h-24 py-2`} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} />
        </label>
      </Dialog>
    </div>
  );
}
