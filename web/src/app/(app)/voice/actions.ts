"use server";

import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { studioDb } from "@/lib/supabase/service";
import { acceptChunk, chooseTake, deleteTake, editChunk, generateTake, listTakes, redoChunk, retryTake, takeAudioUrl, type TakeSummary } from "@/lib/voice-takes";
import { listPronunciations } from "@/lib/voices";
import { loadTake } from "@/lib/voice-takes";
import { addVoiceover } from "@/lib/voiceovers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Extra answer for paid voices at or over the confirm level: the browser shows the cost and asks again. */
export type MoneyResult<T = undefined> = ActionResult<T> & { confirmInr?: number; reason?: string };

type Fail = { ok: false; error: string; reason?: string; estimateInr?: number };
function moneyFail(r: Fail): MoneyResult<never> {
  return { ok: false, error: r.error, reason: r.reason, ...(r.reason === "confirm" ? { confirmInr: r.estimateInr ?? 0 } : {}) };
}

const generateInput = z.object({
  script: z.string().max(200_000),
  voiceId: z.string().regex(UUID, "Pick a voice first."),
  language: z.enum(["en-US", "ta"]),
  settings: z.record(z.string(), z.unknown()),
  projectId: z.string().regex(UUID).nullable(),
  confirmed: z.boolean(),
});

export async function generateVoiceAction(raw: z.infer<typeof generateInput>): Promise<MoneyResult<{ takeId: string }>> {
  const member = await requireMember();
  const parsed = generateInput.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form and try again.");
  try {
    const r = await generateTake(member, parsed.data);
    return r.ok ? { ok: true, data: { takeId: r.takeId } } : moneyFail(r);
  } catch {
    return fail("Could not start the voiceover. Check your internet and try again.");
  }
}

const chunkInput = z.object({ takeId: z.string().regex(UUID), idx: z.number().int().min(0).max(10_000) });

export async function redoChunkAction(raw: { takeId: string; idx: number; confirmed: boolean }): Promise<MoneyResult> {
  const member = await requireMember();
  const parsed = chunkInput.extend({ confirmed: z.boolean() }).safeParse(raw);
  if (!parsed.success) return fail("That paragraph is not here.");
  try {
    const r = await redoChunk(member, parsed.data.takeId, parsed.data.idx, parsed.data.confirmed);
    return r.ok ? { ok: true } : moneyFail(r);
  } catch {
    return fail("Could not start the redo. Try again.");
  }
}

export async function acceptChunkAction(raw: { takeId: string; idx: number }): Promise<ActionResult> {
  const member = await requireMember();
  const parsed = chunkInput.safeParse(raw);
  if (!parsed.success) return fail("That paragraph is not here.");
  const r = await acceptChunk(member, parsed.data.takeId, parsed.data.idx);
  return r.ok ? { ok: true } : fail(r.error);
}

export async function editChunkAction(raw: { takeId: string; idx: number; text: string }): Promise<ActionResult> {
  const member = await requireMember();
  const parsed = chunkInput.extend({ text: z.string().max(10_000) }).safeParse(raw);
  if (!parsed.success) return fail("That paragraph is not here.");
  const r = await editChunk(member, parsed.data.takeId, parsed.data.idx, parsed.data.text);
  return r.ok ? { ok: true } : fail(r.error);
}

export async function chooseTakeAction(takeId: string): Promise<ActionResult> {
  const member = await requireMember();
  if (!UUID.test(takeId)) return fail("That voiceover is not here.");
  const r = await chooseTake(member, takeId);
  if (!r.ok) return fail(r.error);
  // Phase 5: the chosen take goes straight to the Voiceover check.
  const take = await loadTake(takeId);
  if (take?.project_id && take.wav_path) {
    const added = await addVoiceover({ id: member.id, name: member.display_name || member.email }, take.project_id, {
      source: "take",
      takeId: take.id,
      path: take.wav_path,
      name: `Voice Studio take (${new Date(take.created_at).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" })})`,
    }).catch(() => null);
    if (added && !added.ok) return { ok: true, message: `This voiceover is chosen for the video. ${added.error}` };
    if (added?.message) return { ok: true, message: `This voiceover is chosen for the video. ${added.message}` };
  }
  return { ok: true, message: "This voiceover is chosen for the video. Checking it now." };
}

export async function deleteTakeAction(takeId: string): Promise<ActionResult> {
  const member = await requireMember();
  if (!UUID.test(takeId)) return fail("That voiceover is not here.");
  const r = await deleteTake(member, takeId);
  return r.ok ? { ok: true, message: "Take deleted." } : fail(r.error);
}

export async function listTakesAction(projectId: string | null): Promise<ActionResult<TakeSummary[]>> {
  const member = await requireMember();
  if (projectId !== null && !UUID.test(projectId)) return fail("That video is not here.");
  return { ok: true, data: await listTakes(member, projectId) };
}

/** A one-hour link to play or download (never a storage path). */
export async function takeAudioAction(raw: { takeId: string; which: "mp3" | "wav" | "chunk"; idx?: number; download?: boolean }): Promise<ActionResult<{ url: string }>> {
  const member = await requireMember();
  if (!UUID.test(raw.takeId) || !["mp3", "wav", "chunk"].includes(raw.which)) return fail("That file is not here.");
  const url = await takeAudioUrl(member, raw.takeId, raw.which, raw.idx, raw.download === true);
  return url ? { ok: true, data: { url } } : fail("This file was deleted by the 10-day cleanup. Make the voiceover again.");
}

// ------------------------------------------------------------------ pronunciations

const pronInput = z.object({
  channelId: z.string().regex(UUID).nullable(),
  written: z.string().trim().min(1, "Type how it is written.").max(100),
  spoken: z.string().trim().min(1, "Type how it should be said.").max(200),
});

export type PronunciationRow = { id: string; written: string; spoken: string; channel_id: string | null };

export async function addPronunciationAction(raw: z.infer<typeof pronInput>): Promise<ActionResult<PronunciationRow[]>> {
  await requireMember();
  const parsed = pronInput.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form.");
  const { channelId, written, spoken } = parsed.data;
  const db = studioDb();
  const existing = (await listPronunciations(channelId)).find((p) => p.channel_id === channelId && p.written.toLowerCase() === written.toLowerCase());
  const res = existing
    ? await db.from("pronunciations").update({ spoken }).eq("id", existing.id)
    : await db.from("pronunciations").insert({ channel_id: channelId, written, spoken });
  if (res.error) return fail("Could not save. Try again.");
  return { ok: true, data: await listPronunciations(channelId) };
}

export async function removePronunciationAction(raw: { id: string; channelId: string | null }): Promise<ActionResult<PronunciationRow[]>> {
  await requireMember();
  if (!UUID.test(raw.id)) return fail("That line is not here.");
  const { error } = await studioDb().from("pronunciations").delete().eq("id", raw.id);
  if (error) return fail("Could not remove it. Try again.");
  return { ok: true, data: await listPronunciations(raw.channelId && UUID.test(raw.channelId) ? raw.channelId : null) };
}

/** "Try again" on a voiceover whose job failed: the same work as a fresh job, linked to the same take. */
export async function retryTakeAction(takeId: string): Promise<ActionResult> {
  const member = await requireMember();
  if (!UUID.test(takeId)) return fail("That voiceover is not here.");
  try {
    const r = await retryTake(member, takeId);
    return r.ok ? { ok: true } : fail(r.error);
  } catch {
    return fail("Could not start again. Try again.");
  }
}
