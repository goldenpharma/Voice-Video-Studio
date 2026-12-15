"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { getProject } from "@/lib/projects";
import { validOptions, type CaptionOptions } from "@/lib/captions-core";
import { plainTextFor, previewUrl, saveCaptionChoice, srtFor, startCaptionPreview } from "@/lib/captions";

/** Build tab → Captions card (Phase 5). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function open(projectId: string, allowArchived = false): Promise<boolean> {
  if (!UUID.test(projectId)) return false;
  const p = await getProject(projectId);
  return Boolean(p && (allowArchived || !p.archived_at));
}

export async function saveCaptionChoiceAction(projectId: string, styleId: string, options: CaptionOptions, burn: boolean): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(styleId) || !validOptions(options) || typeof burn !== "boolean") return fail("Pick a style, a position, a size and 2 to 8 words.");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    const r = await saveCaptionChoice(me, projectId, { styleId, options, burn });
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save the caption choice. Try again.");
  }
}

export async function captionPreviewAction(projectId: string, styleId: string, options: CaptionOptions): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(styleId) || !validOptions(options)) return fail("Pick a style, a position, a size and 2 to 8 words.");
  try {
    if (!(await open(projectId))) return fail("That video is not here, or it is archived.");
    const r = await startCaptionPreview(me, projectId, { styleId, options });
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, data: r.data } : fail(r.error);
  } catch {
    return fail("Could not start the preview. Try again.");
  }
}

export async function captionPreviewUrlAction(projectId: string, jobId: string): Promise<ActionResult<{ url: string }>> {
  await requireMember();
  if (!UUID.test(jobId)) return fail("That preview is not here.");
  try {
    if (!(await open(projectId, true))) return fail("That video is not here.");
    const url = await previewUrl(projectId, jobId);
    return url ? { ok: true, data: { url } } : fail("This preview was deleted by the 10-day cleanup. Make it again.");
  } catch {
    return fail("Could not open the preview. Try again.");
  }
}

export async function captionDownloadAction(projectId: string, kind: "srt" | "txt"): Promise<ActionResult<{ text: string }>> {
  await requireMember();
  if (kind !== "srt" && kind !== "txt") return fail("Pick SRT or plain text.");
  try {
    if (!(await open(projectId, true))) return fail("That video is not here.");
    const text = kind === "srt" ? await srtFor(projectId) : await plainTextFor(projectId);
    return text ? { ok: true, data: { text } } : fail("Check the voiceover first.");
  } catch {
    return fail("Could not make the file. Try again.");
  }
}
