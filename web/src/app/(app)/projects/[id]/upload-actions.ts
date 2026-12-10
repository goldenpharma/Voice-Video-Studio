"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { createUploadUrl } from "@/lib/storage";
import { getProject } from "@/lib/projects";
import { captionDownloadAction } from "./captions-actions";
import {
  addThumbnail,
  removeThumbnail,
  renamePackChapter,
  rereadChapters,
  savePack,
  saveTitles,
  setAltered,
  setTicks,
  suggestBits,
  suggestTitles,
  updateThumbnail,
  type PackPatch,
  type Want,
} from "@/lib/upload-pack";
import { MADE_WITH, THUMB_MAX_BYTES, thumbExt, type MadeWith } from "@/lib/upload/thumbs";
import { SLOTS, type Slot } from "@/lib/upload/titles";

/**
 * Project → Upload tab → Upload pack (Phase 15). Every member can edit; the Tamil channels' altered-content switch is
 * owner-only (checked again in lib/upload-pack). There is no action that makes a thumbnail (rule 13).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

async function run<T>(projectId: string, fn: () => Promise<R<T>>, failText: string): Promise<ActionResult<T>> {
  try {
    if (!UUID.test(projectId)) return fail("That video is not here.");
    const p = await getProject(projectId);
    if (!p || p.archived_at) return fail("That video is not here, or it is archived.");
    const r = await fn();
    revalidatePath(`/projects/${projectId}`);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(failText);
  }
}

const isSlot = (v: unknown): v is Slot => typeof v === "string" && (SLOTS as readonly string[]).includes(v);
const strList = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.slice(0, max).map((x) => String(x ?? "").slice(0, 500)) : []);

export type ThumbUploadSpot = { path: string; token: string; signedUrl: string; tusEndpoint: string | null };

/** Signed upload for a thumbnail (JPG or PNG, at most 2 MB); straight to storage, never through Vercel. */
export async function prepareThumbUploadAction(projectId: string, slot: Slot, fileName: string, bytes: number): Promise<ActionResult<ThumbUploadSpot>> {
  await requireMember();
  if (!isSlot(slot)) return fail("Pick slot A, B or C.");
  const ext = thumbExt(String(fileName ?? ""));
  if (!ext) return fail("Upload a JPG or PNG picture.", "file");
  if (!(Number(bytes) > 0)) return fail("Upload the file again.", "file");
  if (Number(bytes) > THUMB_MAX_BYTES) return fail(`Too big for YouTube (${(Number(bytes) / (1024 * 1024)).toFixed(1)} MB). Save it as JPG and upload again.`, "file");
  return run(
    projectId,
    async () => ({ ok: true as const, data: { ...(await createUploadUrl({ scope: "project", projectId, kind: "thumbnail", ext })), tusEndpoint: null } }),
    "Could not get the upload ready. Check your internet and try again.",
  );
}

export async function addThumbnailAction(
  projectId: string,
  input: { slot: Slot; path: string; bytes: number; fileName: string; madeWith: MadeWith; width: number; height: number },
): Promise<ActionResult<{ jobId: string | null; problem: string | null }>> {
  const me = await requireMember();
  if (!input || !isSlot(input.slot) || typeof input.path !== "string" || typeof input.fileName !== "string") return fail("Upload the file again.");
  const clean = {
    slot: input.slot,
    path: input.path.slice(0, 300),
    bytes: Math.max(0, Math.round(Number(input.bytes) || 0)),
    fileName: input.fileName.slice(0, 300),
    madeWith: (String(input.madeWith) in MADE_WITH ? input.madeWith : "other") as MadeWith,
    width: Math.max(0, Math.round(Number(input.width) || 0)),
    height: Math.max(0, Math.round(Number(input.height) || 0)),
  };
  return run(projectId, () => addThumbnail(me, projectId, clean), "Could not save the thumbnail. Try again.");
}

export async function updateThumbnailAction(projectId: string, slot: Slot, p: { words?: string; madeWith?: MadeWith }): Promise<ActionResult> {
  const me = await requireMember();
  if (!isSlot(slot) || !p) return fail("That thumbnail is not here.");
  return run(projectId, () => updateThumbnail(me, projectId, slot, { words: p.words === undefined ? undefined : String(p.words), madeWith: p.madeWith }), "Could not save. Try again.");
}

export async function removeThumbnailAction(projectId: string, slot: Slot): Promise<ActionResult> {
  const me = await requireMember();
  if (!isSlot(slot)) return fail("That thumbnail is not here.");
  return run(projectId, () => removeThumbnail(me, projectId, slot), "Could not remove the thumbnail. Try again.");
}

export async function setPackTickAction(projectId: string, which: "spelling" | "readable", on: boolean): Promise<ActionResult> {
  const me = await requireMember();
  if ((which !== "spelling" && which !== "readable") || typeof on !== "boolean") return fail("That tick is not here.");
  return run(projectId, () => setTicks(me, projectId, which, on), "Could not save the tick. Try again.");
}

export async function saveTitlesAction(projectId: string, input: { titles: { slot: Slot; title: string }[]; preferred: Slot | null; why: string; mustInclude: string[] }): Promise<ActionResult> {
  const me = await requireMember();
  if (!input || !Array.isArray(input.titles)) return fail("Type the titles again.");
  const titles = input.titles.filter((t) => isSlot(t?.slot)).map((t) => ({ slot: t.slot, title: String(t.title ?? "").slice(0, 300) }));
  const preferred = isSlot(input.preferred) ? input.preferred : null;
  return run(
    projectId,
    async () => {
      const a = await savePack(me, projectId, { mustInclude: strList(input.mustInclude, 10) });
      if (!a.ok) return a;
      return saveTitles(me, projectId, { titles, preferred, why: String(input.why ?? "").slice(0, 600) });
    },
    "Could not save the titles. Try again.",
  );
}

export async function savePackAction(projectId: string, p: PackPatch): Promise<ActionResult> {
  const me = await requireMember();
  if (!p || typeof p !== "object") return fail("Nothing to save.");
  const clean: PackPatch = {};
  if (p.hook !== undefined) clean.hook = String(p.hook).slice(0, 2000);
  if (p.cta !== undefined) clean.cta = String(p.cta).slice(0, 2000);
  if (p.subscribeLine !== undefined) clean.subscribeLine = String(p.subscribeLine).slice(0, 2000);
  if (p.sourceUrls !== undefined) clean.sourceUrls = strList(p.sourceUrls, 40);
  if (p.hashtags !== undefined) clean.hashtags = strList(p.hashtags, 10);
  if (p.tags !== undefined) clean.tags = strList(p.tags, 40);
  if (p.pinned !== undefined) clean.pinned = String(p.pinned).slice(0, 12000);
  if (p.narrationIsAi !== undefined) clean.narrationIsAi = p.narrationIsAi === true;
  return run(projectId, () => savePack(me, projectId, clean), "Could not save. Try again.");
}

export async function renamePackChapterAction(projectId: string, chapterId: string, title: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(String(chapterId))) return fail("That chapter is not here. Reload the page.");
  return run(projectId, () => renamePackChapter(me, projectId, chapterId, String(title ?? "").slice(0, 200)), "Could not save the chapter. Try again.");
}

export async function rereadChaptersAction(projectId: string): Promise<ActionResult> {
  const me = await requireMember();
  return run(projectId, () => rereadChapters(me, projectId), "Could not read the timings. Try again.");
}

export async function setAlteredAction(projectId: string, value: boolean | null, reason: string): Promise<ActionResult> {
  const me = await requireMember();
  if (me.role !== "owner") return fail("Only the owner can change this.");
  if (value !== null && typeof value !== "boolean") return fail("Pick Yes, No or Automatic.");
  return run(projectId, () => setAltered(me, projectId, value, String(reason ?? "")), "Could not save. Try again.");
}

export async function suggestTitlesAction(projectId: string, replaceAll: boolean): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, () => suggestTitles(me, projectId, replaceAll === true), "Could not ask Claude. Try again.");
}

export async function suggestBitsAction(projectId: string, want: Want): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  return run(projectId, () => suggestBits(me, projectId, want), "Could not ask Claude. Try again.");
}

/** "Download SRT anyway" (rule 14: the uploader never pushes it; it stays available as a download). */
export async function packSrtAction(projectId: string): Promise<ActionResult<{ text: string }>> {
  return captionDownloadAction(projectId, "srt");
}
