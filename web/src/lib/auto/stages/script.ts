import { STAGE_TEXT, type StageActor, type StageContext, type StageDef } from "@/lib/auto/stages-core";
import { FACT_CHECK_SKIPPED, scriptProblem, spokenWords, targetWords } from "@/lib/auto/voice-check-core";

/**
 * Stage `script` (Phase A2): Claude writes the whole script from the run's idea and the channel profile
 * (llm.auto_script, Claude money reserved first, so the per-video cap applies). The finished script is checked —
 * chapters, length, the content rules — and saved through the same path as a pasted script. A refused script is a
 * failed try; its reason goes to Claude as the hint on the next try.
 *
 * Fact check: the run does not check facts by itself (a wrong or unclear fact needs a person's choice — apply the fix,
 * keep it with a reason, or mark it right — before step 1 can be finished). The facts Claude listed are saved for
 * the owner and step 1 is skipped with the reason "Automatic video: fact check not run".
 */

export type ScriptChannel = { name: string; wordsPerMinute: number };
export type JobState = { state: "running" } | { state: "failed"; message: string } | { state: "done"; result: Record<string, unknown> };

export type ScriptDeps = {
  /** The video's channel and working title; null when the video is gone. */
  context(projectId: string): Promise<{ channel: ScriptChannel; title: string } | null>;
  /** Starts llm.auto_script with the Claude cost reserved first. */
  startScriptJob(
    ctx: StageContext,
    brief: { topic: string; title: string; targetMinutes: number; targetWords: number; hint: string | null },
  ): Promise<{ ok: true; jobId: string } | { ok: false; error: string }>;
  jobState(jobId: string): Promise<JobState>;
  /** The content check every saved text goes through; the reason when blocked. */
  contentCheck(projectId: string, actor: StageActor, script: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Saves the script as the video's script (same path as Project → Script → Save). */
  saveScript(projectId: string, script: string, actor: StageActor, words: number): Promise<void>;
  /** Keeps the facts Claude listed (unchecked) for the owner. */
  saveFacts(projectId: string, facts: { claim: string; line: string }[], actor: StageActor): Promise<void>;
  /** Marks step 1 skipped with the reason (if it is not finished already). */
  skipFactCheck(projectId: string, actor: StageActor, reason: string): Promise<void>;
};

function factsOf(result: Record<string, unknown>): { claim: string; line: string }[] {
  const raw = Array.isArray(result.facts) ? result.facts : [];
  return raw
    .map((f) => f as { claim?: unknown; line?: unknown })
    .filter((f) => typeof f.claim === "string" && f.claim.trim().length >= 3)
    .map((f) => ({ claim: String(f.claim).trim(), line: typeof f.line === "string" ? f.line.trim() : "" }))
    .slice(0, 60);
}

export function makeScriptStage(deps: ScriptDeps): StageDef {
  return {
    id: "script",
    label: STAGE_TEXT.script.label,
    tryInstead: STAGE_TEXT.script.tryInstead,
    maxMinutes: 30,
    async start(ctx) {
      const c = await deps.context(ctx.projectId);
      if (!c) return { fail: "The video for this run is gone" };
      const words = targetWords(ctx.options.target_minutes, c.channel.wordsPerMinute);
      const r = await deps.startScriptJob(ctx, { topic: ctx.prompt, title: c.title, targetMinutes: ctx.options.target_minutes, targetWords: words, hint: ctx.lastFailure });
      if (!r.ok) return { fail: r.error };
      return { jobId: r.jobId, detail: { target_words: words } };
    },
    async poll(ctx) {
      if (!ctx.jobId) return { fail: "The script was not started" };
      const j = await deps.jobState(ctx.jobId);
      if (j.state === "running") return "waiting";
      if (j.state === "failed") return { fail: j.message };
      const script = typeof j.result.script === "string" ? j.result.script.replace(/\r\n?/g, "\n").trim() : "";
      const target = typeof ctx.detail.target_words === "number" ? ctx.detail.target_words : Number(j.result.target_words) || 0;
      const problem = scriptProblem(script, target || spokenWords(script));
      if (problem) return { fail: problem };
      const blocked = await deps.contentCheck(ctx.projectId, ctx.actor, script);
      if (!blocked.ok) return { fail: `The script was refused by the content check. ${blocked.error.replace(/\.$/, "")}. Leave that out` };
      await deps.saveScript(ctx.projectId, script, ctx.actor, spokenWords(script));
      await deps.saveFacts(ctx.projectId, factsOf(j.result), ctx.actor);
      await deps.skipFactCheck(ctx.projectId, ctx.actor, FACT_CHECK_SKIPPED);
      return "done";
    },
  };
}
