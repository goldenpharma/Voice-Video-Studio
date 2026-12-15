"use server";

import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { testGeminiKey } from "@/lib/gemini-key";

/** Settings → Keys → Gemini → Test (free: lists Gemini's models, no model is run). Owner only. */
export async function testGeminiKeyAction(): Promise<ActionResult> {
  try {
    await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("Only the owner can do this.");
    throw e;
  }
  try {
    const r = await testGeminiKey();
    return r.ok ? { ok: true, message: r.message } : fail(r.message);
  } catch {
    return fail("Could not test the Gemini key. Try again.");
  }
}
