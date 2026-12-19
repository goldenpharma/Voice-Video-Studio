import "server-only";
import { studioDb, type StudioDb } from "@/lib/supabase/service";
import { rowsByPath } from "@/lib/media-lookup";
import { FINISHED_VIDEO_KIND, VOICEOVER_KINDS } from "@/lib/retention-core";

const FINISHED_STATUSES = ["ready", "approved"];

/** Project → storage path of its latest finished full video (ready or approved, with its file), for these projects. */
export async function finishedVideos(db: StudioDb, projectIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(projectIds)];
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const { data, error } = await db
    .from("renders")
    .select("project_id, video_path, created_at")
    .in("project_id", ids)
    .eq("kind", "full")
    .in("status", FINISHED_STATUSES)
    .not("video_path", "is", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Could not read finished videos");
  for (const r of (data ?? []) as { project_id: string; video_path: string }[]) if (!out.has(r.project_id)) out.set(r.project_id, r.video_path);
  return out;
}

/** Path → project for the paths (of these) that are a project's current voiceover audio. */
export async function voiceoverPathsFor(db: StudioDb, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const col of ["original_path", "wav_path"] as const) {
    const rows = (await rowsByPath(paths, (batch) => db.from("voiceovers").select(`project_id, ${col}`).eq("is_current", true).in(col, batch))) as Record<string, string | null>[];
    for (const r of rows) if (r[col] && r.project_id) out.set(r[col]!, r.project_id);
  }
  return out;
}

export type KeptStatus = { voiceoverKept: boolean; videoKept: boolean };

/** What the keep rules are holding for one project right now (for the Voice tab message). */
export async function keptStatus(projectId: string): Promise<KeptStatus> {
  const db = studioDb();
  const { data: files, error } = await db.from("media_files").select("path, kind, downloaded_at").eq("project_id", projectId).is("deleted_at", null);
  if (error) throw new Error("Could not read files");
  const live = (files ?? []) as { path: string; kind: string; downloaded_at: string | null }[];
  const latest = (await finishedVideos(db, [projectId])).get(projectId) ?? null;
  const { data: vo } = await db.from("voiceovers").select("original_path, wav_path").eq("project_id", projectId).eq("is_current", true);
  const voPaths = new Set(((vo ?? []) as { original_path: string | null; wav_path: string | null }[]).flatMap((v) => [v.original_path, v.wav_path]).filter((p): p is string => Boolean(p)));
  let hasVoice = live.some((f) => VOICEOVER_KINDS.has(f.kind) || voPaths.has(f.path));
  if (!hasVoice && voPaths.size) {
    // A voice made in the Voice studio may be stored outside the project folder, without a project on its record.
    const rows = (await rowsByPath([...voPaths], (batch) => db.from("media_files").select("path").is("deleted_at", null).in("path", batch))) as { path: string }[];
    hasVoice = rows.length > 0;
  }
  return {
    voiceoverKept: hasVoice && !latest,
    videoKept: live.some((f) => f.kind === FINISHED_VIDEO_KIND && f.path === latest && !f.downloaded_at),
  };
}

/** Marks a render's video as downloaded, which lets the normal cleanup delete it later. */
export async function markVideoDownloaded(videoPath: string, memberId: string | null): Promise<void> {
  const { error } = await studioDb()
    .from("media_files")
    .update({ downloaded_at: new Date().toISOString(), downloaded_by: memberId })
    .eq("path", videoPath)
    .is("downloaded_at", null);
  if (error) throw new Error("Could not record the download");
}

/** The paths (of these) that are a Voice Studio take's current joined audio. */
export async function takeAudioPathsFor(db: StudioDb, paths: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const col of ["mp3_path", "wav_path"] as const) {
    const rows = (await rowsByPath(paths, (batch) => db.from("voice_takes").select(col).in(col, batch))) as Record<string, string | null>[];
    for (const r of rows) if (r[col]) out.add(r[col]!);
  }
  return out;
}

/** "Download MP3/WAV" on a take: marks both of its joined files as downloaded, so the normal cleanup applies again. */
export async function markTakeDownloaded(paths: (string | null)[], memberId: string | null): Promise<void> {
  const list = paths.filter((p): p is string => Boolean(p));
  if (!list.length) return;
  const { error } = await studioDb()
    .from("media_files")
    .update({ downloaded_at: new Date().toISOString(), downloaded_by: memberId })
    .in("path", list)
    .is("downloaded_at", null);
  if (error) throw new Error("Could not record the download");
}
