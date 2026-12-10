"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { aiPanelView, makeClip, paintAllMissing, paintAllQuote, paintPicture, removeResult, pickResult, type AiPanelView, type PaintAllQuote } from "@/lib/ai";

/** AI pictures and clips (Phase 11). Any member; every paid action is checked and reserved on the server (rules 2, 4, 5). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

async function run<T>(ids: string[], fn: () => Promise<R<T>>, failText: string, projectId?: string): Promise<ActionResult<T>> {
  if (!ids.every((x) => UUID.test(x))) return fail("That scene is not here.");
  try {
    const r = await fn();
    if (projectId) revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(failText);
  }
}

export async function aiPanelAction(projectId: string, sceneId: string): Promise<ActionResult<AiPanelView>> {
  const me = await requireMember();
  return run([projectId, sceneId], () => aiPanelView(me, projectId, sceneId).then((v) => ("ok" in v ? v : { ok: true as const, data: v })), "Could not load the AI panel. Reload the page.");
}

export async function paintPictureAction(projectId: string, sceneId: string): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run([projectId, sceneId], () => paintPicture(me, projectId, sceneId), "Could not start painting. Try again.", projectId);
}

export async function makeClipAction(projectId: string, sceneId: string, opts: { seconds?: number; startAssetId?: string | null }): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  const seconds = Number(opts?.seconds);
  const startAssetId = typeof opts?.startAssetId === "string" && opts.startAssetId ? opts.startAssetId : null;
  return run([projectId, sceneId], () => makeClip(me, projectId, sceneId, { seconds: Number.isFinite(seconds) ? seconds : undefined, startAssetId }), "Could not start the clip. Try again.", projectId);
}

export async function pickAiResultAction(projectId: string, sceneId: string, generationId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run([projectId, sceneId, generationId], () => pickResult(me, projectId, sceneId, generationId), "Could not use it. Try again.", projectId);
}

export async function removeAiResultAction(projectId: string, sceneId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run([projectId, sceneId], () => removeResult(me, projectId, sceneId), "Could not remove it. Try again.", projectId);
}

export async function paintAllQuoteAction(projectId: string): Promise<ActionResult<PaintAllQuote>> {
  await requireMember();
  return run([projectId], async () => ({ ok: true as const, data: await paintAllQuote(projectId) }), "Could not count the pictures. Reload the page.");
}

export async function paintAllAction(projectId: string): Promise<ActionResult<{ jobId: string; sent: number; left: number }>> {
  const me = await requireMember();
  return run([projectId], () => paintAllMissing(me, projectId), "Could not start painting. Try again.", projectId);
}
