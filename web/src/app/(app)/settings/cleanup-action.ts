"use server";

import { fail, type ActionResult } from "@/lib/action-result";
import { requireOwner, ForbiddenError } from "@/lib/auth";

/** Wired to the purge job in task 13. */
export async function runCleanupNowAction(): Promise<ActionResult> {
  try {
    await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("Only the owner can do this.");
    throw e;
  }
  return fail("Cleanup is not ready yet.");
}
