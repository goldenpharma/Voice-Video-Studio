import "server-only";
import { randomUUID } from "node:crypto";
import { studioDb } from "@/lib/supabase/service";
import { editorBase, planIssues, saveSceneList, textsOfScene, type EditorBase } from "@/lib/scenes";
import { effectiveSentences } from "@/lib/timings-core";
import { validateSpec } from "@/lib/scenes/schema";
import { guardContent } from "@/lib/content-check-server";
import { projectSound, saveSound } from "@/lib/render";
import type { Issue, IssueCode } from "@/lib/scenes/validate";
import type { Member } from "@/lib/members";
import type { SoundSettings } from "@/lib/render-core";
import {
  HISTORY_LIMIT,
  applyPatch,
  buildPatch,
  invertPatch,
  isEmptyPatch,
  isStructural,
  sceneData,
  showsPatch,
  type CaptionFix,
  type EditOp,
  type EditPatch,
  type EditState,
  type OpContext,
} from "@/lib/editor-core";

/**
 * Phase 12 — `applyEdit`: the one way the timeline editor changes a project. Every command becomes a patch with its
 * inverse, is checked with the Phase 7 rules (cuts on pauses, 12-second stills, AI clip cap, content, schema; a real
 * product in an AI prompt is saved but stays red — rule 2) and is kept in `scene_revisions` (last 200 steps), so undo
 * and redo survive a reload. Paid pictures are not part of a patch: undo never un-spends money (A12.3).
 */

type Fail = { ok: false; error: string };
type Ok<T> = { ok: true; data: T; message?: string };
const no = (error: string): Fail => ({ ok: false, error });

export type HistoryView = { canUndo: boolean; canRedo: boolean; undoLabel: string | null; redoLabel: string | null };
export type EditAnswer = { state: EditState; history: HistoryView; reopened: boolean };
export type EditCommand = EditOp | { op: "undo" } | { op: "redo" };

type RevisionRow = { id: string; project_id: string; seq: number; patch: EditPatch; inverse: EditPatch; label: string; undone: boolean; created_at: string };
const REV_COLUMNS = "id, project_id, seq, patch, inverse, label, undone, created_at";

/** Rule breaks an edit may not add (a product in an AI prompt is allowed but stays red, as on the Scenes tab). */
const HARD: IssueCode[] = ["cover", "gap", "overlap", "pause", "too_long", "clip_cap", "schema", "content"];

// ---------------------------------------------------------------- reading

/** Caption words in time order; a word's index is its number in this list (caption fixes are keyed by it). */
export function captionWords(align: EditorBase["ctx"]["align"]): { w: string; s: number; e: number }[] {
  return effectiveSentences(align.sentences, align.overrides).flatMap((x) => (x.words ?? []).map(([w, a, b]) => ({ w: String(w), s: Number(a) || 0, e: Number(b) || 0 })));
}

export async function captionFixes(projectId: string): Promise<Record<string, CaptionFix>> {
  const { data } = await studioDb().from("caption_overrides").select("word_index, word, text, new_cue").eq("project_id", projectId);
  const out: Record<string, CaptionFix> = {};
  for (const r of (data ?? []) as { word_index: number; word: string; text: string; new_cue: boolean }[]) out[String(r.word_index)] = { word: r.word, text: r.text, new_cue: Boolean(r.new_cue) };
  return out;
}

export async function stateOf(e: EditorBase): Promise<EditState> {
  const [captions, sound] = await Promise.all([captionFixes(e.ctx.project.id), projectSound(e.ctx.project.id)]);
  const settings: SoundSettings = { sfxEnabled: sound.sfxEnabled, sfxLevelDb: sound.sfxLevelDb, musicEnabled: sound.musicEnabled, musicUnderDb: sound.musicUnderDb, fadeIn: sound.fadeIn, fadeOut: sound.fadeOut, loop: sound.loop };
  return { scenes: e.scenes.map((s) => sceneData(s)), captions, sound: settings };
}

async function approvedScenes(planId: string): Promise<OpContext["approved"]> {
  const { data } = await studioDb().from("scene_plans").select("approved_scenes").eq("id", planId).maybeSingle();
  const v = (data as { approved_scenes?: unknown } | null)?.approved_scenes;
  return Array.isArray(v) ? (v as OpContext["approved"]) : [];
}

async function lastDone(projectId: string): Promise<RevisionRow | null> {
  const { data } = await studioDb().from("scene_revisions").select(REV_COLUMNS).eq("project_id", projectId).eq("undone", false).order("seq", { ascending: false }).limit(1);
  return ((data ?? []) as RevisionRow[])[0] ?? null;
}

async function firstUndone(projectId: string): Promise<RevisionRow | null> {
  const { data } = await studioDb().from("scene_revisions").select(REV_COLUMNS).eq("project_id", projectId).eq("undone", true).order("seq", { ascending: true }).limit(1);
  return ((data ?? []) as RevisionRow[])[0] ?? null;
}

export async function historyOf(projectId: string): Promise<HistoryView> {
  const [u, r] = await Promise.all([lastDone(projectId), firstUndone(projectId)]);
  return { canUndo: Boolean(u), canRedo: Boolean(r), undoLabel: u?.label ?? null, redoLabel: r?.label ?? null };
}

// ---------------------------------------------------------------- writing

async function record(projectId: string, me: Member, patch: EditPatch, inverse: EditPatch, label: string): Promise<void> {
  const db = studioDb();
  // A new edit ends the redo branch.
  await db.from("scene_revisions").delete().eq("project_id", projectId).eq("undone", true);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data } = await db.from("scene_revisions").select("seq").eq("project_id", projectId).order("seq", { ascending: false }).limit(1);
    const seq = (Number(((data ?? []) as { seq: number }[])[0]?.seq) || 0) + 1;
    const ins = await db.from("scene_revisions").insert({ project_id: projectId, seq, patch, inverse, label: label.slice(0, 200), undone: false, created_by: me.id });
    if (!ins.error) {
      if (seq > HISTORY_LIMIT) await db.from("scene_revisions").delete().eq("project_id", projectId).lte("seq", seq - HISTORY_LIMIT);
      return;
    }
  }
  throw new Error("Could not keep the change in the history");
}

async function writeCaptions(projectId: string, me: Member, captions: NonNullable<EditPatch["captions"]>): Promise<void> {
  const db = studioDb();
  for (const [k, v] of Object.entries(captions)) {
    const word_index = Number(k);
    if (!Number.isInteger(word_index) || word_index < 0) continue;
    if (v) {
      const { error } = await db
        .from("caption_overrides")
        .upsert({ project_id: projectId, word_index, word: v.word, text: v.text, new_cue: v.new_cue, updated_by: me.id, updated_at: new Date().toISOString() }, { onConflict: "project_id,word_index" });
      if (error) throw new Error("Could not save the caption word");
    } else await db.from("caption_overrides").delete().eq("project_id", projectId).eq("word_index", word_index);
  }
}

/** Writes a patch: scenes (with the 10% re-approval rule), caption fixes, sound settings. */
async function write(e: EditorBase, me: Member, before: EditState, patch: EditPatch): Promise<{ reopened: boolean; after: EditState }> {
  const after = applyPatch(before, patch);
  let reopened = false;
  if (patch.scenes && (patch.scenes.set.length || patch.scenes.drop.length)) {
    const rows = new Map(e.scenes.map((s) => [s.id, s]));
    // Database extras (style, frame) stay with each scene.
    const next = after.scenes.map((s) => ({ ...rows.get(s.id), ...s }));
    const r = await saveSceneList(e, next, me, isStructural(before, patch), patch.scenes.set.map((s) => s.id));
    reopened = r.reopened;
  }
  if (patch.captions) await writeCaptions(e.ctx.project.id, me, patch.captions);
  if (patch.sound && Object.keys(patch.sound).length) {
    const r = await saveSound(me, e.ctx.project.id, after.sound);
    if (!r.ok) throw new Error(r.error);
  }
  return { reopened, after };
}

function counts(issues: Issue[]): Map<IssueCode, number> {
  const m = new Map<IssueCode, number>();
  for (const i of issues) m.set(i.code, (m.get(i.code) ?? 0) + Math.max(1, i.scenes.length));
  return m;
}

/** The Phase 7 checks on the state after an edit: refuses a new rule break; a product in an AI prompt only warns. */
async function check(e: EditorBase, me: Member, before: EditState, patch: EditPatch): Promise<{ ok: true; warning: string | null } | Fail> {
  const after = applyPatch(before, patch);
  if (patch.scenes) {
    const old = new Map(before.scenes.map((s) => [s.id, s]));
    for (const s of patch.scenes.set) {
      const was = old.get(s.id);
      if (was && was.kind === s.kind && JSON.stringify(was.spec) === JSON.stringify(s.spec) && was.description === s.description) continue;
      const bad = validateSpec(e.plan.look, s.kind, s.spec);
      if (bad) return no(`This scene is not filled in right: ${bad}.`);
      const guard = await guardContent({ projectId: e.ctx.project.id, memberId: me.id, fields: textsOfScene(s), products: [] });
      if (!guard.ok) return no(guard.error);
    }
    const was = counts(planIssues(e.ctx, e.plan.look, before.scenes));
    const issues = planIssues(e.ctx, e.plan.look, after.scenes);
    const now = counts(issues);
    for (const code of HARD) {
      if ((now.get(code) ?? 0) > (was.get(code) ?? 0)) return no(`That change would break a rule: ${issues.find((i) => i.code === code)!.text}`);
    }
    if ((now.get("product") ?? 0) > (was.get("product") ?? 0)) return { ok: true, warning: issues.find((i) => i.code === "product")!.text };
  }
  if (patch.captions) {
    const fields = Object.values(patch.captions)
      .filter((v): v is CaptionFix => Boolean(v))
      .map((v) => ({ where: "a caption word", text: v.text }));
    if (fields.length) {
      const guard = await guardContent({ projectId: e.ctx.project.id, memberId: me.id, fields, products: [] });
      if (!guard.ok) return no(guard.error);
    }
  }
  return { ok: true, warning: null };
}

/**
 * The editor's one server action behind every change, undo and redo. Undo applies the last change's inverse only if
 * the project still shows that change (a later edit by someone else is never overwritten); redo the same way round.
 */
export async function applyEdit(me: Member, projectId: string, cmd: EditCommand): Promise<Ok<EditAnswer> | Fail> {
  const e = await editorBase(projectId);
  if (!("ctx" in e)) return e;
  const before = await stateOf(e);

  if (cmd.op === "undo" || cmd.op === "redo") {
    const rev = cmd.op === "undo" ? await lastDone(projectId) : await firstUndone(projectId);
    if (!rev) return no(cmd.op === "undo" ? "There is nothing to undo." : "There is nothing to redo.");
    const shown = cmd.op === "undo" ? rev.patch : rev.inverse;
    const apply = cmd.op === "undo" ? rev.inverse : rev.patch;
    if (!showsPatch(before, shown)) return no(`“${rev.label}” was changed again later, so it cannot be ${cmd.op === "undo" ? "undone" : "redone"} any more.`);
    const w = await write(e, me, before, apply);
    await studioDb().from("scene_revisions").update({ undone: cmd.op === "undo" }).eq("id", rev.id);
    return { ok: true, data: { state: w.after, history: await historyOf(projectId), reopened: w.reopened }, message: `${cmd.op === "undo" ? "Undone" : "Redone"}: ${rev.label}.` };
  }

  const ctx: OpContext = {
    look: e.plan.look,
    pauses: e.ctx.pauses,
    sentences: e.ctx.sentences,
    words: captionWords(e.ctx.align),
    approved: cmd.op === "reset" ? await approvedScenes(e.plan.id) : [],
    newId: () => randomUUID(),
  };
  const built = buildPatch(before, cmd, ctx);
  if (!built.ok) return built;
  if (isEmptyPatch(built.patch)) return no("Nothing changed.");
  const ok = await check(e, me, before, built.patch);
  if (!ok.ok) return ok;
  const inverse = invertPatch(before, built.patch);
  const w = await write(e, me, before, built.patch);
  await record(projectId, me, built.patch, inverse, built.label);
  const message = [built.label + ".", ok.warning, w.reopened ? "This is a big change, so the scene plan goes back to the owner for approval." : null].filter(Boolean).join(" ");
  return { ok: true, data: { state: w.after, history: await historyOf(projectId), reopened: w.reopened }, message };
}
