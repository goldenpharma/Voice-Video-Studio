"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import type { Member } from "@/lib/members";
import { fail, type ActionResult } from "@/lib/action-result";
import { getProject } from "@/lib/projects";
import { AFTER_LIVE_KEYS, type AfterLiveKey } from "@/lib/schedule/summary";
import {
  approveSchedule,
  askScheduleChanges,
  checkOnYouTube,
  markScheduled,
  markStep12Done,
  nextTopicIdeas,
  retryDirectUpload,
  saveWrapUp,
  searchNextTopic,
  sendScheduleToOwner,
  startPackZip,
  suggestNextTopic,
  tickAfterLive,
  undoApproval,
  switchToHandoff,
} from "@/lib/uploads";
import type { NextTopicResult } from "@/lib/research";

/**
 * Project → Upload tab → Schedule (step 11, STOP 3), After it goes live (step 12) and Wrap up (step 13) — Phase 16.
 * Every rule is checked again in lib/uploads: owner-only approval, the 6-hour rule (claimed in the database),
 * "Audit approved" for direct upload, and the search-first rule for the next topic.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string; reason?: string };

async function run<T>(projectId: string, fn: (me: Member) => Promise<R<T>>, failText: string): Promise<ActionResult<T>> {
  const me = await requireMember();
  try {
    if (!UUID.test(String(projectId))) return fail("That video is not here.");
    const p = await getProject(projectId);
    if (!p || p.archived_at) return fail("That video is not here, or it is archived.");
    const r = await fn(me);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/");
    revalidatePath("/schedule");
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error, r.reason);
  } catch {
    return fail(failText);
  }
}

const iso = (v: unknown) => String(v ?? "").slice(0, 40);
const text = (v: unknown, max: number) => String(v ?? "").slice(0, max);

export async function approveScheduleAction(projectId: string, atIso: string): Promise<ActionResult<{ mode: "handoff" | "api" }>> {
  return run(projectId, (me) => approveSchedule(me, projectId, iso(atIso)), "Could not approve. Try again.");
}

export async function sendScheduleAction(projectId: string, atIso: string): Promise<ActionResult<void>> {
  return run(projectId, (me) => sendScheduleToOwner(me, projectId, iso(atIso)), "Could not send it to the owner. Try again.");
}

export async function askScheduleChangesAction(projectId: string, comment: string): Promise<ActionResult<void>> {
  return run(projectId, (me) => askScheduleChanges(me, projectId, text(comment, 1000)), "Could not send it back. Try again.");
}

export async function undoApprovalAction(projectId: string): Promise<ActionResult<void>> {
  return run(projectId, (me) => undoApproval(me, projectId), "Could not change the approval. Try again.");
}

export async function markScheduledAction(projectId: string, link: string): Promise<ActionResult<void>> {
  return run(projectId, (me) => markScheduled(me, projectId, text(link, 300)), "Could not save the link. Try again.");
}

export async function switchToHandoffAction(projectId: string): Promise<ActionResult<void>> {
  return run(projectId, (me) => switchToHandoff(me, projectId), "Could not switch to the hand-off pack. Try again.");
}

export async function retryUploadAction(projectId: string): Promise<ActionResult<void>> {
  return run(projectId, (me) => retryDirectUpload(me, projectId), "Could not start the upload. Try again.");
}

export async function packZipAction(projectId: string): Promise<ActionResult<{ jobId: string }>> {
  return run(projectId, (me) => startPackZip(me, projectId), "Could not start the zip. Try again.");
}

// ---------------------------------------------------------------- step 12

export async function tickAfterLiveAction(projectId: string, key: AfterLiveKey, ok: boolean, note: string): Promise<ActionResult<void>> {
  if (!(AFTER_LIVE_KEYS as readonly string[]).includes(key)) return fail("That check is not here.");
  return run(projectId, (me) => tickAfterLive(me, projectId, key, Boolean(ok), text(note, 500)), "Could not save the tick. Try again.");
}

export async function checkOnYouTubeAction(projectId: string): Promise<ActionResult<{ lines: string[] }>> {
  return run(projectId, (me) => checkOnYouTube(me, projectId), "Could not check on YouTube. Try again.");
}

export async function markStep12DoneAction(projectId: string): Promise<ActionResult<{ report: string[] }>> {
  return run(projectId, (me) => markStep12Done(me, projectId), "Could not save. Try again.");
}

// ---------------------------------------------------------------- step 13

export async function searchNextTopicAction(projectId: string, topic: string): Promise<ActionResult<{ runId: string; coverage: string; results: NextTopicResult[] }>> {
  return run(projectId, (me) => searchNextTopic(me, projectId, text(topic, 200)), "Could not search YouTube. Try again.");
}

export async function suggestNextTopicAction(projectId: string, runId: string, topic: string): Promise<ActionResult<{ jobId: string }>> {
  return run(projectId, (me) => suggestNextTopic(me, projectId, text(runId, 40), text(topic, 200)), "Could not ask Claude. Try again.");
}

export async function nextTopicIdeasAction(projectId: string, jobId: string): Promise<ActionResult<{ angle: string; why: string }[] | null>> {
  return run(projectId, async () => ({ ok: true as const, data: await nextTopicIdeas(projectId, text(jobId, 40)) }), "Could not load the ideas.");
}

export async function saveWrapUpAction(
  projectId: string,
  form: { topic: string; finalTitle: string; worked: string; broke: string; nextTopic: string; searchRunId: string | null },
): Promise<ActionResult<void>> {
  const f = {
    topic: text(form?.topic, 200),
    finalTitle: text(form?.finalTitle, 200),
    worked: text(form?.worked, 2000),
    broke: text(form?.broke, 2000),
    nextTopic: text(form?.nextTopic, 200),
    searchRunId: form?.searchRunId && UUID.test(form.searchRunId) ? form.searchRunId : null,
  };
  return run(projectId, (me) => saveWrapUp(me, projectId, f), "Could not save the notes. Try again.");
}
