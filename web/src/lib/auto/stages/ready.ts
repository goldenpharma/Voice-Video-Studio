import { STAGE_TEXT, type StageContext, type StageDef } from "@/lib/auto/stages-core";
import { readyMessage, type SpendBreakdown } from "@/lib/auto/package-core";

/**
 * Phase A6 — stage `ready`: the end of an automatic run (owner rule G2).
 * The video's status becomes Ready (worked out from its steps — never Scheduled), the run ends as `ready` (the engine
 * does that when this stage is done), and the owner gets ONE message in the bell and on the alert link:
 * "Ready to schedule: <title A>. Spent ₹X of ₹<cap> (voice ₹a, Claude ₹b, photos ₹c, other ₹d). Open the Upload tab to
 * schedule — nothing is scheduled until you say yes."
 * Nothing here schedules, uploads or publishes; STOP 3 stays the owner's own button.
 */

export type ReadyDeps = {
  /** Recomputes the video's status from its steps; the status it now has. */
  markReady(ctx: StageContext): Promise<string>;
  /** Title A (else the video's title). */
  titleA(ctx: StageContext): Promise<string>;
  spend(ctx: StageContext): Promise<SpendBreakdown>;
  capInr(ctx: StageContext): Promise<number>;
  /** True when this run's "ready" message was already sent (a repeated try never sends it twice). */
  alreadyNotified(ctx: StageContext): Promise<boolean>;
  notify(ctx: StageContext, n: { title: string; body: string }): Promise<void>;
};

/** Statuses a finished automatic video may have. Scheduled/live only if the owner already scheduled it himself. */
const OK_STATUS = new Set(["ready", "scheduled", "live", "done"]);

export function makeReadyStage(deps: ReadyDeps): StageDef {
  return {
    id: "ready",
    label: STAGE_TEXT.ready.label,
    tryInstead: STAGE_TEXT.ready.tryInstead,
    maxMinutes: 30,
    async start(ctx) {
      const status = await deps.markReady(ctx);
      if (!OK_STATUS.has(status)) {
        const why = status === "needs_attention" ? "a step failed" : status === "needs_approval" ? "a step is waiting for the owner" : status === "working" ? "a step is still working" : "the steps before it are not finished";
        return { fail: `The video is not ready yet: ${why}` };
      }
      const [title, spend, cap] = await Promise.all([deps.titleA(ctx), deps.spend(ctx), deps.capInr(ctx)]);
      const body = readyMessage(title, spend, cap);
      if (!(await deps.alreadyNotified(ctx))) await deps.notify(ctx, { title: `Ready to schedule: ${title}`.slice(0, 200), body });
      return { detail: { message: body, spend } };
    },
    async poll() {
      return "done";
    },
  };
}
