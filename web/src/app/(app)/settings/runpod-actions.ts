"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { testRunpodKey } from "@/lib/ai";
import { getSettings, saveSettings } from "@/lib/settings";
import { settingsSchema } from "@/lib/settings-schema";
import { writeAudit } from "@/lib/audit";

/** Settings → Keys → RunPod → Test (free health check) and Settings → Budget → AI pictures and clips. Owner only. */

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function testRunpodKeyAction(): Promise<ActionResult<{ jobId: string }>> {
  const me = await owner();
  if (!me) return fail("Only the owner can do this.");
  try {
    const r = await testRunpodKey(me);
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail("Could not start the test. Try again.");
  }
}

const aiInput = settingsSchema.pick({
  ai_clips_per_video: true,
  ai_clip_attempts_per_video: true,
  runpod_image_endpoint: true,
  runpod_t2v_endpoint: true,
  runpod_i2v_endpoint: true,
});

export async function saveAiSettingsAction(input: z.input<typeof aiInput>): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail("Only the owner can do this.");
  const parsed = aiInput.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return fail(field.startsWith("runpod_") ? "Use the endpoint name as RunPod shows it (small letters, numbers and dashes)." : "This number is outside the allowed range.", field);
  }
  try {
    const before = await getSettings();
    await saveSettings(parsed.data, me.user_id);
    const changes = Object.fromEntries(
      (Object.keys(parsed.data) as (keyof typeof parsed.data)[]).filter((k) => before[k] !== parsed.data[k]).map((k) => [k, { from: before[k], to: parsed.data[k] }]),
    );
    if (Object.keys(changes).length) await writeAudit(me.id, "budget.changed", changes);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved." };
  } catch {
    return fail("Could not save. Try again.");
  }
}
