import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { jobTypeDef } from "@/lib/job-types";
import { jobFolder, pathInFolder, type JobRow } from "@/lib/jobs-core";
import { isStudioPath } from "@/lib/media-paths";
import { loadChunks, loadTake, refreshTakeStatus } from "@/lib/voice-takes";
import type { ChunkStatus } from "@/lib/voice-core";
import { markUsesAi } from "@/lib/uses-ai";

/** What happens in the app while and after the worker makes voices (registered in job-handlers.ts). */

const LIVE: ChunkStatus[] = ["making", "checking", "good", "check", "failed"];

function takeIdOf(job: JobRow): string | null {
  const id = job.input?.take_id;
  return typeof id === "string" ? id : null;
}

/** A path the worker reported must be inside the job's own folder (it was checked and registered on completion). */
function ownPath(job: JobRow, path: unknown): string | null {
  const def = jobTypeDef(job.type);
  if (typeof path !== "string" || !def || !isStudioPath(path)) return null;
  return pathInFolder(path, jobFolder(job, def)) ? path : null;
}

const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textOrNull = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);

/** Progress detail `{ chunk: { idx, status, attempt } }` → that paragraph's state pill. */
export async function onVoiceProgress(job: JobRow, detail: Record<string, unknown>): Promise<void> {
  const takeId = takeIdOf(job);
  const chunk = detail.chunk as { idx?: unknown; status?: unknown; attempt?: unknown } | undefined;
  if (!takeId || !chunk || typeof chunk.idx !== "number" || !LIVE.includes(chunk.status as ChunkStatus)) return;
  const patch: Record<string, unknown> = { status: chunk.status };
  if (typeof chunk.attempt === "number") patch.attempt = Math.max(0, Math.min(10, Math.round(chunk.attempt)));
  await studioDb().from("voice_chunks").update(patch).eq("take_id", takeId).eq("idx", chunk.idx);
}

/** voice.generate / voice.redo_chunk finished: save each paragraph's result and the joined take. */
export async function onVoiceComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const takeId = takeIdOf(job);
  if (!takeId) return;
  const take = await loadTake(takeId);
  if (!take) return;
  const db = studioDb();
  const chunks = Array.isArray(result.chunks) ? (result.chunks as Record<string, unknown>[]) : [];
  for (const c of chunks) {
    if (typeof c.idx !== "number") continue;
    const status = c.status === "good" || c.status === "check" || c.status === "failed" ? c.status : "failed";
    await db
      .from("voice_chunks")
      .update({
        status,
        audio_path: ownPath(job, c.audio_path),
        duration_seconds: numOrNull(c.duration),
        md5: textOrNull(c.md5, 64),
        heard_text: textOrNull(c.heard, 2000),
        match_percent: numOrNull(c.match_percent),
        check_note: textOrNull(c.note, 300),
        attempt: typeof c.attempt === "number" ? c.attempt : 0,
        accepted_by: null,
      })
      .eq("take_id", takeId)
      .eq("idx", c.idx);
  }
  const flags = Array.isArray(result.flags) ? (result.flags as Record<string, unknown>[]) : [];
  for (const f of flags) {
    if (typeof f.idx !== "number") continue;
    await db.from("voice_chunks").update({ status: "check", check_note: textOrNull(f.note, 300), accepted_by: null }).eq("take_id", takeId).eq("idx", f.idx);
  }

  const wav = ownPath(job, result.wav_path);
  const mp3 = ownPath(job, result.mp3_path);
  const all = await loadChunks(takeId);
  const allHaveAudio = all.every((c) => c.audio_path && c.status !== "changed");
  const patch: Record<string, unknown> = {};
  if (wav && mp3 && allHaveAudio) {
    patch.wav_path = wav;
    patch.mp3_path = mp3;
    patch.duration_seconds = numOrNull(result.duration);
    patch.peaks = Array.isArray(result.peaks) ? (result.peaks as unknown[]).slice(0, 400).map((p) => Math.max(0, Math.min(1, Number(p) || 0))) : null;
  } else {
    // The old joined take no longer matches its paragraphs.
    patch.wav_path = null;
    patch.mp3_path = null;
    patch.duration_seconds = null;
    patch.peaks = null;
  }
  if (job.ledger_id) {
    const { data } = await db.from("cost_ledger").select("amount_inr, status").eq("id", job.ledger_id).maybeSingle();
    const row = data as { amount_inr: number | string; status: string } | null;
    if (row && row.status === "final") patch.cost_inr = Math.round(((Number(take.cost_inr) || 0) + (Number(row.amount_inr) || 0)) * 100) / 100;
  }
  await db.from("voice_takes").update(patch).eq("id", takeId);
  await refreshTakeStatus(takeId);
  // Phase 11: a voice made by the studio for a video is an AI voice (altered-content flag for the upload).
  if (patch.wav_path && take.project_id) await markUsesAi(take.project_id);
}

/** voice.preview finished: keep the 8-second sample on the voice (made once). */
export async function onPreviewComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const voiceId = typeof result.voice_row_id === "string" ? result.voice_row_id : (job.input?.voice_row_id as string | undefined);
  const path = ownPath(job, result.preview_path);
  if (!voiceId || !path) return;
  await studioDb().from("voices").update({ preview_path: path }).eq("id", voiceId).is("preview_path", null);
}
