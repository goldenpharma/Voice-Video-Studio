import { STAGE_TEXT, type StageContext, type StageDef, type StagePoll } from "@/lib/auto/stages-core";
import type { SceneCheckFacts } from "@/lib/auto/scene-check-core";
import type { JobState } from "@/lib/auto/stages/script";

/**
 * Stage `scenes` (Phase A3): Claude plans the scenes through the Scenes tab's own path (startScenePlan: Claude money
 * reserved first, so the per-video cap applies) with the run's look, the video's character style and music off
 * (unless the run turned it on). A retry tells Claude what went wrong on the try before (the "hint").
 */

export type ScenePlanFacts = { state: "waiting" } | { state: "failed"; message: string } | { state: "ready"; facts: SceneCheckFacts };

export type SceneDeps = {
  /** "Plan scenes with Claude" for the whole video, on behalf of the owner who started the run. */
  startPlan(ctx: StageContext, hint: string | null): Promise<{ ok: true; jobId: string } | { ok: false; error: string }>;
  jobState(jobId: string): Promise<JobState>;
  /** Saves a finished planning job into the plan if its callback has not yet (does nothing the second time). */
  applyPlan(jobId: string): Promise<void>;
  /** The latest plan and what the automatic check needs. */
  planFacts(projectId: string): Promise<ScenePlanFacts>;
  /** STOP 1 through approveScenePlan, recorded as "Passed the automatic check" for the owner who started the run. */
  approve(ctx: StageContext, summary: string): Promise<{ ok: true } | { ok: false; error: string }>;
};

/** Longest a planning try may take before it counts as failed. */
export const SCENE_STAGE_MINUTES = 60;

/** Waits for the planning job, then for its scenes to be saved. "saved" when the plan is ready to check. */
export async function pollPlanJob(deps: SceneDeps, ctx: StageContext): Promise<Exclude<StagePoll, "done"> | "saved"> {
  if (!ctx.jobId) return { fail: "The scene plan was not started" };
  const j = await deps.jobState(ctx.jobId);
  if (j.state === "running") return "waiting";
  if (j.state === "failed") return { fail: `Claude could not plan the scenes: ${j.message.replace(/\.$/, "")}` };
  await deps.applyPlan(ctx.jobId);
  const f = await deps.planFacts(ctx.projectId);
  if (f.state === "waiting") return "waiting";
  if (f.state === "failed") return { fail: f.message };
  if (!f.facts.scenes.length) return { fail: "Claude planned no scenes" };
  return "saved";
}

export function makeScenesStage(deps: SceneDeps): StageDef {
  return {
    id: "scenes",
    label: STAGE_TEXT.scenes.label,
    tryInstead: STAGE_TEXT.scenes.tryInstead,
    maxMinutes: SCENE_STAGE_MINUTES,
    async start(ctx) {
      const hint = ctx.lastFailure ? `The last try to plan the scenes did not work: ${ctx.lastFailure.replace(/\.$/, "")}.` : null;
      const r = await deps.startPlan(ctx, hint);
      if (!r.ok) return { fail: r.error };
      return { jobId: r.jobId };
    },
    async poll(ctx) {
      const r = await pollPlanJob(deps, ctx);
      return r === "saved" ? "done" : r;
    },
  };
}
