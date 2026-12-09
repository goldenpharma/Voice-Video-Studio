"use server";

import { revalidatePath } from "next/cache";
import { requireMember, requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { getVoiceRow, setFavourite } from "@/lib/voices";
import { previewUrl, previewVoice, refreshRemoteVoices } from "@/lib/voice-library";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function favouriteAction(voiceId: string, on: boolean): Promise<ActionResult> {
  const member = await requireMember();
  if (!UUID.test(voiceId) || !(await getVoiceRow(voiceId))) return fail("That voice is not here.");
  try {
    await setFavourite(member.id, voiceId, Boolean(on));
  } catch {
    return fail("Could not save the favourite. Try again.");
  }
  revalidatePath("/voices");
  return { ok: true };
}

export type PreviewAnswer = { url?: string; jobId?: string };

/** Plays the kept preview, or starts making it (paid voices answer with confirmInr first when over the confirm level). */
export async function previewVoiceAction(voiceId: string, confirmed: boolean): Promise<ActionResult<PreviewAnswer> & { confirmInr?: number; reason?: string }> {
  const member = await requireMember();
  if (!UUID.test(voiceId)) return fail("That voice is not here.");
  try {
    const r = await previewVoice(member, voiceId, Boolean(confirmed));
    if (!r.ok) return { ok: false, error: r.error, reason: r.reason, ...(r.reason === "confirm" ? { confirmInr: r.estimateInr ?? 0 } : {}) };
    return { ok: true, data: "url" in r ? { url: r.url } : { jobId: r.jobId } };
  } catch {
    return fail("Could not make the preview. Try again.");
  }
}

export async function previewUrlAction(voiceId: string): Promise<ActionResult<{ url: string }>> {
  await requireMember();
  if (!UUID.test(voiceId)) return fail("That voice is not here.");
  const url = await previewUrl(voiceId);
  return url ? { ok: true, data: { url } } : fail("The preview is not ready yet.");
}

export async function refreshVoicesAction(): Promise<ActionResult<{ jobId: string }>> {
  const me = await owner();
  if (!me) return fail("Only the owner can refresh the voice list.");
  try {
    const r = await refreshRemoteVoices(me);
    return r.ok ? { ok: true, data: { jobId: r.jobId } } : fail(r.error);
  } catch {
    return fail("Could not fetch the voice list. Try again.");
  }
}
