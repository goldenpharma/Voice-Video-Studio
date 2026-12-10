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
    uploads: { voiceover_wav: "working", voice_peaks: "working" },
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
  // Phase 6 — Research and Fact check. Claude jobs use the owner's Claude key on its own meter (`claude`).
  "llm.angles": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Asking Claude for angles",
  },
  "llm.titles": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Asking Claude for 3 titles",
  },
  "llm.script_part": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Writing the script with Claude",
  },
  "llm.rewrite_line": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Rewriting one line",
  },
  "llm.fact_list": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Finding the facts in the script",
  },
  "llm.fact_check": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Checking the facts",
  },
  "llm.key_test": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Testing the Claude key",
  },
  // Phase 7 — scene plan (STOP 1). Claude on the `claude` meter, like Phase 6.
  "llm.scene_plan": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "scenes",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Planning the scenes",
  },
  "llm.scene_redo": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "scenes",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Planning one scene again",
  },
  // Phase 8 — photos & media: fetch + quality gate, treatments, "Find photos for all". Free (CPU, Modal credit).
  "asset.ingest": {
    compute: "cpu",
    keys: [],
    uploads: { asset_original: "working", asset_preview: "working" },
    tool: "media",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Fetching and checking a photo",
  },
  "asset.treat": {
    compute: "cpu",
    keys: [],
    uploads: { asset_card: "working", asset_cutout: "working", asset_crop: "working" },
    tool: "media",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making a version of the photo",
  },
  "asset.auto_pick": {
    compute: "cpu",
    keys: [],
    uploads: { asset_original: "working", asset_preview: "working" },
    tool: "media",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Finding photos for all scenes",
  },
  "research.transcripts": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Fetching competitor transcripts",
  },
  "research.similarity": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "research",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Comparing your lines with the competitors'",
  },
  // Phase 9 — the video builder (all on the worker's CPU pool). The full video is `final` (24 hours, rule 6).
  "render.sample": {
    compute: "cpu",
    keys: [],
    uploads: { render_sample: "working", render_frame: "working", render_sheet: "working", scene_thumb: "working" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "needs_owner",
    defaultTitle: "Building the 2-minute sample",
  },
  "render.full": {
    compute: "cpu",
    keys: [],
    uploads: { render_full: "final", render_part: "working", render_frame: "working", render_sheet: "working", scene_thumb: "working" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Building the full video",
  },
  "render.join": {
    compute: "cpu",
    keys: [],
    uploads: { render_full: "final", render_frame: "working", render_sheet: "working", scene_thumb: "working" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Joining the two halves",
  },
  "render.contact_sheet": {
    compute: "cpu",
    keys: [],
    uploads: { render_frame: "working" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making more frames",
  },
  // Phase 12 — the editor. "Rebuild changes" when only the sound changed: the picture is copied bit for bit,
  // the sound mixed again and checked (rule 16). Waveform files for the timeline (20 points a second).
  "render.remix": {
    compute: "cpu",
    keys: [],
    uploads: { render_sample: "working", render_full: "final" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Mixing the sound again",
  },
  "audio.peaks": {
    compute: "cpu",
    keys: [],
    uploads: { voice_peaks: "working", music_peaks: "working" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Drawing the waveform",
  },
  // Phase 10 — "Preview this scene": three stills of one scene, any look (worker CPU pool, no ₹ cost).
  "render.scene_stills": {
    compute: "cpu",
    keys: [],
    uploads: { scene_still: "working" },
    tool: "render",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Previewing a scene",
  },
  "music.generate": {
    compute: "cpu",
    keys: ["elevenlabs_api_key"],
    uploads: { music_track: "working" },
    tool: "music",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making a music track",
  },
  "music.ingest": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "music",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Checking the music track",
  },
  "ai.picture": {
    compute: "cpu",
    keys: ["runpod_api_key"],
    uploads: { ai_picture: "working", ai_preview: "working" },
    tool: "ai",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Painting AI pictures",
  },
  "ai.clip": {
    compute: "cpu",
    keys: ["runpod_api_key"],
    uploads: { ai_clip: "working", ai_preview: "working" },
    tool: "ai",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making an AI clip",
  },
  "ai.key_test": {
    compute: "cpu",
    keys: ["runpod_api_key"],
    uploads: {},
    tool: "ai",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Testing the RunPod key",
  },
  // Phase 13 — Edit by text. Recordings uploaded without a video live under tools/edit/; built videos under their project.
  "edit.ingest": {
    compute: "gpu",
    keys: [],
    uploads: { edit_proxy: "working", edit_poster: "working", edit_peaks: "working" },
    tool: "edit",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Reading the recording",
  },
  "edit.export": {
    compute: "cpu",
    keys: [],
    uploads: { edit_video: "final", edit_srt: "final" },
    tool: "edit",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Exporting the edited video",
  },
  // Paid voices run on the CPU pool and name their key per job (startJob `compute`/`keys`), as for voice.generate.
  "edit.revoice": {
    compute: "gpu",
    keys: [],
    uploads: { revoice_audio: "working" },
    tool: "edit",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Re-voicing a sentence",
  },
  // Phase 14 — Shorts cutter. Sources without a project (Edit-by-text exports) live under tools/shorts/.
  "shorts.find": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "shorts",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Looking for good moments",
  },
  "shorts.render": {
    compute: "cpu",
    keys: [],
    uploads: { short_video: "final" },
    tool: "shorts",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Making Shorts",
  },
  "shorts.zip": {
    compute: "cpu",
    keys: [],
    uploads: { shorts_zip: "final" },
    tool: "shorts",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Packing the Shorts into one zip",
  },
  // Optional: Claude ranks the free scorer's windows (the owner's Claude key, `claude` meter).
  "llm.shorts_pick": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "shorts",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Asking Claude to pick Shorts moments",
  },
  // Phase 15 — upload pack: the real size, picture hash and browse-size preview of an uploaded thumbnail (free),
  // and Claude's hook, tags and pinned comment (Claude meter). Titles reuse llm.titles.
  "thumb.check": {
    compute: "cpu",
    keys: [],
    uploads: { thumb_preview: "working" },
    tool: "upload",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Checking a thumbnail",
  },
  "llm.description_bits": {
    compute: "cpu",
    keys: ["anthropic_api_key"],
    uploads: {},
    tool: "upload",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Asking Claude for the hook, tags and pinned comment",
  },
  // Phase 16 — schedule and upload. The hand-off zip (free) and the direct upload (only after "Audit approved";
  // the app refuses this type when the switch is off, whoever asks — rule 15). The upload's access token is made
  // fresh at send time and sealed into the request; it is never stored.
  "upload.pack_zip": {
    compute: "cpu",
    keys: [],
    uploads: { upload_zip: "final" },
    tool: "upload",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Packing the hand-off zip",
  },
  "youtube.upload": {
    compute: "cpu",
    keys: [],
    uploads: {},
    tool: "upload",
    browserStartable: false,
    stepOnDone: "done",
    defaultTitle: "Uploading to YouTube",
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

/**
 * Phase 17 guard review: every job type that can cost money. "always" = it always costs (Claude, RunPod, AI music);
 * "by_provider" = it costs when its voice provider is a paid one. Such a job may only be started through startJob
 * with a `spend` block (reserved on the meter before it is sent). `scripts/check-paid-jobs.mjs` checks the code;
 * startJob refuses one without `spend` at run time.
 */
export type PaidKind = "always" | "by_provider";
export const PAID_JOB_TYPES: Readonly<Partial<Record<JobType, PaidKind>>> = {
  "voice.generate": "by_provider",
  "voice.redo_chunk": "by_provider",
  "voice.preview": "by_provider",
  "edit.revoice": "by_provider",
  "music.generate": "always",
  "ai.picture": "always",
  "ai.clip": "always",
  "llm.angles": "always",
  "llm.titles": "always",
  "llm.script_part": "always",
  "llm.rewrite_line": "always",
  "llm.fact_list": "always",
  "llm.fact_check": "always",
  "llm.key_test": "always",
  "llm.scene_plan": "always",
  "llm.scene_redo": "always",
  "llm.shorts_pick": "always",
  "llm.description_bits": "always",
};

/** Voice providers that cost money (the rest run free on the worker). */
export const PAID_VOICE_PROVIDERS: readonly string[] = ["elevenlabs", "google_chirp", "sarvam"];

/** Does this job, with this input, need a `spend` block? */
export function needsSpend(type: string, input: Record<string, unknown> | null | undefined): boolean {
  const kind = isJobType(type) ? PAID_JOB_TYPES[type] : undefined;
  if (!kind) return false;
  if (kind === "always") return true;
  return PAID_VOICE_PROVIDERS.includes(String(input?.provider ?? ""));
}
