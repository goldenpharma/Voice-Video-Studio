import { STAGE_TEXT, type StageContext, type StageDef, type StagePoll } from "@/lib/auto/stages-core";
import { judgeRender, renderFailureText, type RenderCheckFacts } from "@/lib/auto/render-check-core";
import { problemLines } from "@/lib/auto/scene-check-core";
import type { RenderKind } from "@/lib/render-core";

/**
 * Phase A5 — the build stages of an automatic run:
 * - `sample`: "Build 2-minute sample" for the run's owner (scenes still without a photo are first switched to drawn
 *   scenes, the A4 fallback, so no "Photo missing" card is built); waits for the build.
 * - `sample_check`: the automatic check that stands in for STOP 2 (owner rule G5). Try 1 checks the sample the `sample`
 *   stage built; tries 2 and 3 build the sample again, then check it (owner rule G4: 3 tries). Pass → STOP 2 approved
 *   through approveSample for the owner who started the run, recorded as "Passed the automatic check" (step 5 done).
 * - `full`: "Build full video"; waits for it (step 6 is done by the build, as today).
 * - `full_check`: the same checks plus the channel's minimum length and the chapter headings. Tries 2 and 3 build the
 *   full video again. Pass → the quality check's ticks are recorded as "Passed the automatic check" and step 7 is done
 *   through markQcDone. A red automatic check is never overridden.
 * A lost worker callback is caught up when the stage looks at the build (the render is stored from its finished job).
 */

export type BuildState =
  | { state: "building" }
  | { state: "failed"; message: string }
  | { state: "ready"; renderId: string; facts: RenderCheckFacts };

export type BuildDeps = {
  /** Scenes whose photo slot is still empty become drawn scenes (A4's switch), noted on the run. */
  fillMissingPhotos(ctx: StageContext): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Build the sample or the full video for the owner who started the run (an existing build that is going is reused). */
  startBuild(ctx: StageContext, kind: RenderKind): Promise<{ ok: true; renderId: string; jobId: string | null } | { ok: false; error: string }>;
  /** Where the build is (`renderId`, else the latest of that kind) and, when finished, what the check needs. */
  buildState(ctx: StageContext, kind: RenderKind, renderId: string | null): Promise<BuildState>;
  /** STOP 2 through approveSample, recorded as "Passed the automatic check" for the owner who started the run. */
  approveSample(ctx: StageContext, renderId: string, summary: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Step 7 through markQcDone, with the quality check's ticks recorded as "Passed the automatic check". */
  passQualityCheck(ctx: StageContext, renderId: string, summary: string): Promise<{ ok: true } | { ok: false; error: string }>;
};

/** Longest a build try may take before it counts as failed (a 20-minute video builds in two halves). */
export const BUILD_STAGE_MINUTES = 180;

const NAME: Record<RenderKind, string> = { sample: "The sample", full: "The full video" };

function renderIdOf(ctx: StageContext): string | null {
  return typeof ctx.detail.renderId === "string" ? ctx.detail.renderId : null;
}

async function startBuild(deps: BuildDeps, ctx: StageContext, kind: RenderKind, phase?: string) {
  if (kind === "sample") {
    const filled = await deps.fillMissingPhotos(ctx);
    if (!filled.ok) return { fail: filled.error };
  }
  const r = await deps.startBuild(ctx, kind);
  if (!r.ok) return { fail: `${NAME[kind]} could not start: ${r.error.replace(/\.$/, "")}` };
  return { jobId: r.jobId, detail: { renderId: r.renderId, ...(phase ? { phase } : {}) } };
}

/** "waiting" while the build is going; "built" when it finished; a failed try when it did not. */
async function waitBuild(deps: BuildDeps, ctx: StageContext, kind: RenderKind): Promise<"waiting" | "built" | { fail: string }> {
  const b = await deps.buildState(ctx, kind, renderIdOf(ctx));
  if (b.state === "building") return "waiting";
  if (b.state === "failed") return { fail: `${NAME[kind]} could not be built: ${b.message.replace(/\.$/, "")}` };
  return "built";
}

function makeBuildStage(deps: BuildDeps, kind: RenderKind): StageDef {
  const id = kind === "sample" ? "sample" : "full";
  return {
    id,
    label: STAGE_TEXT[id].label,
    tryInstead: STAGE_TEXT[id].tryInstead,
    maxMinutes: BUILD_STAGE_MINUTES,
    start: (ctx) => startBuild(deps, ctx, kind),
    async poll(ctx) {
      const r = await waitBuild(deps, ctx, kind);
      return r === "built" ? "done" : r;
    },
  };
}

function makeCheckStage(deps: BuildDeps, kind: RenderKind): StageDef {
  const id = kind === "sample" ? "sample_check" : "full_check";

  async function check(ctx: StageContext): Promise<StagePoll> {
    const b = await deps.buildState(ctx, kind, renderIdOf(ctx));
    if (b.state === "building") return "waiting";
    if (b.state === "failed") return { fail: `${NAME[kind]} could not be built: ${b.message.replace(/\.$/, "")}` };
    const v = judgeRender(b.facts);
    if (!v.pass) return { fail: renderFailureText(kind, v.problems), detail: { problems: problemLines(v.problems) } };
    const ok = kind === "sample" ? await deps.approveSample(ctx, b.renderId, v.summary) : await deps.passQualityCheck(ctx, b.renderId, v.summary);
    if (!ok.ok) return { fail: ok.error.replace(/\.$/, "") };
    return "done";
  }

  return {
    id,
    label: STAGE_TEXT[id].label,
    tryInstead: STAGE_TEXT[id].tryInstead,
    maxMinutes: BUILD_STAGE_MINUTES,
    async start(ctx) {
      // Try 1 checks what the build stage made; a retry builds it again first (owner rule G4).
      if (ctx.attempt <= 1) return { detail: { phase: "check", renderId: null } };
      return startBuild(deps, ctx, kind, "build");
    },
    async poll(ctx) {
      if (ctx.detail.phase === "build") {
        const r = await waitBuild(deps, ctx, kind);
        if (r !== "built") return r;
      }
      return check(ctx);
    },
  };
}

export const makeSampleStage = (deps: BuildDeps) => makeBuildStage(deps, "sample");
export const makeFullStage = (deps: BuildDeps) => makeBuildStage(deps, "full");
export const makeSampleCheckStage = (deps: BuildDeps) => makeCheckStage(deps, "sample");
export const makeFullCheckStage = (deps: BuildDeps) => makeCheckStage(deps, "full");
