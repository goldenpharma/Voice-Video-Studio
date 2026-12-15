"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { addNote, applyEdit, resolveNote, type EditAnswer, type EditCommand, type NoteView } from "@/lib/editor";
import { renderVideoUrl, startEditorRebuild } from "@/lib/render";

/** Project → Editor (Phase 12). Every member may edit; approvals stay on the Build tab (owner only). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id = z.string().regex(UUID);
const time = z.number().finite().min(0).max(36_000);

const Command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("undo") }),
  z.object({ op: z.literal("redo") }),
  z.object({ op: z.literal("scene"), sceneId: id, kind: z.string().regex(/^[a-z_]{2,30}$/), description: z.string().max(500), spec: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal("visual"), sceneId: id, choice: z.enum(["photo", "drawn", "text", "ai_picture", "ai_clip"]) }),
  z.object({ op: z.literal("split"), sceneId: id, at: time }),
  z.object({ op: z.literal("merge"), sceneId: id }),
  z.object({ op: z.literal("move_cut"), sceneId: id, to: time }),
  z.object({ op: z.literal("reset"), sceneId: id }),
  z.object({ op: z.literal("caption"), wordIndex: z.number().int().min(0).max(200_000), text: z.string().max(80).nullable(), newCue: z.boolean() }),
  z.object({ op: z.literal("sfx_add"), sceneId: id, name: z.string().max(30), at: z.number().finite().min(0).max(600) }),
  z.object({ op: z.literal("sfx_remove"), sceneId: id, index: z.number().int().min(0).max(20) }),
  z.object({
    op: z.literal("sound"),
    sound: z
      .object({
        sfxEnabled: z.boolean(),
        sfxLevelDb: z.number(),
        musicEnabled: z.boolean(),
        musicUnderDb: z.number(),
        fadeIn: z.number(),
        fadeOut: z.number(),
        loop: z.boolean(),
      })
      .partial(),
  }),
]);

/** One change, undo or redo from the editor (saved through `applyEdit`, kept in the project's history). */
export async function applyEditAction(projectId: string, command: unknown): Promise<ActionResult<EditAnswer>> {
  if (!UUID.test(projectId)) return fail("That video is not here.");
  const parsed = Command.safeParse(command);
  if (!parsed.success) return fail("That change could not be read. Reload the page and try again.");
  const me = await requireMember();
  try {
    const r = await applyEdit(me, projectId, parsed.data as EditCommand);
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save that change. Check your internet.");
  }
}

/** "Rebuild changes": only changed scenes drawn again (or only the sound mixed again). Any member. */
export async function rebuildChangesAction(projectId: string): Promise<ActionResult<{ renderId: string; jobId: string; mode: "remix" | "redraw" }>> {
  if (!UUID.test(projectId)) return fail("That video is not here.");
  const me = await requireMember();
  try {
    const r = await startEditorRebuild(me, projectId);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/editor`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not start the rebuild. Try again.");
  }
}

/** The video's play and download links (signed, one hour). */
export async function editorVideoAction(projectId: string, renderId: string): Promise<ActionResult<{ url: string; downloadUrl: string }>> {
  if (!UUID.test(projectId) || !UUID.test(renderId)) return fail("That video is not here.");
  await requireMember();
  const r = await renderVideoUrl(projectId, renderId);
  return r ? { ok: true, data: r } : fail("The video was deleted by the 10-day cleanup. Rebuild to watch again.");
}

/** Notes drawer: a note on a scene (any member, phones too). */
export async function addNoteAction(projectId: string, sceneId: string | null, text: string): Promise<ActionResult<NoteView[]>> {
  if (!UUID.test(projectId) || (sceneId !== null && !UUID.test(sceneId))) return fail("That scene is not here.");
  if (typeof text !== "string" || text.length > 2000) return fail("Notes can be up to 1,000 characters.");
  const me = await requireMember();
  try {
    const r = await addNote(me, projectId, sceneId, text);
    revalidatePath("/");
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save the note. Check your internet.");
  }
}

export async function resolveNoteAction(projectId: string, noteId: string, resolved: boolean): Promise<ActionResult<NoteView[]>> {
  if (!UUID.test(projectId) || !UUID.test(noteId)) return fail("That note is not here.");
  const me = await requireMember();
  try {
    const r = await resolveNote(me, projectId, noteId, resolved === true);
    revalidatePath("/");
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail("Could not save the note. Check your internet.");
  }
}
