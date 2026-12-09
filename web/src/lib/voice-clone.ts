import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { startJob } from "@/lib/jobs";
import { jobTypeDef } from "@/lib/job-types";
import { jobFolder, pathInFolder, type JobRow } from "@/lib/jobs-core";
import { isStudioPath, mediaPath } from "@/lib/media-paths";
import type { Member } from "@/lib/members";
import { isOwner } from "@/lib/members";
import { registerFile } from "@/lib/storage";
import { deleteStoredFiles, getVoiceRow } from "@/lib/voices";
import { CONSENT_SENTENCE, checkSampleFile } from "@/lib/voice-core";

/**
 * Your own voice (Chatterbox clone). Owner only (Assumed A4.7) and only after the consent tick (rule 9):
 * the exact sentence, who ticked it and when are stored on the voice.
 */

type Fail = { ok: false; error: string };
export const OWNER_ONLY = "Only the owner can create a voice.";
export const TICK_FIRST = "Tick the box to continue";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where the raw recording goes: voices/<voice id>/upload.<ext> (kept until the check finishes). */
export function uploadPathFor(voiceId: string, ext: string): string {
  return mediaPath({ scope: "voice", voiceId, file: `upload.${ext}` });
}

export type CreateVoiceInput = { voiceId: string; name: string; fileName: string; bytes: number; path: string; consent: boolean };

/** Saves the new voice (hidden until its recording passes the checks) and starts voice.clone_check. */
export async function createClone(member: Member, req: CreateVoiceInput): Promise<{ ok: true; voiceId: string; jobId: string } | Fail> {
  if (!isOwner(member)) return { ok: false, error: OWNER_ONLY };
  if (req.consent !== true) return { ok: false, error: TICK_FIRST };
  const name = (req.name ?? "").trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, error: "Give the voice a name." };
  if (name.length > 60) return { ok: false, error: "Keep the name under 60 characters." };
  if (!UUID.test(req.voiceId)) return { ok: false, error: "Upload the recording again." };
  const check = checkSampleFile(req.fileName, req.bytes);
  if (!check.ok) return { ok: false, error: check.error };
  if (req.path !== uploadPathFor(req.voiceId, check.ext)) return { ok: false, error: "Upload the recording again." };

  const db = studioDb();
  const now = new Date().toISOString();
  const { error } = await db.from("voices").insert({
    id: req.voiceId,
    provider: "chatterbox",
    provider_voice_id: req.voiceId,
    name,
    style: "Your voice",
    accent: "",
    language: "en-US",
    category: "Storytelling",
    is_paid: false,
    is_clone: true,
    sample_path: req.path,
    consent_text: CONSENT_SENTENCE,
    consent_by: member.id,
    consent_at: now,
    default_settings: {},
    enabled: false,
    created_by: member.id,
  });
  if (error) return { ok: false, error: "Could not save the voice. Try again." };
  await registerFile({ path: req.path, kind: "voice_sample_upload", retention: "keep", bytes: req.bytes, userId: member.id }).catch(() => undefined);

  const started = await startJob({
    type: "voice.clone_check",
    projectId: null,
    title: `Checking the recording for ${name}`,
    input: { voice_row_id: req.voiceId },
    files: { sample: req.path },
    actor: { id: member.id, name: member.display_name || member.email },
  });
  if (!started.ok) {
    await removeClone(req.voiceId);
    return { ok: false, error: started.message };
  }
  return { ok: true, voiceId: req.voiceId, jobId: started.jobId };
}

/** Removes a clone's files and its row (takes keep their audio; their voice shows as removed). */
async function removeClone(voiceId: string): Promise<void> {
  const voice = await getVoiceRow(voiceId);
  if (!voice || !voice.is_clone) return;
  const { data } = await studioDb().from("media_files").select("path").ilike("path", `voices/${voiceId}/%`);
  const uploads = ((data ?? []) as { path: string }[]).map((r) => r.path);
  await deleteStoredFiles([voice.sample_path, voice.preview_path, ...uploads]);
  await studioDb().from("voices").delete().eq("id", voiceId);
}

/** Owner: Delete voice (the sample and the clone). Stock and paid voices cannot be deleted, only hidden. */
export async function deleteClone(member: Member, voiceId: string): Promise<{ ok: true } | Fail> {
  if (!isOwner(member)) return { ok: false, error: "Only the owner can delete a voice." };
  const voice = await getVoiceRow(voiceId);
  if (!voice) return { ok: false, error: "That voice is not here." };
  if (!voice.is_clone) return { ok: false, error: "Only your own voices can be deleted." };
  await removeClone(voiceId);
  return { ok: true };
}

/** The owner leaves a voice whose check failed or never finished (removes it again). */
export async function discardPendingClone(member: Member, voiceId: string): Promise<{ ok: true } | Fail> {
  if (!isOwner(member)) return { ok: false, error: OWNER_ONLY };
  const voice = await getVoiceRow(voiceId);
  if (voice && voice.is_clone && !voice.enabled) await removeClone(voiceId);
  return { ok: true };
}

function ownPath(job: JobRow, path: unknown): string | null {
  const def = jobTypeDef(job.type);
  if (typeof path !== "string" || !def || !isStudioPath(path)) return null;
  return pathInFolder(path, jobFolder(job, def)) ? path : null;
}

/**
 * voice.clone_check finished. Passed: keep the clean copy and the preview, show the voice in My voices and
 * delete the raw upload. Failed a check: remove the voice again (the job result lists the measured problems).
 */
export async function onCloneCheckComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const voiceId = typeof job.input?.voice_row_id === "string" ? job.input.voice_row_id : null;
  if (!voiceId) return;
  const voice = await getVoiceRow(voiceId);
  if (!voice || !voice.is_clone) return;
  const sample = ownPath(job, result.sample_path);
  const preview = ownPath(job, result.preview_path);
  if (result.ok === true && sample && preview) {
    const raw = voice.sample_path;
    await studioDb().from("voices").update({ sample_path: sample, preview_path: preview, enabled: true }).eq("id", voiceId);
    if (raw && raw !== sample) await deleteStoredFiles([raw]);
    return;
  }
  await removeClone(voiceId);
}
