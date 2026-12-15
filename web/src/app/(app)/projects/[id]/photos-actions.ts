"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { publicSupabaseEnv } from "@/lib/env";
import { createUploadUrl } from "@/lib/storage";
import { searchPhotos, type SearchAnswer } from "@/lib/photo-search";
import { checkMediaFile, type Slot, type Treatment } from "@/lib/assets-core";
import type { PhotoResult, PhotoSource } from "@/lib/photo-search-core";
import {
  addUpload,
  attachAsset,
  fetchAgain,
  getAsset,
  markOwnerNeeded,
  removeFromScene,
  saveCredit,
  syncAssetJob,
  pickOutcome,
  type PickOutcome,
  treatAsset,
  fetchLink,
  fetchSearchResult,
  startAutoPick,
  mediaTargets,
  saveImage,
  unsaveImage,
  savedImages,
  type SavedImagesView,
  type SceneTarget,
  type LinkInput,
} from "@/lib/assets";
import { getProject } from "@/lib/projects";

/** Project → Photos tab and the media library (Phase 8). All members; the real-person tick is owner-only (checked in addUpload). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLOTS: Slot[] = ["main", "a", "b"];

type R<T> = { ok: true; data: T; message?: string } | { ok: false; error: string };

async function run<T>(ids: (string | null)[], paths: string[], fn: () => Promise<R<T>>, failText: string): Promise<ActionResult<T>> {
  if (!ids.every((x) => x === null || UUID.test(x))) return fail("That photo is not here.");
  try {
    const r = await fn();
    for (const p of paths) revalidatePath(p);
    return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
  } catch {
    return fail(failText);
  }
}

function slotOf(v: unknown): Slot {
  return SLOTS.includes(v as Slot) ? (v as Slot) : "main";
}

const page = (projectId: string | null) => (projectId ? [`/projects/${projectId}`, "/assets"] : ["/assets"]);

export async function searchPhotosAction(source: PhotoSource, words: string): Promise<ActionResult<Extract<SearchAnswer, { ok: true }>>> {
  await requireMember();
  if (source !== "wikimedia" && source !== "openverse") return fail("Pick a photo site.");
  const r = await searchPhotos(source, String(words ?? "").slice(0, 200));
  return r.ok ? { ok: true, data: r } : fail(r.error);
}

export async function pickResultAction(projectId: string, sceneId: string, slot: Slot, result: PhotoResult): Promise<ActionResult<{ assetId: string; jobId: string }>> {
  const me = await requireMember();
  if (!result || typeof result !== "object") return fail("Pick a photo from the results.");
  return run([projectId, sceneId], page(projectId), () => fetchSearchResult(me, { projectId, sceneId, slot: slotOf(slot) }, result), "Could not fetch the photo. Try again.");
}

export async function pasteLinkAction(projectId: string, sceneId: string, slot: Slot, input: LinkInput): Promise<ActionResult<{ assetId: string; jobId: string }>> {
  const me = await requireMember();
  if (!input || typeof input !== "object") return fail("Paste the image address.");
  return run([projectId, sceneId], page(projectId), () => fetchLink(me, { projectId, sceneId, slot: slotOf(slot) }, input), "Could not fetch the photo. Try again.");
}

export type UploadSpot = { path: string; token: string; signedUrl: string; tusEndpoint: string | null };

/** Signed upload for a photo (up to 50 MB) or a screen recording (up to 2 GB); straight to storage, never through Vercel. */
export async function prepareAssetUploadAction(projectId: string | null, fileName: string, bytes: number): Promise<ActionResult<UploadSpot>> {
  await requireMember();
  const check = checkMediaFile(String(fileName ?? ""), Number(bytes));
  if (!check.ok) return fail(check.error, "file");
  if (projectId !== null && !UUID.test(projectId)) return fail("That video is not here.");
  try {
    if (projectId) {
      const p = await getProject(projectId);
      if (!p || p.archived_at) return fail("That video is not here, or it is archived.");
    }
    const up = await createUploadUrl(projectId ? { scope: "project", projectId, kind: "asset_upload", ext: check.ext } : { scope: "tool", tool: "media", ext: check.ext });
    const env = publicSupabaseEnv();
    return { ok: true, data: { ...up, tusEndpoint: env ? `${env.url.replace(/\/$/, "")}/storage/v1/upload/resumable/sign` : null } };
  } catch {
    return fail("Could not get the upload ready. Check your internet and try again.");
  }
}

export async function addUploadAction(
  projectId: string | null,
  sceneId: string | null,
  slot: Slot,
  input: { path: string; bytes: number; fileName: string; realPerson: boolean },
): Promise<ActionResult<{ assetId: string; jobId: string }>> {
  const me = await requireMember();
  if (!input || typeof input.path !== "string" || typeof input.fileName !== "string") return fail("Upload the file again.");
  const clean = { path: input.path.slice(0, 300), bytes: Number(input.bytes) || 0, fileName: input.fileName.slice(0, 300), realPerson: input.realPerson === true };
  const target = projectId ? { projectId, sceneId, slot: slotOf(slot) } : { projectId: null, sceneId: null, slot: "main" as Slot };
  return run([projectId, sceneId], page(projectId), () => addUpload(me, target, clean), "Could not save the upload. Try again.");
}

export async function treatAssetAction(assetId: string, input: { treatment: Treatment; crop: Record<string, number> | null; tolerance: number }): Promise<ActionResult<{ jobId: string | null }>> {
  const me = await requireMember();
  if (!input || typeof input !== "object") return fail("Pick how the photo is shown.");
  const a = UUID.test(assetId) ? await getAsset(assetId).catch(() => null) : null;
  return run([assetId], page(a?.project_id ?? null), () => treatAsset(me, assetId, input), "Could not save this. Try again.");
}

export async function attachAssetAction(
  projectId: string,
  sceneId: string,
  slot: Slot,
  assetId: string,
  input: { treatment: Treatment | null; creditLine: string; privacyChecked: boolean },
): Promise<ActionResult> {
  const me = await requireMember();
  if (!input || typeof input !== "object") return fail("Nothing to attach.");
  const clean = { treatment: input.treatment ?? null, creditLine: String(input.creditLine ?? ""), privacyChecked: input.privacyChecked === true };
  return run([projectId, sceneId, assetId], [...page(projectId), "/"], () => attachAsset(me, { projectId, sceneId, slot: slotOf(slot) }, assetId, clean), "Could not attach the photo. Try again.");
}

export async function removeAssetAction(projectId: string, sceneId: string, slot: Slot): Promise<ActionResult> {
  const me = await requireMember();
  return run([projectId, sceneId], page(projectId), () => removeFromScene(me, { projectId, sceneId, slot: slotOf(slot) }), "Could not remove the photo. Try again.");
}

export async function ownerNeededAction(projectId: string, sceneId: string, slot: Slot, on: boolean): Promise<ActionResult> {
  const me = await requireMember();
  return run([projectId, sceneId], page(projectId), () => markOwnerNeeded(me, { projectId, sceneId, slot: slotOf(slot) }, on === true), "Could not save this. Try again.");
}

export async function saveCreditAction(assetId: string, credit: string): Promise<ActionResult> {
  const me = await requireMember();
  const a = UUID.test(assetId) ? await getAsset(assetId).catch(() => null) : null;
  return run([assetId], page(a?.project_id ?? null), () => saveCredit(me, assetId, String(credit ?? "")), "Could not save the credit. Try again.");
}

export async function fetchAgainAction(assetId: string): Promise<ActionResult<{ assetId: string; jobId: string }>> {
  const me = await requireMember();
  const a = UUID.test(assetId) ? await getAsset(assetId).catch(() => null) : null;
  return run([assetId], page(a?.project_id ?? null), () => fetchAgain(me, assetId), "Could not fetch the photo again. Try again.");
}

/** The tab calls this when a job it shows finishes (the worker callback normally did it already). */
/** After "Use": once its fetch job finishes, whether the photo went on the scene, and if not, why. */
export async function pickOutcomeAction(projectId: string, jobId: string, assetId: string): Promise<ActionResult<PickOutcome>> {
  await requireMember();
  return run(
    [projectId, jobId, assetId],
    page(projectId),
    async () => {
      await syncAssetJob(jobId);
      return pickOutcome(projectId, assetId);
    },
    "Could not read the result. Reload the page.",
  );
}

export async function syncAssetJobAction(projectId: string | null, jobId: string): Promise<ActionResult> {
  await requireMember();
  return run(
    [projectId, jobId],
    page(projectId),
    async () => {
      await syncAssetJob(jobId);
      return { ok: true, data: undefined };
    },
    "Could not read the result. Reload the page.",
  );
}

/** "Find photos for all" (free, one worker job). */
export async function autoPickAction(projectId: string): Promise<ActionResult<{ jobId: string; count: number }>> {
  const me = await requireMember();
  return run([projectId], page(projectId), () => startAutoPick(me, projectId), "Could not start finding photos. Try again.");
}

/** Media library → "Use in a project": the scenes of a video that take a photo or a recording. */
export async function mediaTargetsAction(projectId: string): Promise<ActionResult<SceneTarget[]>> {
  await requireMember();
  return run([projectId], [], () => mediaTargets(projectId), "Could not read the scenes. Try again.");
}

/** "Save for future videos" (owner and editors): the photo goes into Saved images and is not deleted by the 10-day cleanup. */
export async function saveImageAction(assetId: string): Promise<ActionResult> {
  const me = await requireMember();
  const a = UUID.test(assetId) ? await getAsset(assetId).catch(() => null) : null;
  return run([assetId], page(a?.project_id ?? null), () => saveImage(me, assetId), "Could not save the photo. Try again.");
}

export async function unsaveImageAction(assetId: string): Promise<ActionResult> {
  const me = await requireMember();
  const a = UUID.test(assetId) ? await getAsset(assetId).catch(() => null) : null;
  return run([assetId], page(a?.project_id ?? null), () => unsaveImage(me, assetId), "Could not remove the photo. Try again.");
}

/** The Saved images picker on a scene (loaded when opened, so the Photos tab stays light). */
export async function savedImagesAction(words: string): Promise<ActionResult<SavedImagesView>> {
  await requireMember();
  return run([], [], async () => ({ ok: true as const, data: await savedImages(String(words ?? "").slice(0, 80)) }), "Could not load Saved images. Try again.");
}
