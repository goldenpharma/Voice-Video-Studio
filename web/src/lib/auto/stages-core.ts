/**
 * Auto video (one prompt in, finished video out): the ordered stages of a run and what each one must provide.
 * Pure: no server imports, so the run page, the engine and tests can all use it. The stage code itself lives in
 * web/src/lib/auto/stages/ (one entry per stage; later phases A2–A6 fill them in).
 */

export const STAGE_ORDER = [
  "script",
  "voice",
  "voice_check",
  "scenes",
  "scene_check",
  "photos",
  "sample",
  "sample_check",
  "full",
  "full_check",
  "package",
  "ready",
] as const;

export type StageId = (typeof STAGE_ORDER)[number];

/** First try + 2 retries (owner rule G4), then the run stops and the owner is told. */
export const MAX_TRIES = 3;

/** A stage that has waited this long without finishing counts as a failed try. */
export const DEFAULT_STAGE_MINUTES = 180;

export type RunOptions = {
  channel_id: string;
  target_minutes: number;
  voice_id: string | null;
  look: string;
  music_on: boolean;
};

export type StageActor = { id: string; name: string };

/** What a stage sees when it starts or is checked. */
export type StageContext = {
  runId: string;
  projectId: string;
  prompt: string;
  options: RunOptions;
  /** 1, 2 or 3. */
  attempt: number;
  /** The job this stage started (if any). */
  jobId: string | null;
  /** Small notes the stage kept for itself (ids, counts, the last failure as a hint for the next try). */
  detail: Record<string, unknown>;
  /** What went wrong on the try before, so the next try can do better ("hint"). */
  lastFailure: string | null;
  /** Who started the run (always the owner, G6); stages act on their behalf. */
  actor: StageActor;
};

export type StageStart = { jobId?: string | null; detail?: Record<string, unknown> } | { fail: string };
/**
 * "waiting" — still going; `{ waiting: true, … }` — still going, and the stage moved on to new work (Phase A2: the
 * next paragraph to make again), so its notes and job are saved; "done"; or `{ fail }` — one failed try.
 */
export type StagePoll =
  | "waiting"
  | "done"
  | { waiting: true; detail?: Record<string, unknown>; jobId?: string | null }
  | { fail: string; detail?: Record<string, unknown> };

export type StageDef = {
  id: StageId;
  /** Plain words for the run page, e.g. "Writing the script". */
  label: string;
  /** Shown on the red card when the stage fails for good. */
  tryInstead: string;
  /** Longest wait before a try counts as failed (default DEFAULT_STAGE_MINUTES). */
  maxMinutes?: number;
  start(ctx: StageContext): Promise<StageStart>;
  poll(ctx: StageContext): Promise<StagePoll>;
};

/** Labels and "Try this instead" lines, one per stage. */
export const STAGE_TEXT: Record<StageId, { label: string; done: string; tryInstead: string }> = {
  script: { label: "Writing the script", done: "Script written", tryInstead: "Make the idea a little more specific, then press Try again. Or start a normal video and paste your own script." },
  voice: { label: "Making the voice", done: "Voice made", tryInstead: "Press Try again, or pick another free voice and start again." },
  voice_check: { label: "Checking the voice", done: "Voice checked", tryInstead: "Open the video and listen to the voice, then press Try again." },
  scenes: { label: "Planning the scenes", done: "Scenes planned", tryInstead: "Press Try again. If it fails again, open the video and plan the scenes by hand." },
  scene_check: { label: "Checking the scene plan", done: "Scene plan checked", tryInstead: "Open the video, fix the scenes it names, then press Try again." },
  photos: { label: "Finding photos", done: "Photos found", tryInstead: "Open the video's Photos tab and add the missing photos, then press Try again." },
  sample: { label: "Making the 2-minute sample", done: "Sample made", tryInstead: "Press Try again. If it fails again, open the video and make the sample by hand." },
  sample_check: { label: "Checking the sample", done: "Sample checked", tryInstead: "Watch the sample in the video, then press Try again." },
  full: { label: "Making the full video", done: "Full video made", tryInstead: "Press Try again. If it fails again, open the video and build it by hand." },
  full_check: { label: "Checking the full video", done: "Full video checked", tryInstead: "Watch the full video, then press Try again." },
  package: { label: "Writing titles, thumbnails and description", done: "Upload details ready", tryInstead: "Open the video's Upload tab and fill in what is missing, then press Try again." },
  ready: { label: "Getting it ready to schedule", done: "Ready to schedule", tryInstead: "Open the video's Upload tab, then press Try again." },
};

export const NOT_BUILT_YET = "This stage is not built yet";

export function isStageId(v: unknown): v is StageId {
  return typeof v === "string" && (STAGE_ORDER as readonly string[]).includes(v);
}

export function nextStage(id: StageId): StageId | null {
  const i = STAGE_ORDER.indexOf(id);
  return i >= 0 && i < STAGE_ORDER.length - 1 ? STAGE_ORDER[i + 1]! : null;
}

export type RunStatus = "running" | "paused" | "failed" | "ready" | "cancelled";
export type StageState = "done" | "current" | "failed" | "paused" | "todo" | "stopped";

/** Each stage's state for the run page's list of ticks. */
export function stageStates(run: { stage: string; status: RunStatus }): { id: StageId; label: string; state: StageState }[] {
  const cur = isStageId(run.stage) ? STAGE_ORDER.indexOf(run.stage) : 0;
  return STAGE_ORDER.map((id, i) => {
    let state: StageState;
    if (run.status === "ready") state = "done";
    else if (i < cur) state = "done";
    else if (i > cur) state = "todo";
    else state = run.status === "running" ? "current" : run.status === "failed" ? "failed" : run.status === "paused" ? "paused" : "stopped";
    return { id, label: STAGE_TEXT[id].label, state };
  });
}

/** Overall progress through the stages, 0–100 (the current stage counts half). */
export function runPercent(run: { stage: string; status: RunStatus }): number {
  if (run.status === "ready") return 100;
  const i = isStageId(run.stage) ? STAGE_ORDER.indexOf(run.stage) : 0;
  return Math.round(((i + 0.5) / STAGE_ORDER.length) * 100);
}

export const STATUS_TEXT: Record<RunStatus, string> = {
  running: "Working",
  paused: "Paused",
  failed: "Stopped — needs you",
  ready: "Ready to schedule",
  cancelled: "Stopped",
};
