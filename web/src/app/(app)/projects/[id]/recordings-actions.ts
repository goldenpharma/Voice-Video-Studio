"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { addCrop, addSection, addThirdSide, attachRecording, deleteCrop, deleteSection, removeThirdSide, saveSide } from "@/lib/recordings";

/** Project → Photos tab → Recordings (cards look, Phase 10). All members; every rule is checked in lib/recordings. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

async function run<T>(projectId: string, ids: string[], fn: () => Promise<R<T>>, failText: string): Promise<ActionResult<T>> {
  if (![projectId, ...ids].every((x) => UUID.test(x))) return fail("That video is not here.");
  try {
    const r = await fn();
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(failText);
  }
}

export async function saveSideAction(projectId: string, slot: string, input: { name: string; colour: string }): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => saveSide(me, projectId, slot, { name: input?.name, colour: input?.colour }), "Could not save the side. Try again.");
}

export async function addThirdSideAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => addThirdSide(me, projectId), "Could not add side C. Try again.");
}

export async function removeThirdSideAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [], () => removeThirdSide(me, projectId), "Could not remove side C. Try again.");
}

export async function attachRecordingAction(projectId: string, slot: string, assetId: string, privacyChecked: boolean): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [assetId], () => attachRecording(me, projectId, slot, assetId, privacyChecked === true), "Could not attach the recording. Try again.");
}

export async function addSectionAction(projectId: string, slot: string, input: { name: string; t0: number; t1: number }): Promise<ActionResult<{ id: string }>> {
  const me = await requireMember();
  return run(projectId, [], () => addSection(me, projectId, slot, { name: input?.name, t0: input?.t0, t1: input?.t1 }), "Could not save the section. Try again.");
}

export async function deleteSectionAction(projectId: string, sectionId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [sectionId], () => deleteSection(me, projectId, sectionId), "Could not remove the section. Try again.");
}

export async function addCropAction(projectId: string, slot: string, input: { name: string; box: { x0: number; y0: number; x1: number; y1: number } }): Promise<ActionResult<{ id: string }>> {
  const me = await requireMember();
  return run(projectId, [], () => addCrop(me, projectId, slot, { name: input?.name, box: input?.box }), "Could not save the close-up. Try again.");
}

export async function deleteCropAction(projectId: string, cropId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, [cropId], () => deleteCrop(me, projectId, cropId), "Could not remove the close-up. Try again.");
}
