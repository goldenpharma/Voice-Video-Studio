"use server";

import { revalidatePath } from "next/cache";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { setAuditApproved } from "@/lib/audit-switch";

/** Settings → About → "YouTube audit approved" (owner only; the word APPROVED is checked again on the server). */
export async function setAuditApprovedAction(on: boolean, typed: string): Promise<ActionResult> {
  let me;
  try {
    me = await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("Only the owner can change this.");
    throw e;
  }
  try {
    const r = await setAuditApproved(me, Boolean(on), String(typed ?? "").slice(0, 40));
    if (!r.ok) return fail(r.error, "typed");
    revalidatePath("/settings");
    revalidatePath("/projects", "layout");
    return { ok: true, message: on ? "Direct upload is switched on." : "Direct upload is switched off. Uploads use the Studio hand-off." };
  } catch {
    return fail("Could not save. Try again.");
  }
}
