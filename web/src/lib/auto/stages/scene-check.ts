import { STAGE_TEXT, type StageContext, type StageDef } from "@/lib/auto/stages-core";
import { judgeScenePlan, problemLines, replanHint, sceneFailureText } from "@/lib/auto/scene-check-core";
import { pollPlanJob, SCENE_STAGE_MINUTES, type SceneDeps } from "@/lib/auto/stages/scenes";

/**
 * Stage `scene_check` (Phase A3): the automatic check that stands in for STOP 1 in an automatic run (owner rule G5).
 * Try 1 checks the plan the `scenes` stage made. A failed check is a failed try; each retry (tries 2 and 3, owner
 * rule G4) first asks Claude to plan the scenes again with the problems as the hint, then checks the new plan.
 * Pass → STOP 1 is approved through the Scenes tab's own path, recorded as "Passed the automatic check" for the owner
 * who started the run, and step 4 is done.
 */

function problemsOf(ctx: StageContext): string[] {
  const p = ctx.detail.problems;
  return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
}

export function makeSceneCheckStage(deps: SceneDeps): StageDef {
  async function check(ctx: StageContext) {
    const f = await deps.planFacts(ctx.projectId);
    if (f.state === "waiting") return "waiting" as const;
    if (f.state === "failed") return { fail: f.message };
    const v = judgeScenePlan(f.facts);
    if (!v.pass) return { fail: sceneFailureText(v.problems), detail: { problems: problemLines(v.problems) } };
    const ok = await deps.approve(ctx, v.summary);
    if (!ok.ok) return { fail: ok.error };
    return "done" as const;
  }

  return {
    id: "scene_check",
    label: STAGE_TEXT.scene_check.label,
    tryInstead: STAGE_TEXT.scene_check.tryInstead,
    maxMinutes: SCENE_STAGE_MINUTES,
    async start(ctx) {
      if (ctx.attempt <= 1) return { detail: { phase: "check" } };
      // A retry: one new plan with the problems the check found as the hint.
      const problems = problemsOf(ctx);
      const hint = problems.length ? replanHint(problems) : ctx.lastFailure ? replanHint(ctx.lastFailure) : null;
      const r = await deps.startPlan(ctx, hint);
      if (!r.ok) return { fail: r.error };
      return { jobId: r.jobId, detail: { phase: "plan" } };
    },
    async poll(ctx) {
      if (ctx.detail.phase === "plan") {
        const r = await pollPlanJob(deps, ctx);
        if (r !== "saved") return r;
      }
      return check(ctx);
    },
  };
}
