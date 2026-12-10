"use server";

import { revalidatePath } from "next/cache";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { resetStyle, saveStyle } from "@/lib/ai";

/** Settings → Styles (Phase 11). Owner only, checked here whatever the screen shows. */

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function saveStyleAction(slug: string, input: { wording: string; enabled: boolean }): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail("Only the owner can do this.");
  try {
    const r = await saveStyle(me, String(slug ?? ""), { wording: String(input?.wording ?? ""), enabled: input?.enabled === true });
    revalidatePath("/settings/styles");
    return r.ok ? { ok: true, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save the style. Try again.");
  }
}

export async function resetStyleAction(slug: string): Promise<ActionResult<{ wording: string }>> {
  const me = await owner();
  if (!me) return fail("Only the owner can do this.");
  try {
    const r = await resetStyle(me, String(slug ?? ""));
    revalidatePath("/settings/styles");
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not reset the style. Try again.");
  }
}
