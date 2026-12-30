/**
 * Auto video engine (Phase A1): moves one saved run through its stages. Pure — every database call, job call and
 * notification goes through `EngineDeps`, so the whole state machine is tested with fakes.
 *
 * Rules: one driver at a time (a 60-second lease on the run row); each stage gets 3 tries (owner rule G4); after the
 * third failure the run stops as Failed, says what failed and what to try instead, and the owner is told once.
 * advanceRun never throws: it is called from job callbacks and the cron, which must never break.
 */

import { logError } from "@/lib/log";
import {
  DEFAULT_STAGE_MINUTES,
  MAX_TRIES,
  STAGE_TEXT,
  isStageId,
  nextStage,
  type RunOptions,
  type RunStatus,
  type StageActor,
  type StageContext,
  type StageDef,
  type StageId,
  type StagePoll,
} from "@/lib/auto/stages-core";

export type RunRow = {
  id: string;
  project_id: string;
  prompt: string;
  options: RunOptions;
  status: RunStatus;
  stage: string;
  stage_attempt: number;
  stage_job_id: string | null;
  stage_started_at: string | null;
  stage_detail: Record<string, unknown> | null;
  cap_inr: number;
  fail_what: string | null;
  fail_try: string | null;
  lease_until: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

export const RUN_COLUMNS =
  "id, project_id, prompt, options, status, stage, stage_attempt, stage_job_id, stage_started_at, stage_detail, cap_inr, fail_what, fail_try, lease_until, created_by, created_at, updated_at, finished_at";

export type EventKind = "start" | "done" | "retry" | "fail" | "pause" | "resume" | "note";

export const LEASE_SECONDS = 60;
/** Most stage moves one advance makes (stops a run of instant stages from looping forever). */
export const MAX_STEPS_PER_ADVANCE = 40;

export class MissingTableError extends Error {
  constructor() {
    super("The auto video tables are not set up yet");
  }
}

/** True for a "table does not exist" answer from Postgres or the API (the migration may not be applied yet). */
export function isMissingTable(err: unknown): boolean {
  if (err instanceof MissingTableError) return true;
  const e = (err ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const msg = typeof e.message === "string" ? e.message : "";
  return code === "42P01" || code === "PGRST205" || /relation .* does not exist|could not find the table/i.test(msg);
}

export type EngineDeps = {
  now(): Date;
  /** Sets lease_until when the run is running and its lease is free; the row, or null when busy or not running. */
  takeLease(runId: string, now: Date, until: Date): Promise<RunRow | null>;
  releaseLease(runId: string): Promise<void>;
  loadRun(runId: string): Promise<RunRow | null>;
  /** Updates the run only if its status is still `onlyIfStatus`; true when a row changed. */
  updateRun(runId: string, patch: Partial<RunRow>, onlyIfStatus: RunStatus | RunStatus[]): Promise<boolean>;
  addEvent(runId: string, stage: string | null, kind: EventKind, message: string): Promise<void>;
  notifyOwner(n: { kind: "run_failed" | "run_ready" | "run_paused"; title: string; body: string; runId: string; projectId: string }): Promise<void>;
  cancelJob(jobId: string, actor: StageActor): Promise<void>;
  actorFor(run: RunRow): Promise<StageActor>;
  projectTitle(run: RunRow): Promise<string>;
  stages: Record<StageId, StageDef>;
};

export type AdvanceOutcome = "busy" | "missing" | "waiting" | "failed" | "ready" | "stopped" | "error";

function contextFor(run: RunRow, actor: StageActor): StageContext {
  const detail = run.stage_detail ?? {};
  return {
    runId: run.id,
    projectId: run.project_id,
    prompt: run.prompt,
    options: run.options,
    attempt: run.stage_attempt,
    jobId: run.stage_job_id,
    detail,
    lastFailure: typeof detail.last_failure === "string" ? detail.last_failure : null,
    actor,
  };
}

function plain(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/\.$/, "").slice(0, 300) || "Something went wrong";
}

/** Moves one run forward as far as it can go right now. Never throws. */
export async function advanceRun(deps: EngineDeps, runId: string): Promise<AdvanceOutcome> {
  let leased = false;
  try {
    const now = deps.now();
    let run = await deps.takeLease(runId, now, new Date(now.getTime() + LEASE_SECONDS * 1000));
    if (!run) return "busy";
    leased = true;
    const actor = await deps.actorFor(run);

    for (let step = 0; step < MAX_STEPS_PER_ADVANCE; step++) {
      if (!isStageId(run.stage)) {
        return await failForGood(deps, run, "This stage is unknown", "Stop this run and start a new one.");
      }
      const def = deps.stages[run.stage];
      const text = STAGE_TEXT[run.stage];

      if (!run.stage_started_at) {
        // Start (or restart) the stage.
        let started: Awaited<ReturnType<StageDef["start"]>>;
        try {
          started = await def.start(contextFor(run, actor));
        } catch (e) {
          logError("auto.stage.start", e, { runId, stage: run.stage, attempt: run.stage_attempt });
          started = { fail: "Something went wrong while starting it" };
        }
        if ("fail" in started) {
          const r = await stageFailed(deps, run, def, plain(started.fail));
          if (r.stop) return r.outcome;
          run = r.run;
          continue;
        }
        const patch: Partial<RunRow> = {
          stage_job_id: started.jobId ?? null,
          stage_started_at: deps.now().toISOString(),
          stage_detail: { ...(run.stage_detail ?? {}), ...(started.detail ?? {}) },
          updated_at: deps.now().toISOString(),
        };
        if (!(await deps.updateRun(run.id, patch, "running"))) return "stopped";
        await deps.addEvent(run.id, run.stage, "start", run.stage_attempt > 1 ? `${text.label} — try ${run.stage_attempt} of ${MAX_TRIES}` : text.label);
        run = { ...run, ...patch };
      }

      // Check the stage.
      let polled: StagePoll;
      const limitMin = def.maxMinutes ?? DEFAULT_STAGE_MINUTES;
      const startedMs = new Date(run.stage_started_at!).getTime();
      try {
        polled = await def.poll(contextFor(run, actor));
      } catch (e) {
        logError("auto.stage.poll", e, { runId, stage: run.stage, attempt: run.stage_attempt });
        polled = { fail: "Something went wrong while checking it" };
      }
      if ((polled === "waiting" || (typeof polled === "object" && "waiting" in polled)) && Number.isFinite(startedMs) && deps.now().getTime() - startedMs > limitMin * 60_000) {
        polled = { fail: `It took longer than ${limitMin} minutes` };
        if (run.stage_job_id) await deps.cancelJob(run.stage_job_id, actor).catch(() => null);
      }
      if (polled === "waiting") return "waiting";
      if (typeof polled === "object" && "waiting" in polled) {
        const patch: Partial<RunRow> = {
          stage_detail: { ...(run.stage_detail ?? {}), ...(polled.detail ?? {}) },
          ...(polled.jobId !== undefined ? { stage_job_id: polled.jobId } : {}),
          updated_at: deps.now().toISOString(),
        };
        if (!(await deps.updateRun(run.id, patch, "running"))) return "stopped";
        return "waiting";
      }
      if (polled !== "done") {
        const r = await stageFailed(deps, run, def, plain(polled.fail), polled.detail);
        if (r.stop) return r.outcome;
        run = r.run;
        continue;
      }

      // Done: on to the next stage, or the run is ready.
      await deps.addEvent(run.id, run.stage, "done", text.done);
      const next = nextStage(def.id);
      if (!next) {
        const at = deps.now().toISOString();
        if (!(await deps.updateRun(run.id, { status: "ready", finished_at: at, updated_at: at, fail_what: null, fail_try: null }, "running"))) return "stopped";
        return "ready";
      }
      const patch: Partial<RunRow> = {
        stage: next,
        stage_attempt: 1,
        stage_job_id: null,
        stage_started_at: null,
        stage_detail: {},
        updated_at: deps.now().toISOString(),
      };
      if (!(await deps.updateRun(run.id, patch, "running"))) return "stopped";
      run = { ...run, ...patch };
    }
    return "waiting";
  } catch (e) {
    if (isMissingTable(e)) return "missing";
    logError("auto.advance.core", e, { runId });
    return "error";
  } finally {
    if (leased) await deps.releaseLease(runId).catch(() => null);
  }
}

/** One failed try: retry (tries 1 and 2) or stop the run for good (try 3). */
async function stageFailed(
  deps: EngineDeps,
  run: RunRow,
  def: StageDef,
  what: string,
  extraDetail?: Record<string, unknown>,
): Promise<{ stop: true; outcome: AdvanceOutcome } | { stop: false; run: RunRow }> {
  const label = STAGE_TEXT[def.id].label;
  if (run.stage_attempt < MAX_TRIES) {
    const patch: Partial<RunRow> = {
      stage_attempt: run.stage_attempt + 1,
      stage_job_id: null,
      stage_started_at: null,
      stage_detail: { ...(run.stage_detail ?? {}), ...(extraDetail ?? {}), last_failure: what },
      updated_at: deps.now().toISOString(),
    };
    if (!(await deps.updateRun(run.id, patch, "running"))) return { stop: true, outcome: "stopped" };
    await deps.addEvent(run.id, run.stage, "retry", `${label} did not work (try ${run.stage_attempt} of ${MAX_TRIES}): ${what}. Trying again.`);
    return { stop: false, run: { ...run, ...patch } };
  }
  return { stop: true, outcome: await failForGood(deps, run, `${label}: ${what}`, def.tryInstead, extraDetail) };
}

async function failForGood(deps: EngineDeps, run: RunRow, what: string, tryInstead: string, extraDetail?: Record<string, unknown>): Promise<AdvanceOutcome> {
  const at = deps.now().toISOString();
  const patch: Partial<RunRow> = {
    status: "failed",
    fail_what: what,
    fail_try: tryInstead,
    stage_detail: { ...(run.stage_detail ?? {}), ...(extraDetail ?? {}), last_failure: what },
    updated_at: at,
  };
  // Only the driver that moves the run from running to failed tells the owner, so it happens once.
  if (!(await deps.updateRun(run.id, patch, "running"))) return "stopped";
  await deps.addEvent(run.id, run.stage, "fail", `Stopped after ${MAX_TRIES} tries. ${what}.`);
  const title = await deps.projectTitle(run).catch(() => "Your video");
  await deps
    .notifyOwner({
      kind: "run_failed",
      title: `Video from a prompt stopped: ${title}`,
      body: `${what}. Try this instead: ${tryInstead}`,
      runId: run.id,
      projectId: run.project_id,
    })
    .catch(() => null);
  return "failed";
}

export type ControlResult = { ok: true; message: string } | { ok: false; message: string };

function missingOr(e: unknown): ControlResult {
  return { ok: false, message: isMissingTable(e) ? "Videos from a prompt are not set up yet. The database update is waiting for the owner." : "Could not change the run. Try again." };
}

/** Pause: the stage's job (if any) keeps going; nothing new starts until Resume. */
export async function pauseRun(deps: EngineDeps, runId: string, actor: StageActor): Promise<ControlResult> {
  try {
    const run = await deps.loadRun(runId);
    if (!run) return { ok: false, message: "That run is not here." };
    if (run.status !== "running") return { ok: false, message: "Only a run that is working can be paused." };
    if (!(await deps.updateRun(runId, { status: "paused", updated_at: deps.now().toISOString() }, "running"))) return { ok: false, message: "The run changed just now. Reload the page." };
    await deps.addEvent(runId, run.stage, "pause", `Paused by ${actor.name}.`);
    return { ok: true, message: "Paused." };
  } catch (e) {
    return missingOr(e);
  }
}

/**
 * Resume (also "Try again" after a failure): the current stage starts again from try 1. A paused run whose stage job
 * is still going keeps that job and is simply checked again.
 */
export async function resumeRun(deps: EngineDeps, runId: string, actor: StageActor): Promise<ControlResult> {
  try {
    const run = await deps.loadRun(runId);
    if (!run) return { ok: false, message: "That run is not here." };
    if (run.status !== "paused" && run.status !== "failed") return { ok: false, message: "Only a paused or stopped run can carry on." };
    const keepJob = run.status === "paused" && Boolean(run.stage_started_at);
    const patch: Partial<RunRow> = {
      status: "running",
      stage_attempt: 1,
      fail_what: null,
      fail_try: null,
      lease_until: null,
      updated_at: deps.now().toISOString(),
      ...(keepJob ? {} : { stage_job_id: null, stage_started_at: null }),
    };
    if (!(await deps.updateRun(runId, patch, run.status))) return { ok: false, message: "The run changed just now. Reload the page." };
    await deps.addEvent(runId, run.stage, "resume", run.status === "failed" ? `${actor.name} pressed Try again.` : `Resumed by ${actor.name}.`);
    await advanceRun(deps, runId);
    return { ok: true, message: run.status === "failed" ? "Trying again." : "Carrying on." };
  } catch (e) {
    return missingOr(e);
  }
}

/** Stop for good: the stage's job is stopped too. The video and what was made so far stay. */
export async function cancelRun(deps: EngineDeps, runId: string, actor: StageActor): Promise<ControlResult> {
  try {
    const run = await deps.loadRun(runId);
    if (!run) return { ok: false, message: "That run is not here." };
    if (run.status === "ready" || run.status === "cancelled") return { ok: false, message: "This run has already ended." };
    const at = deps.now().toISOString();
    if (!(await deps.updateRun(runId, { status: "cancelled", finished_at: at, updated_at: at }, run.status))) return { ok: false, message: "The run changed just now. Reload the page." };
    if (run.stage_job_id) await deps.cancelJob(run.stage_job_id, actor).catch(() => null);
    await deps.addEvent(runId, run.stage, "note", `Stopped by ${actor.name}.`);
    return { ok: true, message: "Stopped." };
  } catch (e) {
    return missingOr(e);
  }
}

// ---------------------------------------------------------------- Starting a run

export const PROMPT_MIN = 10;
export const PROMPT_MAX = 2000;

/** A working title from the idea: its first line, at most 90 characters, cut at a word. */
export function titleFromPrompt(prompt: string): string {
  const line = prompt.replace(/\r/g, "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const clean = line.replace(/\s+/g, " ").replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  if (clean.length <= 90) return clean.replace(/[.!]+$/, "") || "Video from a prompt";
  const cut = clean.slice(0, 90);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[,;:.\-–—]+$/, "")}…`;
}

/** Target length default from the channel profile: the middle of its target range, in whole minutes (at least 1). */
export function defaultTargetMinutes(channel: { target_min_seconds: number; target_max_seconds: number; min_length_seconds: number }): number {
  const lo = Math.max(channel.target_min_seconds || 0, channel.min_length_seconds || 0);
  const hi = Math.max(lo, channel.target_max_seconds || 0);
  const mid = (lo + hi) / 2;
  return Math.max(1, Math.round(mid / 60));
}
