"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { publicSupabaseEnv } from "@/lib/env";
import { createUploadUrl } from "@/lib/storage";
import { getProject } from "@/lib/projects";
import { markVideoDownloaded } from "@/lib/retention";
import { MUSIC_EXTS, MUSIC_MAX_BYTES, cleanSound, type MusicMeta, type SoundSettings } from "@/lib/render-core";
import {
  addMusicUpload,
  approveSample,
  askSampleChanges,
  makeMusicTrack,
  markQcDone,
  musicQuote,
  musicTrackUrl,
  overrideCheck,
  removeMusicTrack,
  getRender,
  renderVideoUrl,
  saveSound,
  sendSample,
  setTick,
  startFull,
  startMoreFrames,
  startSample,
} from "@/lib/render";

/**
 * Build tab (sound, music, the 2-minute sample = STOP 2, the full video) and Check tab (step 7) — Phase 9.
 * Approving the sample and overriding a red check are owner-only; that is checked again in lib/render on the server.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

async function open(projectId: string, allowArchived = false): Promise<boolean> {
  if (!UUID.test(projectId)) return false;
  const p = await getProject(projectId);
  return Boolean(p && (allowArchived || !p.archived_at));
}

async function run<T>(projectId: string, fn: () => Promise<R<T>>, failText: string, allowArchived = false): Promise<ActionResult<T>> {
  try {
    if (!(await open(projectId, allowArchived))) return fail("That video is not here, or it is archived.");
    const r = await fn();
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(failText);
  }
}

export async function buildSampleAction(projectId: string): Promise<ActionResult<{ renderId: string; jobId: string }>> {
  const me = await requireMember();
  return run(projectId, () => startSample(me, projectId), "Could not start the sample. Try again.");
}

export async function buildFullAction(projectId: string): Promise<ActionResult<{ renderId: string; jobId: string }>> {
  const me = await requireMember();
  return run(projectId, () => startFull(me, projectId), "Could not start the full video. Try again.");
}

export async function approveSampleAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, () => approveSample(me, projectId), "Could not save the approval. Try again.");
}

export async function askSampleChangesAction(projectId: string, comment: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, () => askSampleChanges(me, projectId, String(comment ?? "")), "Could not send it back. Try again.");
}

export async function sendSampleAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, () => sendSample(me, projectId), "Could not send it to the owner. Try again.");
}

export async function renderUrlAction(projectId: string, renderId: string): Promise<ActionResult<{ url: string; downloadUrl: string }>> {
  await requireMember();
  if (!UUID.test(renderId)) return fail("That video is not here.");
  return run(
    projectId,
    async () => {
      const links = await renderVideoUrl(projectId, renderId);
      return links ? { ok: true as const, data: links } : { ok: false as const, error: "This video was deleted by the cleanup. Build it again." };
    },
    "Could not open the video. Try again.",
    true,
  );
}

/** Called when someone presses "Download video": the video may now be cleaned up (keep rule 2). */
export async function markDownloadedAction(projectId: string, renderId: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(renderId)) return fail("That video is not here.");
  return run(
    projectId,
    async () => {
      const r = await getRender(renderId);
      if (!r || r.project_id !== projectId || !r.video_path) return { ok: false as const, error: "That video is not here." };
      await markVideoDownloaded(r.video_path, me.id);
      return { ok: true as const, data: undefined };
    },
    "Could not record the download.",
    true,
  );
}

export async function saveSoundAction(projectId: string, settings: SoundSettings): Promise<ActionResult> {
  const me = await requireMember();
  const s = cleanSound(settings);
  if (!s) return fail("Pick a sound effects level, a music level between −22 and −18 dB and fades up to 10 s.");
  return run(projectId, () => saveSound(me, projectId, s), "Could not save the sound settings. Try again.");
}

export type MusicUploadSpot = { path: string; token: string; signedUrl: string; tusEndpoint: string | null };

/** Signed upload for a music track (MP3/WAV/M4A, up to 50 MB); straight to storage, never through Vercel. */
export async function prepareMusicUploadAction(projectId: string, fileName: string, bytes: number): Promise<ActionResult<MusicUploadSpot>> {
  await requireMember();
  const ext = String(fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (!(MUSIC_EXTS as readonly string[]).includes(ext)) return fail("Upload an MP3, WAV or M4A file.", "file");
  if (!(Number(bytes) > 0) || Number(bytes) > MUSIC_MAX_BYTES) return fail("Music files can be up to 50 MB.", "file");
  return run(
    projectId,
    async () => {
      const up = await createUploadUrl({ scope: "project", projectId, kind: "music_upload", ext });
      const env = publicSupabaseEnv();
      return { ok: true as const, data: { ...up, tusEndpoint: env ? `${env.url.replace(/\/$/, "")}/storage/v1/upload/resumable/sign` : null } };
    },
    "Could not get the upload ready. Check your internet and try again.",
  );
}

export async function addMusicUploadAction(
  projectId: string,
  input: { path: string; bytes: number; fileName: string; rights: boolean; meta: MusicMeta },
): Promise<ActionResult<{ trackId: string; jobId: string }>> {
  const me = await requireMember();
  if (!input || typeof input.path !== "string" || typeof input.fileName !== "string" || !input.meta) return fail("Upload the file again.");
  const meta: MusicMeta = {
    title: String(input.meta.title ?? "").slice(0, 200),
    artist: String(input.meta.artist ?? "").slice(0, 200),
    licence: String(input.meta.licence ?? "").slice(0, 300),
    credit: String(input.meta.credit ?? "").slice(0, 500),
  };
  const clean = { path: input.path.slice(0, 300), bytes: Number(input.bytes) || 0, fileName: input.fileName.slice(0, 300), rights: input.rights === true, meta };
  return run(projectId, () => addMusicUpload(me, projectId, clean), "Could not save the track. Try again.");
}

export async function musicQuoteAction(seconds: number): Promise<ActionResult<{ inr: number; usd: number }>> {
  await requireMember();
  try {
    return { ok: true, data: await musicQuote(Number(seconds) || 60) };
  } catch {
    return fail("Could not work out the cost. Try again.");
  }
}

export async function makeMusicAction(projectId: string, prompt: string, seconds: number): Promise<ActionResult<{ trackId: string; jobId: string }>> {
  const me = await requireMember();
  return run(projectId, () => makeMusicTrack(me, projectId, String(prompt ?? ""), Number(seconds)), "Could not start the music track. Try again.");
}

export async function removeMusicAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, () => removeMusicTrack(me, projectId), "Could not remove the music. Try again.");
}

export async function musicUrlAction(projectId: string): Promise<ActionResult<{ url: string }>> {
  await requireMember();
  return run(
    projectId,
    async () => {
      const url = await musicTrackUrl(projectId);
      return url ? { ok: true as const, data: { url } } : { ok: false as const, error: "The track was deleted by the 10-day cleanup. Upload or make it again." };
    },
    "Could not open the track. Try again.",
    true,
  );
}

// ---------------------------------------------------------------- Check tab

export async function setTickAction(projectId: string, renderId: string, key: string, on: boolean): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(renderId) || typeof key !== "string" || typeof on !== "boolean") return fail("That tick is not here.");
  return run(projectId, () => setTick(me, projectId, renderId, key, on), "Could not save the tick. Try again.");
}

export async function overrideCheckAction(projectId: string, renderId: string, key: string, reason: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(renderId) || typeof key !== "string") return fail("That check is not here.");
  return run(projectId, () => overrideCheck(me, projectId, renderId, key.slice(0, 30), String(reason ?? "")), "Could not save the override. Try again.");
}

export async function markQcDoneAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, () => markQcDone(me, projectId), "Could not mark the quality check done. Try again.");
}

export async function moreFramesAction(projectId: string, page: number): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, () => startMoreFrames(me, projectId, Number(page) || 0), "Could not make more frames. Try again.");
}
