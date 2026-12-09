"use server";

import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { startKeyTest, type KeyTestProvider } from "@/lib/voice-library";

const PROVIDERS: KeyTestProvider[] = ["elevenlabs", "google_chirp", "sarvam"];

/** Settings → Keys → Test for ElevenLabs, Google and Sarvam. Owner only. The browser follows the job. */
export async function testVoiceKeyAction(provider: string): Promise<ActionResult<{ jobId: string }>> {
  let me;
  try {
    me = await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("Only the owner can do this.");
    throw e;
  }
  if (!(PROVIDERS as string[]).includes(provider)) return fail("There is no test for this key.");
  try {
    const r = await startKeyTest(me, provider as KeyTestProvider);
    return r.ok ? { ok: true, data: { jobId: r.jobId } } : fail(r.error);
  } catch {
    return fail("Could not start the test. Try again.");
  }
}
