"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import {
  addManual,
  deleteMoment,
  makeShorts,
  openFromExport,
  openFromProject,
  openFromRender,
  saveLook,
  startFind,
  startPick,
  startStill,
  startZip,
  stillUrl,
  updateMoment,
} from "@/lib/shorts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRY_AGAIN = "Could not save. Check your internet and try again.";

type R<T> = { ok: true; message?: string; data?: T } | { ok: false; error: string };

function out<T>(r: R<T>, sourceId?: string): ActionResult<T> {
  if (sourceId && r.ok) revalidatePath(`/shorts/${sourceId}`);
  return r.ok ? { ok: true, data: r.data, message: r.message } : fail(r.error);
}

async function guard<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch {
    return fail(TRY_AGAIN);
  }
}

export async function openShortsSourceAction(kind: "render" | "export" | "project", id: string): Promise<ActionResult<{ sourceId: string }>> {
  const me = await requireMember();
  if (!UUID.test(id)) return fail("That video is not here.");
  return guard(async () => out(kind === "export" ? await openFromExport(me, id) : kind === "project" ? await openFromProject(me, id) : await openFromRender(me, id)));
}

export async function findMomentsAction(sourceId: string, count: number): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(sourceId)) return fail("Those Shorts are not here any more.");
  return guard(async () => out(await startFind(me, sourceId, count), sourceId));
}

export async function askClaudeAction(sourceId: string, count: number): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(sourceId)) return fail("Those Shorts are not here any more.");
  return guard(async () => out(await startPick(me, sourceId, count), sourceId));
}

export async function addMomentAction(sourceId: string, t0: number, t1: number): Promise<ActionResult<{ id: string; t0: number; t1: number }>> {
  const me = await requireMember();
  if (!UUID.test(sourceId) || !Number.isFinite(t0) || !Number.isFinite(t1)) return fail("Type a start and an end time.");
  return guard(async () => out(await addManual(me, sourceId, t0, t1), sourceId));
}

const patchSchema = z
  .object({
    t0: z.number().finite().min(0).optional(),
    t1: z.number().finite().min(0).optional(),
    title: z.string().max(300).optional(),
    selected: z.boolean().optional(),
    focus: z.number().finite().min(0).max(1).optional(),
    followAction: z.boolean().optional(),
  })
  .strict();

export async function updateMomentAction(sourceId: string, shortId: string, patch: z.infer<typeof patchSchema>): Promise<ActionResult> {
  const me = await requireMember();
  const p = patchSchema.safeParse(patch);
  if (!UUID.test(shortId) || !UUID.test(sourceId) || !p.success) return fail(TRY_AGAIN);
  return guard(async () => out(await updateMoment(me, shortId, p.data), sourceId));
}

export async function deleteMomentAction(sourceId: string, shortId: string): Promise<ActionResult> {
  const me = await requireMember();
  if (!UUID.test(shortId) || !UUID.test(sourceId)) return fail(TRY_AGAIN);
  return guard(async () => out(await deleteMoment(me, shortId), sourceId));
}

const lookSchema = z.object({
  framing: z.enum(["fit", "fill"]),
  styleId: z.string().regex(UUID).nullable(),
  size: z.enum(["S", "M", "L"]),
  showChannelName: z.boolean(),
});

export async function saveLookAction(sourceId: string, look: z.infer<typeof lookSchema>): Promise<ActionResult> {
  const me = await requireMember();
  const p = lookSchema.safeParse(look);
  if (!UUID.test(sourceId) || !p.success) return fail(TRY_AGAIN);
  return guard(async () => out(await saveLook(me, sourceId, p.data), sourceId));
}

export async function makeShortsAction(sourceId: string, onlyId?: string): Promise<ActionResult<{ jobId: string; count: number }>> {
  const me = await requireMember();
  if (!UUID.test(sourceId) || (onlyId !== undefined && !UUID.test(onlyId))) return fail(TRY_AGAIN);
  return guard(async () => out(await makeShorts(me, sourceId, onlyId), sourceId));
}

export async function zipShortsAction(sourceId: string): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  if (!UUID.test(sourceId)) return fail(TRY_AGAIN);
  return guard(async () => out(await startZip(me, sourceId), sourceId));
}

export async function startStillAction(shortId: string, look: z.infer<typeof lookSchema>, at?: number): Promise<ActionResult<{ jobId: string }>> {
  const me = await requireMember();
  const p = lookSchema.safeParse(look);
  if (!UUID.test(shortId) || !p.success) return fail(TRY_AGAIN);
  return guard(async () => out(await startStill(me, shortId, p.data, at)));
}

export async function stillUrlAction(jobId: string): Promise<ActionResult<{ url: string | null }>> {
  await requireMember();
  if (!UUID.test(jobId)) return fail(TRY_AGAIN);
  return guard(async () => ({ ok: true, data: { url: await stillUrl(jobId) } }));
}
