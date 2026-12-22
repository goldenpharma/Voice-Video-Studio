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

/**
 * True when steps 1–10 are finished and the only step waiting for the owner is step 11 (STOP 3, the schedule).
 * That is exactly where an automatic run stops (G2): the video's status reads "Needs approval" because the owner's
 * schedule button is waiting, but for the run it is Ready to schedule.
 */
export function waitingOnlyForSchedule(steps: { step_no: number; state: string }[]): boolean {
  const done = (n: number) => steps.some((s) => s.step_no === n && (s.state === "done" || s.state === "skipped"));
  for (let n = 1; n <= 10; n++) if (!done(n)) return false;
  return steps.filter((s) => s.state === "needs_owner").every((s) => s.step_no === 11);
}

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
