"use server";

import { revalidatePath } from "next/cache";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { channelFormSchema, type ChannelForm } from "@/lib/channels-core";
import { resetChannel, saveCompetitorRules, updateChannel } from "@/lib/channels";
import type { CompetitorRules } from "@/lib/youtube-core";
import { getVoiceRow } from "@/lib/voices";
import { disconnect } from "@/lib/youtube-oauth";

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

/** Research → the owner's competitor picking rules (faceless, channel age, English for a US audience, face list). */
export async function saveCompetitorRulesAction(slug: string, input: CompetitorRules): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  if (!input || typeof input !== "object") return fail("Check the rules.");
  const months = Number(input.max_channel_age_months);
  if (!Number.isInteger(months) || months < 1 || months > 240) return fail("Channel age must be 1 to 240 months.", "max_channel_age_months");
  if (typeof input.faceless_only !== "boolean" || typeof input.english_us_only !== "boolean") return fail("Check the rules.");
  if (!Array.isArray(input.face_channels) || input.face_channels.length > 200 || input.face_channels.some((c) => typeof c !== "string" || c.length > 120)) {
    return fail("List up to 200 channel names, one per line.", "face_channels");
  }
  const rules: CompetitorRules = {
    faceless_only: input.faceless_only,
    max_channel_age_months: months,
    english_us_only: input.english_us_only,
    face_channels: [...new Set(input.face_channels.map((c) => c.trim()).filter(Boolean))],
  };
  try {
    const ok = await saveCompetitorRules(slug, rules, me.id);
    if (!ok) return fail("That channel is not here.");
    revalidatePath(`/channels/${slug}`);
    return { ok: true, message: "Competitor rules saved." };
  } catch {
    return fail("Could not save. Try again.");
  }
}

/** Phase 16: Channels → YouTube connection → Disconnect (owner only). Revokes Google's access and removes the sealed token. */
export async function disconnectYouTubeAction(slug: string): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail("Only the owner can disconnect channels.");
  try {
    const r = await disconnect(me, String(slug ?? "").slice(0, 60));
    if (!r.ok) return fail(r.error);
    revalidatePath(`/channels/${slug}`);
    return { ok: true, message: "YouTube disconnected." };
  } catch {
    return fail("Could not disconnect. Try again.");
  }
}
