import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getProject } from "@/lib/projects";
import { addActivity } from "@/lib/steps";
import { assetViews, getAsset, type AssetView } from "@/lib/assets";
import { fileGone, fileState, signedUrlFor } from "@/lib/voiceovers";
import type { Member } from "@/lib/members";
import {
  DEFAULT_SIDES,
  MAX_CROPS,
  MAX_SECTIONS,
  PRIVATE_NEEDED,
  SIDE_SLOTS,
  cleanSideName,
  cropProblem,
  isColour,
  isSlot,
  normaliseBox,
  sectionProblem,
  type Crop,
  type CropBox,
  type Section,
  type SideColour,
  type SideSlot,
} from "@/lib/recordings-core";

/**
 * Recordings for the cards look (Phase 10). Every write is checked here: the project must be open, the recording must
 * be a recording of this project, and the private-details tick is required before a recording is attached to a side.
 * Recording files follow rule 6 (deleted by the 10-day cleanup); the side names, sections and close-ups stay.
 */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };
type R<T = undefined> = Ok<T> | Fail;
const no = (error: string): Fail => ({ ok: false, error });

type SideRow = { id: string; project_id: string; slot: SideSlot; name: string; colour: SideColour; asset_id: string | null; created_at: string; updated_at: string };
type SectionRow = { id: string; side_id: string; name: string; t0: number | string; t1: number | string; sort: number };
type CropRow = { id: string; side_id: string; name: string; box: CropBox };

export type SideView = {
  slot: SideSlot;
  id: string | null;
  name: string;
  colour: SideColour;
  saved: boolean;
  recording: AssetView | null;
  videoUrl: string | null;
  sections: Section[];
  crops: Crop[];
};

export type RecordingsView = { look: string; sides: SideView[]; hasThird: boolean; anyRecording: boolean };

async function openProject(projectId: string): Promise<Fail | { look: string }> {
  const p = await getProject(projectId);
  if (!p) return no("That video is not here.");
  if (p.archived_at) return no("This video is archived. Restore it first.");
  return { look: p.look };
}

async function sideRows(projectId: string): Promise<SideRow[]> {
  const { data, error } = await studioDb().from("project_sides").select("id, project_id, slot, name, colour, asset_id, created_at, updated_at").eq("project_id", projectId);
  if (error) throw new Error("Could not read the sides");
  return (data ?? []) as SideRow[];
}

async function sideOf(projectId: string, slot: SideSlot): Promise<SideRow | null> {
  return (await sideRows(projectId)).find((s) => s.slot === slot) ?? null;
}

async function ensureSide(projectId: string, slot: SideSlot): Promise<SideRow> {
  const have = await sideOf(projectId, slot);
  if (have) return have;
  const d = DEFAULT_SIDES[slot];
  const { data, error } = await studioDb().from("project_sides").upsert({ project_id: projectId, slot, name: d.name, colour: d.colour }, { onConflict: "project_id,slot" }).select("id, project_id, slot, name, colour, asset_id, created_at, updated_at").single();
  if (error || !data) throw new Error("Could not save the side");
  return data as SideRow;
}

async function sectionsOf(sideIds: string[]): Promise<SectionRow[]> {
  if (!sideIds.length) return [];
  const { data, error } = await studioDb().from("recording_sections").select("id, side_id, name, t0, t1, sort").in("side_id", sideIds).order("sort").order("t0");
  if (error) throw new Error("Could not read the sections");
  return (data ?? []) as SectionRow[];
}

async function cropsOf(sideIds: string[]): Promise<CropRow[]> {
  if (!sideIds.length) return [];
  const { data, error } = await studioDb().from("recording_crops").select("id, side_id, name, box").in("side_id", sideIds);
  if (error) throw new Error("Could not read the close-ups");
  return (data ?? []) as CropRow[];
}

const toSection = (r: SectionRow): Section => ({ id: r.id, name: r.name, t0: Number(r.t0), t1: Number(r.t1), sort: r.sort });

/** The Recordings section of the Photos tab (cards look only; null for other looks): A and B always, C when added. */
export async function recordingsView(projectId: string): Promise<RecordingsView | null> {
  const p = await getProject(projectId);
  if (!p || p.look !== "cards") return null;
  const rows = await sideRows(projectId);
  const ids = rows.map((r) => r.id);
  const [secs, crops] = await Promise.all([sectionsOf(ids), cropsOf(ids)]);
  const assetIds = rows.map((r) => r.asset_id).filter((x): x is string => Boolean(x));
  const assets = assetIds.length ? await Promise.all(assetIds.map((id) => getAsset(id))) : [];
  const views = new Map((await assetViews(assets.filter((a): a is NonNullable<typeof a> => Boolean(a)))).map((v) => [v.id, v]));
  const hasThird = rows.some((r) => r.slot === "C");
  const sides: SideView[] = [];
  for (const slot of SIDE_SLOTS) {
    const r = rows.find((x) => x.slot === slot);
    if (slot === "C" && !r) continue;
    const rec = r?.asset_id ? (views.get(r.asset_id) ?? null) : null;
    const a = r?.asset_id ? assets.find((x) => x?.id === r.asset_id) : null;
    sides.push({
      slot,
      id: r?.id ?? null,
      name: r?.name ?? DEFAULT_SIDES[slot].name,
      colour: r?.colour ?? DEFAULT_SIDES[slot].colour,
      saved: Boolean(r),
      recording: rec,
      videoUrl: rec && !rec.fileGone && a?.path ? await signedUrlFor(a.path) : null,
      sections: r ? secs.filter((s) => s.side_id === r.id).map(toSection) : [],
      crops: r ? crops.filter((c) => c.side_id === r.id).map((c) => ({ id: c.id, name: c.name, box: c.box })) : [],
    });
  }
  return { look: p.look, sides, hasThird, anyRecording: sides.some((s) => s.recording && !s.recording.fileGone) };
}

export async function saveSide(me: Member, projectId: string, slot: unknown, input: { name: unknown; colour: unknown }): Promise<R> {
  if (!isSlot(slot)) return no("Pick side A, B or C.");
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  const name = cleanSideName(input.name);
  if (!name.ok) return no(name.error);
  if (!isColour(input.colour)) return no("Pick a colour from the list.");
  const side = await ensureSide(projectId, slot);
  const { error } = await studioDb().from("project_sides").update({ name: name.name, colour: input.colour, updated_at: new Date().toISOString() }).eq("id", side.id);
  if (error) throw new Error("Could not save the side");
  return { ok: true, data: undefined, message: "Side saved." };
}

/** Adds the optional third side. */
export async function addThirdSide(me: Member, projectId: string): Promise<R> {
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  await ensureSide(projectId, "A");
  await ensureSide(projectId, "B");
  await ensureSide(projectId, "C");
  await addActivity(projectId, me.id, `${me.display_name || me.email} added side C`);
  return { ok: true, data: undefined, message: "Side C added." };
}

/** Removes side C (with its sections and close-ups). Sides A and B always stay. */
export async function removeThirdSide(me: Member, projectId: string): Promise<R> {
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  const side = await sideOf(projectId, "C");
  if (!side) return { ok: true, data: undefined };
  await studioDb().from("recording_sections").delete().eq("side_id", side.id);
  await studioDb().from("recording_crops").delete().eq("side_id", side.id);
  const { error } = await studioDb().from("project_sides").delete().eq("id", side.id);
  if (error) throw new Error("Could not remove the side");
  await addActivity(projectId, me.id, `${me.display_name || me.email} removed side C`);
  return { ok: true, data: undefined, message: "Side C removed." };
}

/** Attaches an uploaded recording of this project to a side. The private-details tick is required (server check). */
export async function attachRecording(me: Member, projectId: string, slot: unknown, assetId: string, privacyChecked: boolean): Promise<R> {
  if (!isSlot(slot)) return no("Pick side A, B or C.");
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  const a = await getAsset(assetId);
  if (!a || a.project_id !== projectId) return no("That recording is not here. Upload it again.");
  if (a.kind !== "recording") return no("Sides take a screen recording, not a photo.");
  if (!privacyChecked && !a.private_data_checked_at) return no(PRIVATE_NEEDED);
  if (a.path && fileGone(await fileState(a.path))) return no("Deleted by the 10-day cleanup — upload again.");
  if (!a.private_data_checked_at) {
    const { error } = await studioDb().from("assets").update({ private_data_checked_by: me.id, private_data_checked_at: new Date().toISOString() }).eq("id", a.id);
    if (error) throw new Error("Could not save the tick");
  }
  const side = await ensureSide(projectId, slot);
  const { error } = await studioDb().from("project_sides").update({ asset_id: a.id, updated_at: new Date().toISOString() }).eq("id", side.id);
  if (error) throw new Error("Could not attach the recording");
  await addActivity(projectId, me.id, `${me.display_name || me.email} attached a recording to side ${slot} and ticked that it has no private details`);
  return { ok: true, data: undefined, message: `Recording attached to side ${slot}.` };
}

async function sideWithDuration(projectId: string, slot: unknown): Promise<Fail | { side: SideRow; duration: number | null; width: number | null; height: number | null }> {
  if (!isSlot(slot)) return no("Pick side A, B or C.");
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  const side = await sideOf(projectId, slot);
  if (!side?.asset_id) return no("Upload this side's recording first.");
  const a = await getAsset(side.asset_id);
  return { side, duration: a?.duration_seconds ?? null, width: a?.width ?? null, height: a?.height ?? null };
}

export async function addSection(me: Member, projectId: string, slot: unknown, input: { name: unknown; t0: unknown; t1: unknown }): Promise<R<{ id: string }>> {
  const s = await sideWithDuration(projectId, slot);
  if ("ok" in s) return s;
  const bad = sectionProblem(input, s.duration);
  if (bad) return no(bad);
  const have = await sectionsOf([s.side.id]);
  if (have.length >= MAX_SECTIONS) return no(`At most ${MAX_SECTIONS} sections per recording.`);
  const name = String(input.name).trim();
  if (have.some((x) => x.name.toLowerCase() === name.toLowerCase())) return no("A section with this name is already marked. Use another name.");
  const row = { side_id: s.side.id, name, t0: Math.round(Number(input.t0) * 100) / 100, t1: Math.round(Number(input.t1) * 100) / 100, sort: have.length };
  const { data, error } = await studioDb().from("recording_sections").insert(row).select("id").single();
  if (error || !data) throw new Error("Could not save the section");
  return { ok: true, data: { id: (data as { id: string }).id }, message: "Section marked." };
}

async function ownSideRow<T extends { side_id: string }>(projectId: string, table: "recording_sections" | "recording_crops", id: string): Promise<T | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await studioDb().from(table).select("*").eq("id", id).maybeSingle();
  if (!data) return null;
  const sides = await sideRows(projectId);
  return sides.some((s) => s.id === (data as T).side_id) ? (data as T) : null;
}

export async function deleteSection(me: Member, projectId: string, sectionId: string): Promise<R> {
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  const row = await ownSideRow<SectionRow>(projectId, "recording_sections", sectionId);
  if (!row) return no("That section is not here. Reload the page.");
  const { error } = await studioDb().from("recording_sections").delete().eq("id", row.id);
  if (error) throw new Error("Could not remove the section");
  return { ok: true, data: undefined, message: "Section removed." };
}

export async function addCrop(me: Member, projectId: string, slot: unknown, input: { name: unknown; box: unknown }): Promise<R<{ id: string }>> {
  const s = await sideWithDuration(projectId, slot);
  if ("ok" in s) return s;
  const bad = cropProblem(input.name, input.box, s.width, s.height);
  if (bad) return no(bad);
  const have = await cropsOf([s.side.id]);
  if (have.length >= MAX_CROPS) return no(`At most ${MAX_CROPS} close-ups per recording.`);
  const name = String(input.name).trim();
  if (have.some((x) => x.name.toLowerCase() === name.toLowerCase())) return no("A close-up with this name is already saved. Use another name.");
  const box = normaliseBox(input.box as CropBox);
  const { data, error } = await studioDb().from("recording_crops").insert({ side_id: s.side.id, name, box }).select("id").single();
  if (error || !data) throw new Error("Could not save the close-up");
  return { ok: true, data: { id: (data as { id: string }).id }, message: "Close-up saved." };
}

export async function deleteCrop(me: Member, projectId: string, cropId: string): Promise<R> {
  const open = await openProject(projectId);
  if ("ok" in open) return open;
  const row = await ownSideRow<CropRow>(projectId, "recording_crops", cropId);
  if (!row) return no("That close-up is not here. Reload the page.");
  const { error } = await studioDb().from("recording_crops").delete().eq("id", row.id);
  if (error) throw new Error("Could not remove the close-up");
  return { ok: true, data: undefined, message: "Close-up removed." };
}

/** What the render and scene-plan jobs get: each side with its recording (file key "side_<slot>"), sections and close-ups. */
export type WorkerSide = {
  slot: SideSlot;
  name: string;
  colour: SideColour;
  asset_id: string | null;
  file?: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  sections: { name: string; t0: number; t1: number }[];
  crops: { name: string; box: CropBox }[];
};

export async function sidesForWorker(projectId: string): Promise<{ sides: WorkerSide[]; files: Record<string, string>; gone: SideSlot[] }> {
  const rows = await sideRows(projectId);
  const ids = rows.map((r) => r.id);
  const [secs, crops] = await Promise.all([sectionsOf(ids), cropsOf(ids)]);
  const files: Record<string, string> = {};
  const gone: SideSlot[] = [];
  const sides: WorkerSide[] = [];
  for (const slot of SIDE_SLOTS) {
    const r = rows.find((x) => x.slot === slot);
    if (!r) {
      if (slot !== "C") sides.push({ slot, ...DEFAULT_SIDES[slot], asset_id: null, width: null, height: null, duration: null, sections: [], crops: [] });
      continue;
    }
    const a = r.asset_id ? await getAsset(r.asset_id) : null;
    const side: WorkerSide = {
      slot,
      name: r.name,
      colour: r.colour,
      asset_id: a?.id ?? null,
      width: a?.width ?? null,
      height: a?.height ?? null,
      duration: a?.duration_seconds ?? null,
      sections: secs.filter((s) => s.side_id === r.id).map((s) => ({ name: s.name, t0: Number(s.t0), t1: Number(s.t1) })),
      crops: crops.filter((c) => c.side_id === r.id).map((c) => ({ name: c.name, box: c.box })),
    };
    if (a?.path) {
      if (fileGone(await fileState(a.path))) gone.push(slot);
      else {
        side.file = `side_${slot}`;
        files[side.file] = a.path;
      }
    }
    sides.push(side);
  }
  return { sides, files, gone };
}
