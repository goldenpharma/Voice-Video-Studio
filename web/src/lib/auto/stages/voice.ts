import { STAGE_TEXT, type StageContext, type StageDef, type StagePoll } from "@/lib/auto/stages-core";
import { spokenScript, type ChunkState, type VoiceFacts } from "@/lib/auto/voice-check-core";
import type { JobState } from "@/lib/auto/stages/script";
import type { TakeStatus } from "@/lib/voice-core";

/**
 * Stage `voice` (Phase A2): the voiceover is made with the run's voice (free Kokoro unless the owner picked another)
 * through the same server path Voice Studio uses — headings left out, one chunk per paragraph, a paid voice's money
 * reserved first. When the take is finished it is attached to the video the way Voice Studio's "Use this voiceover"
 * does, which starts the voiceover check and the sentence timing. Paragraphs that could not be made are made again
 * on the next try (voice.redo_chunk), one at a time, instead of the whole voice.
 */

export type TakeState = {
  id: string;
  status: TakeStatus;
  jobId: string | null;
  /** The joined MP3/WAV exists (every paragraph has audio). */
  hasFull: boolean;
  chunks: (ChunkState & { hasAudio: boolean })[];
};

export type VoiceFactsState = { state: "waiting" } | { state: "failed"; message: string } | { state: "ready"; voiceoverId: string; takeId: string | null; facts: VoiceFacts };

export type VoiceDeps = {
  /** The video's script and channel; null when the video is gone. */
  context(projectId: string): Promise<{ script: string; language: "en-US" | "ta"; channelVoiceId: string | null } | null>;
  /** The run's voice, else the channel's free default, else the first free Kokoro voice in the language. */
  pickVoice(ctx: StageContext, language: "en-US" | "ta", channelVoiceId: string | null): Promise<{ id: string; name: string } | null>;
  /** Voice Studio's generate (takes + paragraph rows + voice.generate, paid money reserved first). */
  makeTake(ctx: StageContext, req: { script: string; voiceId: string; language: "en-US" | "ta" }): Promise<{ ok: true; takeId: string; jobId: string | null } | { ok: false; error: string }>;
  takeState(takeId: string): Promise<TakeState | null>;
  jobState(jobId: string): Promise<JobState>;
  /** Voice Studio's "make this paragraph again" (voice.redo_chunk). */
  redoChunk(ctx: StageContext, takeId: string, idx: number): Promise<{ ok: true; jobId: string | null } | { ok: false; error: string }>;
  /** Voice Studio's "Use this voiceover": the take becomes the video's voiceover and its check starts. */
  attachTake(ctx: StageContext, takeId: string): Promise<{ ok: true; voiceoverId: string } | { ok: false; error: string }>;
  // Used by voice_check.
  voiceFacts(projectId: string, targetMinutes: number): Promise<VoiceFactsState>;
  checkAgain(ctx: StageContext): Promise<{ ok: true; jobId: string | null } | { ok: false; error: string }>;
  accept(ctx: StageContext, voiceoverId: string, summary: string): Promise<{ ok: true } | { ok: false; error: string }>;
};

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0) : []);
export const takeIdOf = (ctx: StageContext): string | null => (typeof ctx.detail.take_id === "string" ? ctx.detail.take_id : null);
/** Chunks a failed try asked to make again. */
export const redoOf = (ctx: StageContext): number[] => ids(ctx.detail.redo);

/** Starts making the first of `chunks` again; the rest wait in `queue`. */
export async function startRedo(deps: VoiceDeps, ctx: StageContext, takeId: string, chunks: number[]) {
  const [first, ...rest] = chunks;
  const r = await deps.redoChunk(ctx, takeId, first!);
  if (!r.ok) return { fail: r.error };
  return { jobId: r.jobId, detail: { phase: "redo", take_id: takeId, queue: rest, redo: [], redo_total: chunks.length } };
}

/**
 * While paragraphs are being made again: waits for the current one, then starts the next. "finished" once every
 * paragraph in the queue is made and the take is joined again.
 */
export async function pollRedo(deps: VoiceDeps, ctx: StageContext): Promise<StagePoll | "finished"> {
  const takeId = takeIdOf(ctx);
  if (!takeId) return { fail: "The voice take is missing" };
  if (ctx.jobId) {
    const j = await deps.jobState(ctx.jobId);
    if (j.state === "running") return "waiting";
    if (j.state === "failed") return { fail: `A paragraph could not be made again: ${j.message.replace(/\.$/, "")}`, detail: { redo: [] } };
  }
  const take = await deps.takeState(takeId);
  if (!take) return { fail: "The voice take is missing", detail: { redo: [] } };
  if (take.status === "making") return "waiting";
  const queue = ids(ctx.detail.queue);
  if (queue.length) {
    const [next, ...rest] = queue;
    const r = await deps.redoChunk(ctx, takeId, next!);
    if (!r.ok) return { fail: r.error, detail: { redo: [] } };
    return { waiting: true, jobId: r.jobId, detail: { queue: rest } };
  }
  return "finished";
}

export function makeVoiceStage(deps: VoiceDeps): StageDef {
  return {
    id: "voice",
    label: STAGE_TEXT.voice.label,
    tryInstead: STAGE_TEXT.voice.tryInstead,
    async start(ctx) {
      const takeId = takeIdOf(ctx);
      const redo = redoOf(ctx);
      if (takeId && redo.length) return startRedo(deps, ctx, takeId, redo);

      const c = await deps.context(ctx.projectId);
      if (!c) return { fail: "The video for this run is gone" };
      const script = spokenScript(c.script);
      if (!script) return { fail: "The video has no script yet" };
      const voice = await deps.pickVoice(ctx, c.language, c.channelVoiceId);
      if (!voice) return { fail: "No free voice is switched on for this language" };
      const r = await deps.makeTake(ctx, { script, voiceId: voice.id, language: c.language });
      if (!r.ok) return { fail: r.error };
      return { jobId: r.jobId, detail: { phase: "make", take_id: r.takeId, voice_id: voice.id, voice_name: voice.name, queue: [], redo: [] } };
    },
    async poll(ctx) {
      if (ctx.detail.phase === "redo") {
        const r = await pollRedo(deps, ctx);
        if (r !== "finished") return r;
      } else if (ctx.jobId) {
        const j = await deps.jobState(ctx.jobId);
        if (j.state === "running") return "waiting";
        if (j.state === "failed") return { fail: j.message, detail: { redo: [], take_id: null } };
      }
      const takeId = takeIdOf(ctx);
      if (!takeId) return { fail: "The voice take is missing" };
      const take = await deps.takeState(takeId);
      if (!take) return { fail: "The voice take is missing", detail: { redo: [], take_id: null } };
      if (take.status === "making") return "waiting";
      const missing = take.chunks.filter((c) => c.status === "failed" || !c.hasAudio).map((c) => c.idx);
      if (missing.length) {
        return { fail: `${missing.length} paragraph${missing.length === 1 ? "" : "s"} could not be made`, detail: { redo: missing, take_id: takeId } };
      }
      if (!take.hasFull) return { fail: "The joined voice file is missing", detail: { redo: [], take_id: null } };
      const a = await deps.attachTake(ctx, takeId);
      if (!a.ok) return { fail: a.error, detail: { redo: [] } };
      return "done";
    },
  };
}
