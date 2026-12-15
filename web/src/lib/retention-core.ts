/**
 * Keep rules on top of the normal keep time (CLAUDE.md rule 6, changed by the owner on 15/12/2026):
 * 1. A project's voiceover is never deleted while the project has no finished full video.
 * 2. A project's latest finished full video is never deleted until someone downloads it. Older builds it replaced
 *    follow the normal cleanup, so "Build again" does not pile up videos that are never deleted.
 * 3. A Voice Studio take's joined audio (MP3 and WAV) is never deleted until someone downloads it (owner, 15/12/2026).
 *    Only a take's current joined audio is held; an older join replaced by a paragraph redo follows the normal cleanup.
 * Once a rule stops holding a file, the normal cleanup applies again (at most HOLD_GRACE_HOURS later).
 * Pure functions, so the rules can be tested without a database.
 */

/** File kinds that hold a project's voiceover audio. */
export const VOICEOVER_KINDS = new Set(["voiceover", "voiceover_wav", "voiceover_line"]);
/** File kinds of a Voice Studio take's joined audio. */
export const TAKE_AUDIO_KINDS = new Set(["voice_mp3", "voice_wav"]);
/** File kind of the finished full video. */
export const FINISHED_VIDEO_KIND = "render_full";
/** A held file's expiry is pushed this far ahead on every hourly run, so the rest of the app still sees it as alive. */
export const HOLD_GRACE_HOURS = 25;

export type RetainedFile = { id: string; path: string; kind: string; project_id: string | null; downloaded_at: string | null };

export type HoldContext = {
  /** Projects that have a finished full video (ready or approved, with its file). */
  finishedProjects: Set<string>;
  /** Storage path of each project's latest finished full video. */
  latestVideos: Set<string>;
  /** Storage path → project of every project's current voiceover audio (covers voices made in the app, not only uploads). */
  voicePaths: Map<string, string>;
  /** Storage paths of every Voice Studio take's current joined audio (voice_takes.mp3_path / wav_path). */
  takePaths?: Set<string>;
};

export type HoldReason = "voiceover_until_video" | "video_until_downloaded" | "take_until_downloaded";

/** The project whose voiceover this file is, or null when it is not a voiceover file. */
export function voiceoverProject(f: Pick<RetainedFile, "kind" | "path" | "project_id">, ctx: Pick<HoldContext, "voicePaths">): string | null {
  const byPath = ctx.voicePaths.get(f.path);
  if (byPath) return byPath;
  return VOICEOVER_KINDS.has(f.kind) ? f.project_id : null;
}

/** Why a file must be kept now, or null when the normal cleanup may delete it. */
export function holdReason(f: RetainedFile, ctx: HoldContext): HoldReason | null {
  if (f.kind === FINISHED_VIDEO_KIND && !f.downloaded_at && ctx.latestVideos.has(f.path)) return "video_until_downloaded";
  if (TAKE_AUDIO_KINDS.has(f.kind) && !f.downloaded_at && ctx.takePaths?.has(f.path)) return "take_until_downloaded";
  const project = voiceoverProject(f, ctx);
  if (project && !ctx.finishedProjects.has(project)) return "voiceover_until_video";
  return null;
}

export function heldIds(files: RetainedFile[], ctx: HoldContext): Set<string> {
  return new Set(files.filter((f) => holdReason(f, ctx) !== null).map((f) => f.id));
}

export function holdUntil(now: Date): string {
  return new Date(now.getTime() + HOLD_GRACE_HOURS * 3600_000).toISOString();
}

/** Plain words for the Voice tab. */
export function keptMessages(s: { voiceoverKept: boolean; videoKept: boolean }): string[] {
  const out: string[] = [];
  if (s.voiceoverKept) out.push("Your voiceover is kept until the full video is built. It will not be deleted before then.");
  if (s.videoKept) out.push("The finished video is kept until someone downloads it. Download it from the Build tab; the normal cleanup starts after that.");
  return out;
}
