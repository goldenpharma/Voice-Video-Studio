"use server";

import { revalidatePath } from "next/cache";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { channelFormSchema, type ChannelForm } from "@/lib/channels-core";
import { resetChannel, updateChannel } from "@/lib/channels";
import { getVoiceRow } from "@/lib/voices";

const NOT_OWNER = fail("Only the owner can change channel rules.");

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function saveChannelAction(slug: string, input: ChannelForm): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  const parsed = channelFormSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue?.message && !issue.message.startsWith("Invalid") && !issue.message.startsWith("Too") ? issue.message : "Check this field.", String(issue?.path[0] ?? ""));
  }
  try {
    const voiceId = parsed.data.default_voice_id;
    if (voiceId) {
      const voice = await getVoiceRow(voiceId);
      if (!voice || !voice.enabled) return fail("Pick a voice from the list.", "default_voice_id");
      if (voice.language !== parsed.data.language) return fail("This voice does not speak the channel's language.", "default_voice_id");
    }
    const ok = await updateChannel(slug, parsed.data, me.id);
    if (!ok) return fail("That channel is not here.");
    revalidatePath("/channels");
    revalidatePath(`/channels/${slug}`);
    return { ok: true, message: "Saved." };
  } catch {
    return fail("Could not save. Try again.");
  }
}

export async function resetChannelAction(slug: string): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  try {
    const ok = await resetChannel(slug, me.id);
    if (!ok) return fail("There are no starting rules saved for this channel.");
    revalidatePath("/channels");
    revalidatePath(`/channels/${slug}`);
    return { ok: true, message: "Starting rules are back." };
  } catch {
    return fail("Could not reset. Try again.");
  }
}
