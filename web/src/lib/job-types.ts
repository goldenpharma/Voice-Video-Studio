import type { Retention } from "@/lib/media-paths";
import type { SecretName } from "@/lib/secret-names";
import type { Meter } from "@/lib/budget-core";

/**
 * Every job the worker can run, as the app sees it. Pure (safe for tests and the browser).
 * Later phases add their job types here and the matching handler in worker/studio_worker/jobs.
 */
export type JobTypeDef = {
  /** cpu pool unless the job needs the T4. */
  compute: "cpu" | "gpu";
  /** Keys sealed into the request; read from the vault at send time, never stored on the job. */
  keys: SecretName[];
  /** File kinds the worker may ask an upload link for, with their retention class (conventions C5). */
  uploads: Record<string, Retention>;
  /** Folder under tools/ used when the job has no project. */
  tool: string;
  /** May a signed-in member start this type straight from the browser (POST /api/jobs)? */
  browserStartable: boolean;
  /** Step state when a job linked to a step finishes well (STOP steps wait for the owner). */
  stepOnDone: "done" | "needs_owner";
  /** Plain-words title when the caller gives none. */
  defaultTitle: string;
};

export const JOB_TYPES = {
  "system.ping": {
    compute: "cpu",
    keys: [],
    uploads: { test: "working" },
    tool: "system",
    browserStartable: true,
    stepOnDone: "done",
    defaultTitle: "Testing the worker",
  },
  "system.gpu_check": {
    compute: "gpu",
    keys: [],
    uploads: {},
    tool: "system",
    browserStartable: true,
    stepOnDone: "done",
    defaultTitle: "Checking the worker's graphics card",
  },
  // Phase 4 — Voice Studio. Paid providers run on the CPU pool and name their key per job (startJob `compute`/`keys`).
  "voice.generate": {
    compute: "gpu",
    keys: [],
    uploads: { voice_chunk: "working", voice_wav: "working", voice_mp3: "working" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making a voiceover",
  },
  "voice.redo_chunk": {
    compute: "gpu",
    keys: [],
    uploads: { voice_chunk: "working", voice_wav: "working", voice_mp3: "working" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making one paragraph again",
  },
  "voice.preview": {
    compute: "gpu",
    keys: [],
    uploads: { voice_preview: "keep" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making a voice preview",
  },
  "voice.clone_check": {
    compute: "gpu",
    keys: [],
    uploads: { voice_sample: "keep", voice_preview: "keep" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Checking your voice recording",
  },
  "voice.list_remote": {
    compute: "cpu",
    keys: ["elevenlabs_api_key"],
    uploads: {},
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Fetching your ElevenLabs voices",
  },
  "voice.key_test": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Testing a voice key",
  },
  // Phase 5 — voiceover check, sentence timings, captions and one-line replacement.
  "voice.intake": {
    compute: "gpu",
    keys: [],
    uploads: { voiceover_wav: "working" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Checking the voiceover",
  },
  "align.run": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Timing every sentence",
  },
  "captions.preview": {
    compute: "cpu",
    keys: [],
    uploads: { captions_preview: "working" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making a caption preview",
  },
  "voice.splice": {
    compute: "cpu",
    keys: [],
    uploads: { voiceover: "working" },
    tool: "voice",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Replacing one line",
  },
} as const satisfies Record<string, JobTypeDef>;

export type JobType = keyof typeof JOB_TYPES;

export function isJobType(v: unknown): v is JobType {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(JOB_TYPES, v);
}

export function jobTypeDef(type: string): JobTypeDef | null {
  return isJobType(type) ? (JOB_TYPES[type] as JobTypeDef) : null;
}

/** A paid action reserved before the job is sent (conventions C8). Kept on the job input so "Try again" can reserve again. */
export type SpendSpec = { meter: Meter; provider: string; action: string; amountInr: number; amountUsd?: number | null };
