import "server-only";
import { logError, logged } from "@/lib/log";
import { z } from "zod";
import { studioDb } from "@/lib/supabase/service";
import { cancelJob, loadJob } from "@/lib/jobs";
import { createProject } from "@/lib/projects";
import { getChannelById } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { getVoiceRow } from "@/lib/voices";
import { notify } from "@/lib/notify";
import { LOOKS, type Look } from "@/lib/channels-core";
import type { Member } from "@/lib/members";
import { STAGES } from "@/lib/auto/stages";
import { projectSpend } from "@/lib/auto/stages/wiring";
import { readyMessage, type SpendBreakdown } from "@/lib/auto/package-core";
import {
  MissingTableError,
  PROMPT_MAX,
  PROMPT_MIN,
  RUN_COLUMNS,
  advanceRun as advanceCore,
  cancelRun as cancelCore,
  isMissingTable,
  pauseRun as pauseCore,
  resumeRun as resumeCore,
  titleFromPrompt,
  type AdvanceOutcome,
  type ControlResult,
  type EngineDeps,
  type EventKind,
  type RunRow,
} from "@/lib/auto/engine-core";
import { STAGE_TEXT, STATUS_TEXT, isStageId, runPercent, stageStates, type RunOptions, type RunStatus, type StageActor, type StageState } from "@/lib/auto/stages-core";

/** Server wiring for the auto video engine (Phase A1). The state machine itself is in engine-core.ts. */

function dbError(error: { code?: string; message?: string }): Error {
  return isMissingTable(error) ? new MissingTableError() : new Error("Could not reach the database");
}

function actorOf(m: { id: string; display_name: string; email: string }): StageActor {
  return { id: m.id, name: m.display_name || m.email };
}

export function engineDeps(): EngineDeps {
  const db = () => studioDb();
  return {
    now: () => new Date(),
    async takeLease(runId, now, until) {
      const { data, error } = await db()
        .from("auto_runs")
        .update({ lease_until: until.toISOString() })
        .eq("id", runId)
        .eq("status", "running")
        .or(`lease_until.is.null,lease_until.lt."${now.toISOString()}"`)
        .select(RUN_COLUMNS);
      if (error) throw dbError(error);
      return ((data ?? []) as RunRow[])[0] ?? null;
    },
    async releaseLease(runId) {
      await db().from("auto_runs").update({ lease_until: null }).eq("id", runId);
    },
    async loadRun(runId) {
      return loadRun(runId);
    },
    async updateRun(runId, patch, onlyIfStatus) {
      const statuses = Array.isArray(onlyIfStatus) ? onlyIfStatus : [onlyIfStatus];
      const { data, error } = await db().from("auto_runs").update(patch).eq("id", runId).in("status", statuses).select("id");
      if (error) throw dbError(error);
      return (data ?? []).length > 0;
    },
    async addEvent(runId, stage, kind, message) {
      const { error } = await db().from("auto_run_events").insert({ run_id: runId, stage, kind, message: message.slice(0, 1000) });
      if (error) throw dbError(error);
    },
    async notifyOwner(n) {
      await notify({ kind: n.kind, title: n.title, body: n.body, runId: n.runId, projectId: n.projectId, memberId: null });
    },
    async cancelJob(jobId, actor) {
      await cancelJob(jobId, actor);
    },
    async actorFor(run) {
      if (!run.created_by) return { id: "", name: "The owner" };
      const { data } = await db().from("members").select("id, display_name, email").eq("id", run.created_by).maybeSingle();
      return data ? actorOf(data as { id: string; display_name: string; email: string }) : { id: run.created_by, name: "The owner" };
    },
    async projectTitle(run) {
      const { data } = await db().from("projects").select("title").eq("id", run.project_id).maybeSingle();
      return (data as { title?: string } | null)?.title || "Your video";
    },
    stages: STAGES,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadRun(runId: string): Promise<RunRow | null> {
  if (!UUID.test(runId)) return null;
  const { data, error } = await studioDb().from("auto_runs").select(RUN_COLUMNS).eq("id", runId).maybeSingle();
  if (error) throw dbError(error);
  return (data as RunRow | null) ?? null;
}

/** Moves a run forward. Never throws. */
export async function advanceRun(runId: string): Promise<AdvanceOutcome> {
  try {
    return await advanceCore(engineDeps(), runId);
  } catch (e) {
    logError("auto.advance", e, { runId });
    return "error";
  }
}

export const pauseRun = (runId: string, by: Member): Promise<ControlResult> => pauseCore(engineDeps(), runId, actorOf(by));
export const resumeRun = (runId: string, by: Member): Promise<ControlResult> => resumeCore(engineDeps(), runId, actorOf(by));
export const cancelRun = (runId: string, by: Member): Promise<ControlResult> => cancelCore(engineDeps(), runId, actorOf(by));

// ---------------------------------------------------------------- Start

export const startInput = z.object({
  prompt: z
    .string()
    .trim()
    .min(PROMPT_MIN, `Describe the video in at least ${PROMPT_MIN} characters.`)
    .max(PROMPT_MAX, `Keep the idea under ${PROMPT_MAX.toLocaleString("en-IN")} characters.`),
  channelId: z.string().regex(UUID, "Pick a channel."),
  targetMinutes: z.number().int("Type whole minutes.").min(1, "Make it at least 1 minute.").max(60, "Keep it to 60 minutes or less."),
  voiceId: z.string().regex(UUID, "Pick a voice.").nullable(),
  look: z.enum(LOOKS),
});
export type StartInput = z.input<typeof startInput>;

export type StartResult = { ok: true; runId: string } | { ok: false; error: string; field?: string };

/** Creates the video (title from the idea) and the run, then starts the first stage. Owner only (G6) — checked by the caller. */
export async function startRun(owner: Member, raw: StartInput): Promise<StartResult> {
  const parsed = startInput.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const msg = issue?.message && /^[A-Z]/.test(issue.message) && !issue.message.startsWith("Invalid") ? issue.message : "Check this field.";
    return { ok: false, error: msg, field: String(issue?.path[0] ?? "") };
  }
  const v = parsed.data;
  try {
    const channel = await getChannelById(v.channelId);
    if (!channel) return { ok: false, error: "Pick a channel.", field: "channelId" };
    if (v.voiceId) {
      const voice = await getVoiceRow(v.voiceId).catch(() => null);
      if (!voice || !voice.enabled) return { ok: false, error: "Pick a voice from the list.", field: "voiceId" };
      // The voice stage only uses a voice in the channel's language; refuse here rather than fail 3 tries later.
      const lang = channel.language === "ta" ? "ta" : "en-US";
      if (voice.language !== lang) return { ok: false, error: `Pick a voice that speaks ${lang === "ta" ? "Tamil" : "English"} for ${channel.name}.`, field: "voiceId" };
    }
    // The tables must exist before a video is made for the run.
    const probe = await studioDb().from("auto_runs").select("id").limit(1);
    if (probe.error) {
      return isMissingTable(probe.error)
        ? { ok: false, error: "Videos from a prompt are not set up yet. The database update is waiting for the owner." }
        : { ok: false, error: "Could not start. Check your internet and try again." };
    }
    const settings = await getSettings();
    const actor = actorOf(owner);
    const projectId = await createProject(
      { channelId: channel.id, title: titleFromPrompt(v.prompt), startMode: "script", look: v.look as Look, scriptText: "", factsAlreadyFixed: "", plannedPublishAt: null },
      actor,
    );
    const options: RunOptions = { channel_id: channel.id, target_minutes: v.targetMinutes, voice_id: v.voiceId, look: v.look, music_on: false };
    const { data, error } = await studioDb()
      .from("auto_runs")
      .insert({ project_id: projectId, prompt: v.prompt, options, status: "running", stage: "script", stage_attempt: 1, cap_inr: settings.per_video_cap_inr, created_by: owner.id })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "Could not start. Check your internet and try again." };
    const runId = (data as { id: string }).id;
    await engineDeps().addEvent(runId, "script", "note", `Started by ${actor.name}.`).catch(logged("auto.start.event", null, { runId }));
    await advanceRun(runId);
    return { ok: true, runId };
  } catch (e) {
    logError("auto.start", e);
    return { ok: false, error: "Could not start. Check your internet and try again." };
  }
}

// ---------------------------------------------------------------- Keeping runs moving

/** Cron: moves every working run whose lease is free (at most `limit` per call). Tolerates the tables missing. */
export async function advanceAllRunning(limit = 20): Promise<{ checked: number; outcomes: Partial<Record<AdvanceOutcome, number>> } | { missing: true }> {
  const now = new Date().toISOString();
  const { data, error } = await studioDb()
    .from("auto_runs")
    .select("id")
    .eq("status", "running")
    .or(`lease_until.is.null,lease_until.lt."${now}"`)
    .order("updated_at", { ascending: true })
    .limit(limit);
  if (error) {
    if (isMissingTable(error)) return { missing: true };
    throw new Error("Could not read the runs");
  }
  const outcomes: Partial<Record<AdvanceOutcome, number>> = {};
  for (const r of (data ?? []) as { id: string }[]) {
    const o = await advanceRun(r.id);
    outcomes[o] = (outcomes[o] ?? 0) + 1;
  }
  return { checked: (data ?? []).length, outcomes };
}

/**
 * Called once a job has ended done, or failed for good. If its video has a working run, the run is moved on.
 * Never throws, and does nothing if the tables are not there yet.
 */
export async function onJobEnded(job: { id: string; project_id: string | null }): Promise<void> {
  if (!job.project_id) return;
  try {
    const { data, error } = await studioDb().from("auto_runs").select("id").eq("project_id", job.project_id).eq("status", "running").limit(3);
    if (error) return;
    for (const r of (data ?? []) as { id: string }[]) await advanceRun(r.id);
  } catch (e) {
    // Never breaks the job callback.
    logError("auto.onJobEnded", e, { jobId: job.id });
  }
}

// ---------------------------------------------------------------- Views

export type RunEventView = { id: string; at: string; kind: EventKind; stageLabel: string | null; message: string };

export type RunView = {
  id: string;
  projectId: string;
  projectTitle: string;
  channelName: string | null;
  prompt: string;
  status: RunStatus;
  statusText: string;
  stageLabel: string;
  attempt: number;
  stages: { id: string; label: string; state: StageState }[];
  percent: number;
  job: { percent: number; message: string | null } | null;
  failWhat: string | null;
  failTry: string | null;
  spentInr: number;
  capInr: number;
  createdAt: string;
  finishedAt: string | null;
  events: RunEventView[];
  /** Once the run is Ready (Phase A6): the same message the owner was sent, with the spend split. Never scheduled. */
  ready: { titleA: string; message: string; spend: SpendBreakdown } | null;
};

export type RunCard = { id: string; projectTitle: string; status: RunStatus; statusText: string; stageLabel: string; percent: number; createdAt: string };

/** Paid + Claude spend (reserved and final) for one video, in ₹. */
export async function videoSpend(projectId: string): Promise<number> {
  const { data, error } = await studioDb().from("cost_ledger").select("amount_inr").eq("project_id", projectId).in("meter", ["paid", "claude"]).in("status", ["reserved", "final"]);
  if (error) return 0;
  return Math.round(((data ?? []) as { amount_inr: number | string }[]).reduce((s, r) => s + (Number(r.amount_inr) || 0), 0) * 100) / 100;
}

function stageLabelOf(stage: string | null): string | null {
  return stage && isStageId(stage) ? STAGE_TEXT[stage].label : null;
}

export async function getRunView(runId: string): Promise<RunView | null> {
  const run = await loadRun(runId);
  if (!run) return null;
  const db = studioDb();
  const [project, events, spent, job] = await Promise.all([
    db.from("projects").select("title, channel_id").eq("id", run.project_id).maybeSingle(),
    db.from("auto_run_events").select("id, at, stage, kind, message").eq("run_id", run.id).order("at", { ascending: false }).limit(100),
    videoSpend(run.project_id),
    run.stage_job_id && run.status === "running" ? loadJob(run.stage_job_id).catch(() => null) : Promise.resolve(null),
  ]);
  const p = project.data as { title: string; channel_id: string } | null;
  const channel = p?.channel_id ? await getChannelById(p.channel_id).catch(() => null) : null;
  let ready: RunView["ready"] = null;
  if (run.status === "ready") {
    const [split, titleRow] = await Promise.all([projectSpend(run.project_id), db.from("project_titles").select("title").eq("project_id", run.project_id).eq("slot", "A").maybeSingle()]);
    const titleA = ((titleRow.data as { title?: string } | null)?.title ?? "").trim() || p?.title || "Your video";
    ready = { titleA, message: readyMessage(titleA, split, Number(run.cap_inr)), spend: split };
  }
  return {
    id: run.id,
    projectId: run.project_id,
    projectTitle: p?.title ?? "Video",
    channelName: channel?.name ?? null,
    prompt: run.prompt,
    status: run.status,
    statusText: STATUS_TEXT[run.status],
    stageLabel: stageLabelOf(run.stage) ?? "Working",
    attempt: run.stage_attempt,
    stages: stageStates(run),
    percent: runPercent(run),
    job: job && (job.status === "queued" || job.status === "running") ? { percent: job.percent, message: job.message } : null,
    failWhat: run.fail_what,
    failTry: run.fail_try,
    spentInr: spent,
    capInr: Number(run.cap_inr),
    createdAt: run.created_at,
    finishedAt: run.finished_at,
    events: ((events.data ?? []) as { id: string; at: string; stage: string | null; kind: EventKind; message: string }[]).map((e) => ({
      id: e.id,
      at: e.at,
      kind: e.kind,
      stageLabel: stageLabelOf(e.stage),
      message: e.message,
    })),
    ready,
  };
}

/** Runs for the list page (newest first), or only the active ones for Home. Null when the tables are not set up yet. */
export async function listRuns(opts: { activeOnly?: boolean; limit?: number } = {}): Promise<RunCard[] | null> {
  let q = studioDb().from("auto_runs").select("id, project_id, status, stage, created_at");
  if (opts.activeOnly) q = q.in("status", ["running", "paused", "failed"]);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(opts.limit ?? 50);
  if (error) {
    if (isMissingTable(error)) return null;
    throw new Error("Could not read the runs");
  }
  const rows = (data ?? []) as { id: string; project_id: string; status: RunStatus; stage: string; created_at: string }[];
  const ids = [...new Set(rows.map((r) => r.project_id))];
  const titles = new Map<string, string>();
  if (ids.length) {
    const { data: ps } = await studioDb().from("projects").select("id, title").in("id", ids);
    for (const p of (ps ?? []) as { id: string; title: string }[]) titles.set(p.id, p.title);
  }
  return rows.map((r) => ({
    id: r.id,
    projectTitle: titles.get(r.project_id) ?? "Video",
    status: r.status,
    statusText: STATUS_TEXT[r.status],
    stageLabel: stageLabelOf(r.stage) ?? "Working",
    percent: runPercent(r),
    createdAt: r.created_at,
  }));
}
