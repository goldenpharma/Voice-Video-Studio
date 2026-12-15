import { STAGE_TEXT, type StageContext, type StageDef, type StagePoll } from "@/lib/auto/stages-core";
import { PICK_ROUNDS, emptyCount, emptyScenes, licenceProblems, photosSummary, sceneName, tooManyEmpty, type PhotoFacts } from "@/lib/auto/photos-core";
import type { JobState } from "@/lib/auto/stages/script";

/**
 * Stage `photos` (Phase A4): "Find photos for all" for the run's owner, through the Photos tab's own path
 * (startAutoPick: free checks for size and sharpness (rule 18), allowed licences and a saved credit line; the
 * Gemini look first when it is on, and it carries on without Gemini when Gemini cannot run).
 *
 * One try = up to two search rounds (the normal words, then shorter words for the slots still empty). A retry after
 * a failed try searches the still-empty slots with shorter words straight away. After the last round, each scene
 * still without a photo is switched to a drawn scene (never an AI picture: rule 2) and noted on the run. The try
 * fails only when a picked photo breaks the licence rule, or more than 10% of the photo slots are still empty.
 */

export type PickStart = { ok: true; jobId: string } | { ok: false; nothingToDo: true } | { ok: false; error: string; nothingToDo?: false };
export type SwitchResult = { ok: true; kind: string; reopened: boolean } | { ok: false; error: string };

export type PhotoDeps = {
  /** Every photo slot of the current plan, what is on it, and whether Gemini was skipped last time. */
  photoFacts(projectId: string): Promise<PhotoFacts>;
  /** "Find photos for all" for the still-empty slots, on behalf of the owner who started the run. */
  startPick(ctx: StageContext, opts: { shorter: boolean }): Promise<PickStart>;
  jobState(jobId: string): Promise<JobState>;
  /** Saves a finished pick job's photos if its callback has not yet (does nothing the second time). */
  applyPick(jobId: string): Promise<void>;
  /** The scene becomes a drawn scene that fits the look (doodle without its photo, or the look's text card). */
  switchToDrawn(ctx: StageContext, sceneId: string): Promise<SwitchResult>;
  /** After switching reopened the approved plan: the automatic scene check approves it again (G5), or says why not. */
  approveAgain(ctx: StageContext): Promise<{ ok: true } | { ok: false; error: string }>;
  /** A note on the run's event list (plain words). */
  note(ctx: StageContext, message: string): Promise<void>;
  /** A line in the video's activity when the stage passes. */
  done(ctx: StageContext, summary: string): Promise<void>;
};

const KIND_WORDS: Record<string, string> = { text_card: "a text card", title: "a title card", title_card: "a title card" };

function phaseOf(ctx: StageContext): string {
  return typeof ctx.detail.phase === "string" ? ctx.detail.phase : "check";
}

function roundOf(ctx: StageContext): number {
  const r = Number(ctx.detail.round);
  return Number.isFinite(r) && r > 0 ? r : 1;
}

export function makePhotosStage(deps: PhotoDeps): StageDef {
  /** The last round is over (or nothing could be searched): switch, then judge. */
  async function finish(ctx: StageContext): Promise<StagePoll> {
    let facts = await deps.photoFacts(ctx.projectId);
    const total = facts.slots.length;
    if (facts.geminiSkipped && ctx.detail.geminiNoted !== true) await deps.note(ctx, facts.geminiSkipped);

    // A picked photo that breaks the licence rule stops the run before anything else changes.
    const bad = licenceProblems(facts.slots);
    if (bad.length) return { fail: `Some photos break the licence rule: ${bad.join("; ")}` };

    let switched = 0;
    let reopened = false;
    const couldNot: string[] = [];
    for (const s of emptyScenes(facts.slots)) {
      const r = await deps.switchToDrawn(ctx, s.sceneId);
      if (r.ok) {
        switched++;
        reopened = reopened || r.reopened;
        await deps.note(ctx, `${sceneName(s)}: no photo passed the checks, so it is now ${KIND_WORDS[r.kind] ?? "a drawn scene"}.`);
      } else couldNot.push(`${sceneName(s)}: ${r.error.replace(/\.$/, "")}`);
    }
    if (switched) facts = await deps.photoFacts(ctx.projectId);
    if (reopened) {
      const again = await deps.approveAgain(ctx);
      if (!again.ok) return { fail: `The scenes switched to drawn scenes did not pass the scene check: ${again.error.replace(/\.$/, "")}` };
    }

    const left = emptyCount(facts.slots);
    if (tooManyEmpty(facts.slots)) {
      const why = couldNot.length ? ` Could not switch: ${couldNot.slice(0, 3).join("; ")}.` : "";
      return { fail: `${left} of ${facts.slots.length} photo slots are still empty (more than 10%).${why}` };
    }
    if (left) await deps.note(ctx, `${left} photo slot${left === 1 ? " is" : "s are"} still empty (within the 10% allowed). Add ${left === 1 ? "it" : "them"} on the Photos tab before the full video.`);
    await deps.done(ctx, photosSummary(total, facts.slots.length - left, switched));
    return "done";
  }

  async function startRound(ctx: StageContext, round: number): Promise<StagePoll | { started: string }> {
    const r = await deps.startPick(ctx, { shorter: round > 1 || ctx.attempt > 1 });
    if (r.ok) return { started: r.jobId };
    if (r.nothingToDo) return finish(ctx);
    return { fail: r.error };
  }

  return {
    id: "photos",
    label: STAGE_TEXT.photos.label,
    tryInstead: STAGE_TEXT.photos.tryInstead,
    async start(ctx) {
      const facts = await deps.photoFacts(ctx.projectId);
      if (!facts.slots.length || !emptyCount(facts.slots)) return { detail: { phase: "check" } };
      const r = await deps.startPick(ctx, { shorter: ctx.attempt > 1 });
      if (r.ok) return { jobId: r.jobId, detail: { phase: "pick", round: 1 } };
      if (r.nothingToDo) return { detail: { phase: "check" } };
      return { fail: r.error };
    },
    async poll(ctx) {
      if (phaseOf(ctx) !== "pick") return finish(ctx);
      if (!ctx.jobId) return { fail: "Finding photos was not started" };
      const j = await deps.jobState(ctx.jobId);
      if (j.state === "running") return "waiting";
      if (j.state === "failed") return { fail: `Finding photos did not work: ${j.message.replace(/\.$/, "")}` };
      await deps.applyPick(ctx.jobId);
      const facts = await deps.photoFacts(ctx.projectId);
      const round = roundOf(ctx);
      if (facts.geminiSkipped && ctx.detail.geminiNoted !== true) {
        await deps.note(ctx, facts.geminiSkipped);
        ctx.detail.geminiNoted = true;
      }
      if (emptyCount(facts.slots) && round < PICK_ROUNDS) {
        const next = await startRound(ctx, round + 1);
        if (typeof next === "object" && "started" in next) {
          await deps.note(ctx, `${emptyCount(facts.slots)} photo slot${emptyCount(facts.slots) === 1 ? "" : "s"} still empty — searching again with shorter words.`);
          return { waiting: true, jobId: next.started, detail: { phase: "pick", round: round + 1, geminiNoted: ctx.detail.geminiNoted === true } };
        }
        return next;
      }
      return finish(ctx);
    },
  };
}
