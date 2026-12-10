"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import {
  addFacts,
  applyFactJob,
  applyFactToScript,
  factPanel,
  finishFactCheck,
  keepFact,
  markRight,
  pasteFacts,
  removeFact,
  startCheckFacts,
  startFindFacts,
  type FactPanel,
} from "@/lib/facts";

/** Script tab → Fact check panel (Phase 6). Owner and editors. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

function out<T>(projectId: string, r: R<T>): ActionResult<T> {
  revalidatePath(`/projects/${projectId}`);
  return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
}

async function run<T>(projectId: string, ids: string[], fn: () => Promise<R<T>>, failText: string): Promise<ActionResult<T>> {
  if (![projectId, ...ids].every((x) => UUID.test(x))) return fail("That fact is not here.");
  try {
    return out(projectId, await fn());
  } catch {
    return fail(failText);
  }
}

export async function factPanelAction(projectId: string): Promise<ActionResult<FactPanel>> {
  await requireMember();
  if (!UUID.test(projectId)) return fail("That video is not here.");
  try {
    return { ok: true, data: await factPanel(projectId) };
  } catch {
    return fail("Could not load the facts. Reload the page.");
  }
}

export async function addFactAction(projectId: string, claim: string, line: string): Promise<ActionResult<{ added: number }>> {
  const me = await requireMember();
  if (typeof claim !== "string" || typeof line !== "string") return fail("Type the fact.");
  return run(projectId, [], () => addFacts(me, projectId, [{ claim, line }]), "Could not add the fact. Try again.");
}

export async function pasteFactsAction(projectId: string, text: string): Promise<ActionResult<{ added: number }>> {
  const me = await requireMember();
  if (typeof text !== "string" || text.length > 50_000) return fail("Paste one fact per line.");
  return run(projectId, [], () => pasteFacts(me, projectId, text), "Could not add the facts. Try again.");
}

export async function removeFactAction(projectId: string, factId: string): Promise<ActionResult> {
  await requireMember();
  return run(projectId, [factId], () => removeFact(projectId, factId), "Could not remove the fact. Try again.");
}

export async function findFactsAction(projectId: string): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, [], () => startFindFacts(me, projectId), "Could not ask Claude. Try again.");
}

export async function checkFactsAction(projectId: string, factId: string | null): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, factId ? [factId] : [], () => startCheckFacts(me, projectId, factId ?? undefined), "Could not ask Claude. Try again.");
}

export async function applyFactAction(projectId: string, factId: string): Promise<ActionResult<{ reopened: boolean }>> {
  const me = await requireMember();
  return run(projectId, [factId], () => applyFactToScript(me, projectId, factId), "Could not change the script. Try again.");
}

export async function keepFactAction(projectId: string, factId: string, reason: string): Promise<ActionResult> {
  const me = await requireMember();
  if (typeof reason !== "string") return fail("Say why you are keeping this line.");
  return run(projectId, [factId], () => keepFact(me, projectId, factId, reason), "Could not save. Try again.");
}

export async function markRightAction(projectId: string, factId: string, note: string): Promise<ActionResult> {
  const me = await requireMember();
  if (typeof note !== "string") return fail("Add a short note.");
  return run(projectId, [factId], () => markRight(me, projectId, factId, note), "Could not save. Try again.");
}

export async function finishFactsAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => finishFactCheck(me, projectId), "Could not tick step 1. Try again.");
}

/** The panel calls this when a find/check job it shows finishes. */
export async function syncFactJobAction(projectId: string, jobId: string): Promise<ActionResult> {
  await requireMember();
  return run(projectId, [jobId], async () => {
    await applyFactJob(jobId);
    return { ok: true, data: undefined };
  }, "Could not read the result. Reload the page.");
}
