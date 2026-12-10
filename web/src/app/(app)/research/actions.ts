"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import {
  applyResearchJob,
  createVideoFromResearch,
  ignoreMatch,
  pasteTranscript,
  runSearch,
  saveResearchScript,
  setPicks,
  startResearchClaude,
  startTranscripts,
  updateChoices,
  type Result,
} from "@/lib/research";
import type { TitleRow } from "@/lib/research-core";

/** Research page (Phase 6). Every action is for any signed-in member; the server checks every rule again. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VIDEO = /^[\w-]{6,20}$/;

function out<T>(r: Result<T>): ActionResult<T> {
  revalidatePath("/research");
  return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
}

async function guard<T>(fn: () => Promise<ActionResult<T>>, failText: string): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch {
    return fail(failText);
  }
}

export async function searchAction(channelId: string, sessionId: string | null, topic: string): Promise<ActionResult<{ sessionId: string }>> {
  const me = await requireMember();
  if (!UUID.test(channelId) || (sessionId !== null && !UUID.test(sessionId)) || typeof topic !== "string") return fail("Pick a channel and type a topic.");
  return guard(async () => out(await runSearch(me, { channelId, sessionId, topic })), "Could not search YouTube. Try again.");
}

export async function picksAction(sessionId: string, videoIds: string[]): Promise<ActionResult> {
  await requireMember();
  if (!UUID.test(sessionId) || !Array.isArray(videoIds) || videoIds.some((v) => typeof v !== "string" || !VIDEO.test(v))) return fail("Pick videos from the list.");
  return guard(async () => out(await setPicks(sessionId, videoIds)), "Could not save your picks. Try again.");
}

export async function transcriptsAction(sessionId: string): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(sessionId)) return fail("That research is not here.");
  return guard(async () => out(await startTranscripts(me, sessionId)), "Could not start fetching transcripts. Try again.");
}

export async function pasteTranscriptAction(sessionId: string, videoId: string, text: string): Promise<ActionResult> {
  await requireMember();
  if (!UUID.test(sessionId) || !VIDEO.test(videoId) || typeof text !== "string") return fail("Paste the transcript into the box.");
  return guard(async () => out(await pasteTranscript(sessionId, videoId, text)), "Could not save the transcript. Try again.");
}

export async function claudeAction(
  sessionId: string,
  what: { kind: "angles" } | { kind: "titles" } | { kind: "script_part"; part: 1 | 2 } | { kind: "rewrite_line"; lineIndex: number; reason: "similar" | "content"; line?: string },
): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(sessionId) || !what || typeof what !== "object") return fail("That research is not here.");
  const ok =
    what.kind === "angles" ||
    what.kind === "titles" ||
    (what.kind === "script_part" && (what.part === 1 || what.part === 2)) ||
    (what.kind === "rewrite_line" && Number.isInteger(what.lineIndex) && (what.reason === "similar" || what.reason === "content") && (what.line === undefined || (typeof what.line === "string" && what.line.length <= 2000)));
  if (!ok) return fail("That is not something Research can do.");
  return guard(async () => out(await startResearchClaude(me, sessionId, what)), "Could not ask Claude. Try again.");
}

export async function choicesAction(
  sessionId: string,
  patch: { step?: number; angle?: string; titles?: TitleRow[]; preferred?: "A" | "B" | "C" | null; targetMinutes?: number },
): Promise<ActionResult> {
  await requireMember();
  if (!UUID.test(sessionId) || !patch || typeof patch !== "object") return fail("That research is not here.");
  if (patch.titles && (!Array.isArray(patch.titles) || patch.titles.some((t) => !t || !["A", "B", "C"].includes(t.slot) || typeof t.title !== "string"))) return fail("Titles need a slot A, B or C.");
  if (patch.preferred !== undefined && patch.preferred !== null && !["A", "B", "C"].includes(patch.preferred)) return fail("Prefer A, B or C.");
  if (patch.angle !== undefined && typeof patch.angle !== "string") return fail("Type the angle as text.");
  return guard(async () => out(await updateChoices(sessionId, patch)), "Could not save. Try again.");
}

export async function saveScriptAction(sessionId: string, text: string): Promise<ActionResult<{ jobId: string } | null>> {
  const me = await requireMember();
  if (!UUID.test(sessionId) || typeof text !== "string") return fail("That research is not here.");
  return guard(async () => out(await saveResearchScript(me, sessionId, text)), "Could not save the script. Try again.");
}

export async function ignoreMatchAction(sessionId: string, lineIndex: number): Promise<ActionResult> {
  await requireMember();
  if (!UUID.test(sessionId) || !Number.isInteger(lineIndex)) return fail("Nothing to ignore.");
  return guard(async () => out(await ignoreMatch(sessionId, lineIndex)), "Could not save. Try again.");
}

export async function createVideoAction(sessionId: string): Promise<ActionResult<{ projectId: string }>> {
  const me = await requireMember();
  if (!UUID.test(sessionId)) return fail("That research is not here.");
  return guard(async () => {
    const r = await createVideoFromResearch(me, sessionId);
    revalidatePath("/");
    return out(r);
  }, "Could not create the video. Try again.");
}

/** The page calls this when a job it shows finishes, so the result is on screen even before the worker's callback ends. */
export async function syncJobAction(jobId: string): Promise<ActionResult> {
  await requireMember();
  if (!UUID.test(jobId)) return fail("That job is not here.");
  return guard(async () => {
    await applyResearchJob(jobId);
    revalidatePath("/research");
    return { ok: true, data: undefined };
  }, "Could not read the result. Reload the page.");
}
