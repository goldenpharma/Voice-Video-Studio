"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { cancelRun, pauseRun, resumeRun, startRun, type StartInput } from "@/lib/auto/engine";
import type { Member } from "@/lib/members";

const NOT_OWNER = "Only the owner can start or change a video from a prompt.";

async function owner(): Promise<Member | null> {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

/** Start: makes the video and the run, then opens the run page (owner only, G6). */
export async function startAutoRunAction(input: StartInput): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail(NOT_OWNER);
  const r = await startRun(me, input);
  if (!r.ok) return fail(r.error, r.field);
  revalidatePath("/");
  revalidatePath("/auto");
  redirect(`/auto/${r.runId}`);
}

type Control = (runId: string, by: Member) => Promise<{ ok: boolean; message: string }>;

async function control(fn: Control, runId: string): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail(NOT_OWNER);
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return fail("That run is not here.");
  try {
    const r = await fn(runId, me);
    revalidatePath(`/auto/${runId}`);
    return r.ok ? { ok: true, message: r.message } : fail(r.message);
  } catch {
    return fail("Could not change the run. Try again.");
  }
}

export async function pauseAutoRunAction(runId: string): Promise<ActionResult> {
  return control(pauseRun, runId);
}

/** Resume a paused run, or "Try again" after a failure (the stage starts again from try 1). */
export async function resumeAutoRunAction(runId: string): Promise<ActionResult> {
  return control(resumeRun, runId);
}

export async function stopAutoRunAction(runId: string): Promise<ActionResult> {
  return control(cancelRun, runId);
}
