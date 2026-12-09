"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { isOwner } from "@/lib/members";
import { fail, type ActionResult } from "@/lib/action-result";
import { createUploadUrl } from "@/lib/storage";
import { publicSupabaseEnv } from "@/lib/env";
import { checkSampleFile } from "@/lib/voice-core";
import { OWNER_ONLY, createClone, deleteClone, discardPendingClone } from "@/lib/voice-clone";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type SampleTarget = { voiceId: string; path: string; token: string; signedUrl: string; tusEndpoint: string | null };

/** Signed upload for the voice recording (straight to storage; nothing large passes through the app server). */
export async function prepareSampleUploadAction(fileName: string, bytes: number): Promise<ActionResult<SampleTarget>> {
  const me = await requireMember();
  if (!isOwner(me)) return fail(OWNER_ONLY);
  const check = checkSampleFile(String(fileName), Number(bytes));
  if (!check.ok) return fail(check.error, "file");
  try {
    const voiceId = crypto.randomUUID();
    const up = await createUploadUrl({ scope: "voice", voiceId, file: `upload.${check.ext}` });
    const env = publicSupabaseEnv();
    return { ok: true, data: { voiceId, ...up, tusEndpoint: env ? `${env.url.replace(/\/$/, "")}/storage/v1/upload/resumable/sign` : null } };
  } catch {
    return fail("Could not get the upload ready. Check your internet and try again.");
  }
}

const createInput = z.object({
  voiceId: z.string().regex(UUID),
  name: z.string().max(200),
  fileName: z.string().max(300),
  bytes: z.number().int().nonnegative(),
  path: z.string().max(300),
  consent: z.boolean(),
});

export async function createVoiceAction(raw: z.input<typeof createInput>): Promise<ActionResult<{ voiceId: string; jobId: string }>> {
  const me = await requireMember();
  if (!isOwner(me)) return fail(OWNER_ONLY);
  const parsed = createInput.safeParse(raw);
  if (!parsed.success) return fail("Check the form and try again.");
  try {
    const r = await createClone(me, parsed.data);
    return r.ok ? { ok: true, data: { voiceId: r.voiceId, jobId: r.jobId } } : fail(r.error);
  } catch {
    return fail("Could not save the voice. Try again.");
  }
}

export async function discardVoiceAction(voiceId: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(voiceId)) return { ok: true };
  const r = await discardPendingClone(me, voiceId);
  return r.ok ? { ok: true } : fail(r.error);
}

export async function deleteVoiceAction(voiceId: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(voiceId)) return fail("That voice is not here.");
  try {
    const r = await deleteClone(me, voiceId);
    if (!r.ok) return fail(r.error);
  } catch {
    return fail("Could not delete the voice. Try again.");
  }
  revalidatePath("/voices");
  return { ok: true, message: "Voice deleted." };
}
