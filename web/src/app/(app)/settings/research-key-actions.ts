"use server";

import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { startClaudeKeyTest } from "@/lib/research";
import { testYouTubeKey } from "@/lib/youtube";

/** Settings → Keys → Test for the Claude key (worker job, tiny cost) and the Google key's YouTube search (free). Owner only. */

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function testClaudeKeyAction(): Promise<ActionResult<{ jobId: string }>> {
  const me = await owner();
  if (!me) return fail("Only the owner can do this.");
  try {
    const r = await startClaudeKeyTest(me);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not start the test. Try again.");
  }
}

export async function testYouTubeKeyAction(): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail("Only the owner can do this.");
  try {
    const r = await testYouTubeKey();
    return r.ok ? { ok: true, message: r.message } : fail(r.message);
  } catch {
    return fail("Could not test YouTube search. Try again.");
  }
}
