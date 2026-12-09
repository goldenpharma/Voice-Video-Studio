"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { getProject } from "@/lib/projects";
import { markStep3Done, nudgeSentence, removeChapter, renameChapter, saveTranscript, setChapterStart } from "@/lib/timings";

/** Script tab: Timings panel (chapters, nudges) and Transcript panel (step 3). Phase 5. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SENTENCE_MAX = 5000;

async function open(projectId: string): Promise<boolean> {
  if (!UUID.test(projectId)) return false;
  const p = await getProject(projectId);
  return Boolean(p && !p.archived_at);
}

function done(projectId: string, r: { ok: true; message?: string } | { ok: false; error: string }): ActionResult {
  revalidatePath(`/projects/${projectId}`);
  return r.ok ? { ok: true, message: r.message } : fail(r.error);
}

const validIndex = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < SENTENCE_MAX;

export async function makeChapterAction(projectId: string, sentenceIndex: number, title?: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!validIndex(sentenceIndex)) return fail("That sentence is not here.");
  if (title !== undefined && (typeof title !== "string" || title.length > 200)) return fail("Give the chapter a title (up to 100 letters).", "title");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    return done(projectId, await setChapterStart(me, projectId, sentenceIndex, title));
  } catch {
    return fail("Could not save the chapter. Try again.");
  }
}

export async function renameChapterAction(projectId: string, chapterId: string, title: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(chapterId) || typeof title !== "string" || title.length > 200) return fail("Give the chapter a title (up to 100 letters).", "title");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    return done(projectId, await renameChapter(me, projectId, chapterId, title));
  } catch {
    return fail("Could not save the chapter. Try again.");
  }
}

export async function removeChapterAction(projectId: string, chapterId: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(chapterId)) return fail("That chapter is not here.");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    return done(projectId, await removeChapter(me, projectId, chapterId));
  } catch {
    return fail("Could not remove the chapter. Try again.");
  }
}

export async function nudgeAction(projectId: string, sentenceIndex: number, dir: -1 | 1): Promise<ActionResult> {
  const me = await requireMember();
  if (!validIndex(sentenceIndex) || (dir !== -1 && dir !== 1)) return fail("That sentence is not here.");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    return done(projectId, await nudgeSentence(me, projectId, sentenceIndex, dir));
  } catch {
    return fail("Could not move the start. Try again.");
  }
}

export async function saveTranscriptAction(projectId: string, text: string): Promise<ActionResult<{ left: number }>> {
  const me = await requireMember();
  if (typeof text !== "string" || text.length > 400_000) return fail("This transcript is too long.");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    const r = await saveTranscript(me, projectId, text);
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, message: r.message, data: { left: r.left } } : fail(r.error);
  } catch {
    return fail("Could not save the transcript. Try again.");
  }
}

export async function markStep3Action(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    const r = await markStep3Done(me, projectId);
    revalidatePath("/");
    return done(projectId, r);
  } catch {
    return fail("Could not mark step 3. Try again.");
  }
}
