import "server-only";
import { studioDb } from "@/lib/supabase/service";
import {
  activityText,
  applyStepChange,
  computeStatus,
  currentStep,
  type ProjectStatus,
  type Step,
  type StepState,
} from "@/lib/steps-core";

export const STEP_COLUMNS = "step_no, state, fail_count, summary, fail_what, fail_try, skip_reason, updated_at, updated_by";

export type Actor = { id: string; name: string } | null;

export async function getSteps(projectId: string): Promise<Step[]> {
  const { data, error } = await studioDb().from("project_steps").select(STEP_COLUMNS).eq("project_id", projectId).order("step_no");
  if (error) throw new Error("Could not read the steps");
  return (data ?? []) as Step[];
}

export async function addActivity(projectId: string, memberId: string | null, text: string): Promise<void> {
  await studioDb().from("project_activity").insert({ project_id: projectId, member_id: memberId, text });
}

export type SetStepOptions = {
  actor?: Actor;
  /** Activity sentence; defaults to one made from the change. Pass null for none. */
  activity?: string | null;
  failWhat?: string | null;
  failTry?: string | null;
  skipReason?: string | null;
  /** A rule failure: mark the step failed at once, with no automatic retry. */
  noRetry?: boolean;
};

export type SetStepResult = { state: StepState; status: ProjectStatus; currentStep: number; autoRetry: boolean; promoted: number[] };

/**
 * The only way a step changes. Applies the shared rules (two-failures rule, STOP promotion),
 * then recomputes and stores the project's status and current step, and writes an activity line.
 * Order and role checks are done by the caller with `checkAction` before calling this.
 */
export async function setStep(
  projectId: string,
  stepNo: number,
  state: StepState,
  summary?: string | null,
  opts: SetStepOptions = {},
): Promise<SetStepResult> {
  const db = studioDb();
  const [steps, proj] = await Promise.all([
    getSteps(projectId),
    db.from("projects").select("planned_publish_at").eq("id", projectId).maybeSingle(),
  ]);
  if (proj.error || !proj.data) throw new Error("Project not found");
  const applied = applyStepChange(steps, stepNo, {
    state,
    summary,
    failWhat: opts.failWhat,
    failTry: opts.failTry,
    skipReason: opts.skipReason,
    noRetry: opts.noRetry,
  });

  const now = new Date().toISOString();
  const rows = applied.changed.map((s) => ({
    project_id: projectId,
    step_no: s.step_no,
    state: s.state,
    fail_count: s.fail_count,
    summary: s.summary,
    fail_what: s.fail_what,
    fail_try: s.fail_try,
    skip_reason: s.skip_reason,
    updated_at: now,
    updated_by: opts.actor?.id ?? null,
  }));
  const up = await db.from("project_steps").upsert(rows, { onConflict: "project_id,step_no" });
  if (up.error) throw new Error("Could not save the step");

  const planned = (proj.data as { planned_publish_at: string | null }).planned_publish_at;
  const status = computeStatus(applied.steps, planned);
  const cur = currentStep(applied.steps);
  const pu = await db.from("projects").update({ status, current_step: cur, updated_at: now }).eq("id", projectId);
  if (pu.error) throw new Error("Could not update the project");

  let text = opts.activity;
  if (text === undefined) {
    const who = opts.actor?.name ?? "The studio";
    if (applied.result.state === "failed") text = activityText(who, stepNo, "failed", applied.result.fail_what);
    else if (applied.autoRetry) text = activityText(who, stepNo, "auto", "failed once, trying again automatically.");
    else if (applied.result.state === "done") text = activityText(who, stepNo, "done");
    else if (applied.result.state === "skipped") text = activityText(who, stepNo, "skip", applied.result.skip_reason);
    else text = activityText(who, stepNo, "auto", summary ?? null);
  }
  if (text) await addActivity(projectId, opts.actor?.id ?? null, text);

  return { state: applied.result.state, status, currentStep: cur, autoRetry: applied.autoRetry, promoted: applied.promoted };
}

/** Recomputes the stored status after a change that is not a step (e.g. planned publish time). */
export async function refreshStatus(projectId: string): Promise<ProjectStatus> {
  const db = studioDb();
  const [steps, proj] = await Promise.all([
    getSteps(projectId),
    db.from("projects").select("planned_publish_at").eq("id", projectId).maybeSingle(),
  ]);
  if (proj.error || !proj.data) throw new Error("Project not found");
  const status = computeStatus(steps, (proj.data as { planned_publish_at: string | null }).planned_publish_at);
  await db.from("projects").update({ status, current_step: currentStep(steps) }).eq("id", projectId);
  return status;
}
