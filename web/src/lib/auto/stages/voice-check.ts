import { STAGE_TEXT, type StageDef } from "@/lib/auto/stages-core";
import { judgeVoice, verdictLine } from "@/lib/auto/voice-check-core";
import { pollRedo, redoOf, startRedo, takeIdOf, type VoiceDeps } from "@/lib/auto/stages/voice";

/**
 * Stage `voice_check` (Phase A2): waits for the voiceover check and the sentence timing, then applies the automatic
 * rules (voice-check-core.ts). Pass → the voiceover is accepted the way the Voice tab's Accept does it, recorded as
 * "Passed the automatic check", and steps 2 and 3 are done. Fail → when the problems sit in known paragraphs, the
 * next try makes only those paragraphs again (voice.redo_chunk), attaches the joined take again and checks it again;
 * otherwise the try fails with a plain reason (the next try measures the voice again).
 */
export function makeVoiceCheckStage(deps: VoiceDeps): StageDef {
  return {
    id: "voice_check",
    label: STAGE_TEXT.voice_check.label,
    tryInstead: STAGE_TEXT.voice_check.tryInstead,
    async start(ctx) {
      const takeId = takeIdOf(ctx);
      const redo = redoOf(ctx);
      if (takeId && redo.length) return startRedo(deps, ctx, takeId, redo);
      if (ctx.attempt > 1) {
        const r = await deps.checkAgain(ctx);
        if (!r.ok) return { fail: r.error };
        return { jobId: r.jobId, detail: { phase: "check", queue: [], redo: [] } };
      }
      return { detail: { phase: "check", queue: [], redo: [] } };
    },
    async poll(ctx) {
      if (ctx.detail.phase === "redo") {
        const r = await pollRedo(deps, ctx);
        if (r !== "finished") return r;
        const a = await deps.attachTake(ctx, takeIdOf(ctx)!);
        if (!a.ok) return { fail: a.error, detail: { redo: [] } };
        return { waiting: true, jobId: null, detail: { phase: "check", queue: [] } };
      }
      const f = await deps.voiceFacts(ctx.projectId, ctx.options.target_minutes);
      if (f.state === "waiting") return "waiting";
      if (f.state === "failed") return { fail: f.message, detail: { redo: [] } };
      const v = judgeVoice(f.facts);
      if (!v.pass) return { fail: verdictLine(v), detail: { redo: v.redo, take_id: f.takeId } };
      const ok = await deps.accept(ctx, f.voiceoverId, v.summary);
      if (!ok.ok) return { fail: ok.error, detail: { redo: [] } };
      return "done";
    },
  };
}
