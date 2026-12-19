/**
 * Auto video A4: the rules the `photos` stage checks, pure (no server imports) so they are tested on their own.
 *
 * - Licence: every photo on a photo slot must carry an allowed licence (public domain, CC0, CC BY, CC BY-SA — the
 *   same `licenceOf` check the Photos tab uses) with its credit line saved. The owner's own uploads are his.
 * - Empty slots: after the last photo try, scenes still without a photo are switched to a drawn scene; the run
 *   stops only when more than 10% of the photo slots are still empty after that.
 */

import { licenceOf } from "@/lib/photo-search-core";
import { mediaNeedFor } from "@/lib/assets-core";
import { textKind } from "@/lib/scenes/edit";
import { AI_KINDS, PHOTO_KINDS, kindsFor, validateSpec, type Look } from "@/lib/scenes/schema";

export type PhotoSlotFact = {
  sceneId: string;
  idx: number;
  t0: number;
  slot: "main" | "a" | "b";
  /** The photo on the slot, or null when the slot is empty (or waiting for the owner). */
  asset: { source: string; title: string; licence: string; creditLine: string } | null;
};

export type PhotoFacts = {
  slots: PhotoSlotFact[];
  /** "Gemini was skipped: …" from the last Find photos for all, or null. */
  geminiSkipped: string | null;
};

/** The run stops when more than this share of the photo slots is still empty after switching. */
export const MAX_EMPTY_SHARE = 0.1;
/** Search rounds per try: the normal words, then shorter words for the slots still empty. */
export const PICK_ROUNDS = 2;

/** "0:10" for a scene start in seconds. */
export function clock(t: number): string {
  const s = Math.max(0, Math.floor(t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function sceneName(f: Pick<PhotoSlotFact, "idx" | "t0">): string {
  return `Scene ${f.idx} (${clock(f.t0)})`;
}

/** Plain lines for photos that break the licence rule (never more than 5, the rest counted). */
export function licenceProblems(slots: PhotoSlotFact[]): string[] {
  const out: string[] = [];
  for (const s of slots) {
    const a = s.asset;
    if (!a || a.source === "upload") continue;
    const name = a.title ? `"${a.title.slice(0, 60)}"` : "its photo";
    if (a.source === "ai") out.push(`${sceneName(s)}: ${name} is an AI picture, not a real photo`);
    else if (!licenceOf(a.licence)) out.push(`${sceneName(s)}: ${name} has the licence "${(a.licence || "none").slice(0, 40)}", which is not allowed (public domain, CC0, CC BY or CC BY-SA only)`);
    else if (!a.creditLine.trim()) out.push(`${sceneName(s)}: ${name} has no credit line saved`);
  }
  if (out.length <= 5) return out;
  return [...out.slice(0, 4), `and ${out.length - 4} more`];
}

/** Each scene with at least one empty photo slot, once, in order. */
export function emptyScenes(slots: PhotoSlotFact[]): PhotoSlotFact[] {
  const seen = new Set<string>();
  return slots
    .filter((s) => !s.asset)
    .sort((a, b) => a.idx - b.idx)
    .filter((s) => (seen.has(s.sceneId) ? false : (seen.add(s.sceneId), true)));
}

export function emptyCount(slots: PhotoSlotFact[]): number {
  return slots.filter((s) => !s.asset).length;
}

/** True when too many photo slots are still empty for the video to go on (more than 10%). */
export function tooManyEmpty(slots: PhotoSlotFact[]): boolean {
  return slots.length > 0 && emptyCount(slots) > slots.length * MAX_EMPTY_SHARE;
}

/** Shorter search words for a retry: the first three words, plus a model number among the next three. */
export function shorterPhotoWords(words: string): string {
  const t = words.split(/\s+/).filter(Boolean);
  if (t.length <= 3) return t.join(" ");
  const keep = t.slice(0, 3);
  for (const w of t.slice(3, 6)) if (/\d/.test(w) && !keep.includes(w)) keep.push(w);
  return keep.join(" ");
}

/** The summary line when the stage passes. */
export function photosSummary(total: number, filled: number, switched: number): string {
  if (!total && !switched) return "No scene needs a photo.";
  const parts = [`${filled} of ${total} photo slot${total === 1 ? "" : "s"} have a real photo with an allowed licence and its credit saved`];
  if (switched) parts.push(`${switched} scene${switched === 1 ? " was" : "s were"} switched to a drawn scene`);
  return `${parts.join("; ")}.`;
}

/**
 * What a scene with no photo becomes (A4): a drawing that keeps its drawn parts without the photo, else the look's
 * text or title card with the scene's words. Never an AI picture or clip (rule 2: a real product is never faked),
 * and never another scene that needs a photo. Null when nothing fits the look.
 */
export function drawnInstead(look: Look, scene: { kind: string; spec: Record<string, unknown> }, words: string): { kind: string; spec: Record<string, unknown> } | null {
  const options: { kind: string; spec: Record<string, unknown> }[] = [];
  const items = Array.isArray(scene.spec.items) ? (scene.spec.items as unknown[]) : [];
  const isPhotoItem = (i: unknown) => Boolean(i && typeof i === "object" && ["photo_card", "cutout"].includes(String((i as { type?: unknown }).type)));
  if (items.length && !(PHOTO_KINDS as readonly string[]).includes(scene.kind)) {
    const kept = items.filter((i) => !isPhotoItem(i));
    if (kept.length) options.push({ kind: scene.kind, spec: { ...scene.spec, items: kept } });
  }
  const t = textKind(look);
  options.push({ kind: t.kind, spec: t.spec(words.trim() || "…") });
  for (const o of options) {
    if ((AI_KINDS as readonly string[]).includes(o.kind)) continue;
    if (!kindsFor(look).includes(o.kind) || validateSpec(look, o.kind, o.spec)) continue;
    if (mediaNeedFor(o.kind, o.spec)) continue;
    return o;
  }
  return null;
}
