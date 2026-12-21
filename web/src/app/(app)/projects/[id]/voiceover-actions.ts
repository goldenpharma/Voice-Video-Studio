"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { publicSupabaseEnv } from "@/lib/env";
import { createUploadUrl } from "@/lib/storage";
import { getProject } from "@/lib/projects";
import { VOICEOVER_TYPES, checkVoiceoverFile } from "@/lib/projects-core";
import { audioExt, downloadFileName } from "@/lib/audio-download-core";
import {
  acceptVoiceover,
  addUploadedVoiceover,
  checkAgain,
  getVoiceover,
  markRerecord,
  signedUrlFor,
  startSplice,
  storageHas,
  updateScriptToHeard,
} from "@/lib/voiceovers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINE_TYPES: Record<string, string> = { ...VOICEOVER_TYPES, webm: "audio/webm", ogg: "audio/ogg" };
const LINE_MAX_BYTES = 50 * 1024 * 1024;

export type UploadSpot = { path: string; token: string; signedUrl: string; tusEndpoint: string | null };

async function openProject(projectId: string) {
  if (!UUID.test(projectId)) return null;
  const p = await getProject(projectId);
  return p && !p.archived_at ? p : null;
}

function spot(up: { path: string; token: string; signedUrl: string }): UploadSpot {
  const env = publicSupabaseEnv();
  return { ...up, tusEndpoint: env ? `${env.url.replace(/\/$/, "")}/storage/v1/upload/resumable/sign` : null };
}

/** Signed upload for a finished voiceover (MP3, WAV or M4A, from Decible or any tool). */
export async function prepareVoiceoverAction(projectId: string, fileName: string, bytes: number): Promise<ActionResult<UploadSpot>> {
  await requireMember();
  const check = checkVoiceoverFile(fileName, bytes);
  if (!check.ok) return fail(check.error, "file");
  try {
    if (!(await openProject(projectId))) return fail("That video is not here, or it is archived.");
    return { ok: true, data: spot(await createUploadUrl({ scope: "project", projectId, kind: "voiceover", ext: check.ext })) };
  } catch {
    return fail("Could not get the upload ready. Check your internet and try again.");
  }
}

const uploaded = z.object({ path: z.string().max(300), bytes: z.number().int().positive(), fileName: z.string().max(300) });

/** The upload finished: record it, make it the video's voiceover and start the check. */
export async function addVoiceoverAction(projectId: string, raw: z.infer<typeof uploaded>): Promise<ActionResult<{ jobId: string | null }>> {
  const me = await requireMember();
  const parsed = uploaded.safeParse(raw);
  if (!parsed.success) return fail("Upload the voiceover again.");
  const v = parsed.data;
  const check = checkVoiceoverFile(v.fileName, v.bytes);
  if (!check.ok) return fail(check.error, "file");
  try {
    if (!(await openProject(projectId))) return fail("That video is not here, or it is archived.");
    const shape = new RegExp(`^projects/${projectId}/voiceover/[0-9a-f-]{36}\\.${check.ext}$`);
    if (!shape.test(v.path)) return fail("Upload the voiceover again.");
    if (!(await storageHas(v.path))) return fail("The voiceover did not finish uploading. Press Resume.");
    const r = await addUploadedVoiceover(me, projectId, { path: v.path, bytes: v.bytes, name: v.fileName, contentType: VOICEOVER_TYPES[check.ext] ?? null });
    revalidatePath(`/projects/${projectId}`);
    if (!r.ok) return fail(r.error);
    return { ok: true, data: { jobId: r.data?.jobId ?? null }, message: r.message ?? "Voiceover added. Checking it now." };
  } catch {
    return fail("Could not save the voiceover. Check your internet and try again.");
  }
}

async function forVoiceover(voiceoverId: string) {
  if (!UUID.test(voiceoverId)) return null;
  return getVoiceover(voiceoverId);
}

export async function checkAgainAction(voiceoverId: string): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo || !(await openProject(vo.project_id))) return fail("That voiceover is not here.");
    const r = await checkAgain(me, voiceoverId);
    revalidatePath(`/projects/${vo.project_id}`);
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail("Could not start the check. Try again.");
  }
}

export async function acceptVoiceoverAction(voiceoverId: string, listened: boolean, override = false): Promise<ActionResult> {
  const me = await requireMember();
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo || !(await openProject(vo.project_id))) return fail("That voiceover is not here.");
    const r = await acceptVoiceover(me, voiceoverId, Boolean(listened), override === true);
    revalidatePath(`/projects/${vo.project_id}`);
    revalidatePath("/");
    return r.ok ? { ok: true, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not accept the voiceover. Try again.");
  }
}

export async function changedLineAction(voiceoverId: string, runIndex: number, choice: "update_script" | "rerecord"): Promise<ActionResult> {
  const me = await requireMember();
  if (!Number.isInteger(runIndex) || runIndex < 0 || runIndex > 500) return fail("That line is not here.");
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo || !(await openProject(vo.project_id))) return fail("That voiceover is not here.");
    const r = choice === "update_script" ? await updateScriptToHeard(me, voiceoverId, runIndex) : await markRerecord(me, voiceoverId, runIndex);
    revalidatePath(`/projects/${vo.project_id}`);
    return r.ok ? { ok: true, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save this. Try again.");
  }
}

/** Signed upload for one re-recorded line. */
export async function prepareLineAction(voiceoverId: string, fileName: string, bytes: number): Promise<ActionResult<UploadSpot>> {
  await requireMember();
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!(ext in LINE_TYPES)) return fail("Choose an MP3, WAV or M4A file.", "file");
  if (bytes <= 0 || bytes > LINE_MAX_BYTES) return fail("Choose a short recording of just this line (under 50 MB).", "file");
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo || !(await openProject(vo.project_id))) return fail("That voiceover is not here.");
    return { ok: true, data: spot(await createUploadUrl({ scope: "project", projectId: vo.project_id, kind: "voiceover_line", ext })) };
  } catch {
    return fail("Could not get the upload ready. Try again.");
  }
}

const lineInput = z.union([
  z.object({ path: z.string().max(300), bytes: z.number().int().positive(), fileName: z.string().max(300) }),
  z.object({ generate: z.literal(true) }),
]);

/** "Replace this line's audio": splice the new line in at the pauses around the sentence, then check again. */
export async function replaceLineAction(voiceoverId: string, sentenceIndex: number, raw: z.infer<typeof lineInput>): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  const parsed = lineInput.safeParse(raw);
  if (!parsed.success || !Number.isInteger(sentenceIndex) || sentenceIndex < 0) return fail("That line is not here.");
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo || !(await openProject(vo.project_id))) return fail("That voiceover is not here.");
    let how: Parameters<typeof startSplice>[3];
    if ("generate" in parsed.data) how = { generate: true };
    else {
      if (!(await storageHas(parsed.data.path))) return fail("The line did not finish uploading. Try again.");
      const ext = parsed.data.fileName.split(".").pop()?.toLowerCase() ?? "";
      how = { linePath: parsed.data.path, bytes: parsed.data.bytes, contentType: LINE_TYPES[ext] ?? null };
    }
    const r = await startSplice(me, voiceoverId, sentenceIndex, how);
    revalidatePath(`/projects/${vo.project_id}`);
    return r.ok ? { ok: true, data: r.data, message: "Replacing the line. The voiceover is checked again when it is done." } : fail(r.error);
  } catch {
    return fail("Could not start the replacement. Try again.");
  }
}

/** A 1-hour link that saves the voiceover as a file (to use in another platform): the original upload or the WAV copy. */
export async function voiceoverDownloadAction(voiceoverId: string, which: "original" | "wav"): Promise<ActionResult<{ url: string }>> {
  await requireMember();
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo) return fail("That voiceover is not here.");
    const path = which === "wav" ? vo.wav_path : vo.original_path;
    const name = downloadFileName(vo.name, which === "wav" ? "wav" : audioExt(vo.original_path));
    const url = await signedUrlFor(path, name);
    return url ? { ok: true, data: { url } } : fail("This voiceover was deleted after 24 hours. Upload it again to continue.");
  } catch {
    return fail("Could not prepare the download. Try again.");
  }
}

/** A 1-hour link to play the voiceover (made only when Play is pressed). */
export async function voiceoverAudioAction(voiceoverId: string): Promise<ActionResult<{ url: string }>> {
  await requireMember();
  try {
    const vo = await forVoiceover(voiceoverId);
    if (!vo) return fail("That voiceover is not here.");
    const url = (await signedUrlFor(vo.wav_path)) ?? (await signedUrlFor(vo.original_path));
    return url ? { ok: true, data: { url } } : fail("This voiceover was deleted by the 10-day cleanup. Upload it again to continue.");
  } catch {
    return fail("Could not open the voiceover. Try again.");
  }
}
