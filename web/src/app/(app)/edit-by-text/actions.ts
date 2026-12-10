"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { publicSupabaseEnv } from "@/lib/env";
import { createUploadUrl } from "@/lib/storage";
import { checkEditFile } from "@/lib/text-edits-core";
import type { TextEditState } from "@/lib/text-edit-ranges";
import type { CaptionOptions } from "@/lib/captions-core";
import {
  addRecording,
  applyChange,
  deleteEdit,
  openBuiltVideo,
  reattachRecording,
  saveCaptions,
  startExport,
  startRevoice,
  undoRedo,
  putRevoiceIn,
} from "@/lib/text-edits";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRY_AGAIN = "Could not save. Check your internet and try again.";

export type EditUploadSpot = { path: string; token: string; signedUrl: string; tusEndpoint: string | null };

/** Signed upload for a recording (sent straight to storage, never through the app). */
export async function prepareRecordingAction(fileName: string, bytes: number): Promise<ActionResult<EditUploadSpot>> {
  await requireMember();
  const check = checkEditFile(fileName, bytes);
  if (!check.ok) return fail(check.error, "file");
  try {
    const up = await createUploadUrl({ scope: "tool", tool: "edit", ext: check.ext });
    const env = publicSupabaseEnv();
    return { ok: true, data: { ...up, tusEndpoint: env ? `${env.url.replace(/\/$/, "")}/storage/v1/upload/resumable/sign` : null } };
  } catch {
    return fail("Could not get the upload ready. Check your internet and try again.");
  }
}

const uploaded = z.object({
  path: z.string().max(300),
  bytes: z.number().int().positive(),
  fileName: z.string().min(1).max(300),
  language: z.enum(["en-US", "ta"]),
  fingerprint: z.string().max(120).nullable(),
});

export async function addRecordingAction(raw: z.infer<typeof uploaded>): Promise<ActionResult<{ editId: string; jobId: string | null }>> {
  const me = await requireMember();
  const parsed = uploaded.safeParse(raw);
  if (!parsed.success) return fail("Upload the recording again.");
  try {
    const r = await addRecording(me, parsed.data);
    revalidatePath("/edit-by-text");
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save the recording. Check your internet and try again.");
  }
}

export async function reattachAction(editId: string, raw: Omit<z.infer<typeof uploaded>, "language">): Promise<ActionResult<{ jobId: string | null }>> {
  const me = await requireMember();
  const parsed = uploaded.omit({ language: true }).safeParse(raw);
  if (!UUID.test(editId) || !parsed.success) return fail("Upload the recording again.");
  try {
    const r = await reattachRecording(me, editId, parsed.data);
    revalidatePath(`/edit-by-text/${editId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}

export async function openBuiltVideoAction(projectId: string): Promise<ActionResult<{ editId: string }>> {
  const me = await requireMember();
  try {
    const r = await openBuiltVideo(me, projectId);
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail("Could not open the video for editing. Try again.");
  }
}

const range = z.tuple([z.number().int().min(0), z.number().int().min(0)]);
const patchShape = z.object({
  cut: z.array(range).max(20_000).optional(),
  short: z.record(z.string().regex(/^\d{1,6}$/), z.number().min(0).max(10)).optional(),
  fixes: z.record(z.string().regex(/^\d{1,6}$/), z.string().max(60)).optional(),
  revoices: z.array(z.object({ id: z.string().regex(UUID), from: z.number().int().min(0), to: z.number().int().min(0), d: z.number().positive().max(120) })).max(200).optional(),
});

export async function changeAction(editId: string, patch: z.infer<typeof patchShape>, label: string): Promise<ActionResult<{ state: TextEditState }>> {
  const me = await requireMember();
  const parsed = patchShape.safeParse(patch);
  if (!UUID.test(editId) || !parsed.success) return fail("That change could not be saved. Reload the page.");
  try {
    const r = await applyChange(me, editId, parsed.data as Partial<TextEditState>, String(label ?? "").slice(0, 200));
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}

export async function undoRedoAction(editId: string, op: "undo" | "redo"): Promise<ActionResult<{ state: TextEditState }>> {
  const me = await requireMember();
  if (!UUID.test(editId) || (op !== "undo" && op !== "redo")) return fail("Reload the page.");
  try {
    const r = await undoRedo(me, editId, op);
    revalidatePath(`/edit-by-text/${editId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}

export async function captionsAction(editId: string, c: { styleId: string; options: CaptionOptions; burn: boolean }): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(editId)) return fail("Reload the page.");
  try {
    const r = await saveCaptions(me, editId, c);
    revalidatePath(`/edit-by-text/${editId}`);
    return r.ok ? { ok: true, message: r.message } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}

const revoiceShape = z.object({ from: z.number().int().min(0), to: z.number().int().min(0), text: z.string().min(1).max(1000), voiceId: z.string().regex(UUID), confirmed: z.boolean() });

export type RevoiceStart = { ok: true; data: { revoiceId: string; jobId: string } } | { ok: false; error: string; reason?: "confirm" | "cap_reached" | "not_connected"; estimateInr?: number };

export async function revoiceAction(editId: string, raw: z.infer<typeof revoiceShape>): Promise<RevoiceStart> {
  const me = await requireMember();
  const parsed = revoiceShape.safeParse(raw);
  if (!UUID.test(editId) || !parsed.success) return { ok: false, error: "Select one whole sentence and type what to say." };
  try {
    const r = await startRevoice(me, editId, parsed.data);
    revalidatePath(`/edit-by-text/${editId}`);
    return r.ok ? { ok: true, data: r.data! } : r;
  } catch {
    return { ok: false, error: TRY_AGAIN };
  }
}

export async function putRevoiceInAction(editId: string, revoiceId: string): Promise<ActionResult<{ state?: TextEditState; jobId?: string }>> {
  const me = await requireMember();
  if (!UUID.test(editId) || !UUID.test(revoiceId)) return fail("Reload the page.");
  try {
    const r = await putRevoiceIn(me, editId, revoiceId);
    revalidatePath(`/edit-by-text/${editId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}

export async function exportAction(editId: string, o: { srt: boolean; privateChecked: boolean }): Promise<ActionResult<{ exportId: string; jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(editId)) return fail("Reload the page.");
  try {
    const r = await startExport(me, editId, { srt: Boolean(o?.srt), privateChecked: Boolean(o?.privateChecked) });
    revalidatePath(`/edit-by-text/${editId}`);
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}

export async function deleteEditAction(editId: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(editId)) return fail("Reload the page.");
  try {
    const r = await deleteEdit(me, editId);
    revalidatePath("/edit-by-text");
    return r.ok ? { ok: true, message: r.message } : fail(r.error);
  } catch {
    return fail(TRY_AGAIN);
  }
}
