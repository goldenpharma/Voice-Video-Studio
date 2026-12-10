"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import {
  addSceneByHand,
  applyScenePlanJob,
  applySceneRedoJob,
  approveScenePlan,
  askSceneChanges,
  mergeSceneWithNext,
  saveScene,
  sendScenePlan,
  splitSceneAt,
  startScenePlan,
  startSceneRedo,
  switchToPhoto,
  type PlanOptions,
  type ScenePatch,
} from "@/lib/scenes";

/** Project → Scenes tab (Phase 7). All members; approving is owner-only and checked inside approveScenePlan. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

async function run<T>(projectId: string, ids: string[], fn: () => Promise<R<T>>, failText: string): Promise<ActionResult<T>> {
  if (![projectId, ...ids].every((x) => UUID.test(x))) return fail("That scene is not here.");
  try {
    const r = await fn();
    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/");
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(failText);
  }
}

function planOpts(o: unknown): PlanOptions {
  const v = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  return {
    look: String(v.look ?? ""),
    characterStyle: String(v.characterStyle ?? "stick"),
    musicOn: v.musicOn === true,
    notes: typeof v.notes === "string" ? v.notes.slice(0, 2000) : "",
    chapterNo: Number.isInteger(v.chapterNo) ? (v.chapterNo as number) : null,
    paintedStyle: typeof v.paintedStyle === "string" ? v.paintedStyle.slice(0, 40) : null,
  };
}

export async function planScenesAction(projectId: string, opts: PlanOptions): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, [], () => startScenePlan(me, projectId, planOpts(opts)), "Could not ask Claude. Try again.");
}

export async function redoSceneAction(projectId: string, sceneId: string, hint: string): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, [sceneId], () => startSceneRedo(me, projectId, sceneId, typeof hint === "string" ? hint : ""), "Could not ask Claude. Try again.");
}

export async function saveSceneAction(projectId: string, sceneId: string, patch: ScenePatch): Promise<ActionResult<{ reopened: boolean }>> {
  const me = await requireMember();
  if (!patch || typeof patch !== "object") return fail("Nothing to save.");
  return run(projectId, [sceneId], () => saveScene(me, projectId, sceneId, patch), "Could not save the scene. Try again.");
}

export async function switchToPhotoAction(projectId: string, sceneId: string): Promise<ActionResult<{ reopened: boolean }>> {
  const me = await requireMember();
  return run(projectId, [sceneId], () => switchToPhoto(me, projectId, sceneId), "Could not change the scene. Try again.");
}

export async function splitSceneAction(projectId: string, sceneId: string): Promise<ActionResult<{ reopened: boolean }>> {
  const me = await requireMember();
  return run(projectId, [sceneId], () => splitSceneAt(me, projectId, sceneId), "Could not split the scene. Try again.");
}

export async function mergeSceneAction(projectId: string, sceneId: string): Promise<ActionResult<{ reopened: boolean }>> {
  const me = await requireMember();
  return run(projectId, [sceneId], () => mergeSceneWithNext(me, projectId, sceneId), "Could not merge the scenes. Try again.");
}

export async function addSceneAction(projectId: string, at: number | null, opts?: { look?: string; characterStyle?: string; musicOn?: boolean }): Promise<ActionResult<{ reopened: boolean }>> {
  const me = await requireMember();
  const t = typeof at === "number" && Number.isFinite(at) ? at : null;
  return run(projectId, [], () => addSceneByHand(me, projectId, t, opts), "Could not add the scene. Try again.");
}

export async function approveScenePlanAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => approveScenePlan(me, projectId), "Could not save the approval. Try again.");
}

export async function askSceneChangesAction(projectId: string, comment: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => askSceneChanges(me, projectId, typeof comment === "string" ? comment : ""), "Could not send it back. Try again.");
}

export async function sendScenePlanAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => sendScenePlan(me, projectId), "Could not send it to the owner. Try again.");
}

/** The tab calls this when a planning or redo job it shows finishes (the worker callback normally did it already). */
export async function syncSceneJobAction(projectId: string, jobId: string, kind: "plan" | "redo"): Promise<ActionResult> {
  await requireMember();
  return run(
    projectId,
    [jobId],
    async () => {
      if (kind === "redo") await applySceneRedoJob(jobId);
      else await applyScenePlanJob(jobId);
      return { ok: true, data: undefined };
    },
    "Could not read the result. Reload the page.",
  );
}

/** "Preview this scene" (Phase 10): three stills of the scene as it is in the edit panel. Free (worker CPU time). */
export async function previewSceneAction(projectId: string, sceneId: string, draft: { kind: string; spec: Record<string, unknown> }): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(projectId) || !UUID.test(sceneId)) return fail("That scene is not here.");
  try {
    const { startScenePreview } = await import("@/lib/render");
    const r = await startScenePreview(me, projectId, sceneId, { kind: String(draft?.kind ?? ""), spec: draft?.spec ?? {} });
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail("Could not start the preview. Try again.");
  }
}

export async function previewStillsAction(projectId: string, jobId: string): Promise<ActionResult<{ at: string; url: string }[]>> {
  await requireMember();
  if (!UUID.test(projectId) || !UUID.test(jobId)) return fail("That preview is not here.");
  try {
    const { scenePreviewStills } = await import("@/lib/render");
    const r = await scenePreviewStills(projectId, jobId);
    return r ? { ok: true, data: r } : fail("The preview is not ready.");
  } catch {
    return fail("Could not show the preview. Try again.");
  }
}
