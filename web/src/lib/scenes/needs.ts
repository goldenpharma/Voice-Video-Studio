import { AI_KINDS, PHOTO_KINDS, RECORDING_KINDS } from "@/lib/scenes/schema";

/** What a scene still needs before it can be built (same rules as needs_for in worker/studio_worker/jobs/scenes.py). */
export type Need = "photo" | "recording" | "ai" | "attention";

export const NEED_LABELS: Record<Need, string> = {
  photo: "Needs photo",
  recording: "Needs recording",
  ai: "Needs AI",
  attention: "Needs attention",
};

function items(spec: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(spec.items) ? (spec.items.filter((i) => i && typeof i === "object") as Record<string, unknown>[]) : [];
}

/** True when the scene shows a real photo (photo kinds, or a doodle with a photo card or cut-out). */
export function usesPhoto(kind: string, spec: Record<string, unknown>): boolean {
  return (PHOTO_KINDS as readonly string[]).includes(kind) || items(spec).some((i) => i.type === "photo_card" || i.type === "cutout");
}

export function needsFor(kind: string, spec: Record<string, unknown>, attention = false): Need[] {
  const out: Need[] = [];
  if (usesPhoto(kind, spec)) out.push("photo");
  if ((RECORDING_KINDS as readonly string[]).includes(kind)) out.push("recording");
  if ((AI_KINDS as readonly string[]).includes(kind)) out.push("ai");
  if (attention) out.push("attention");
  return out;
}

/** Needs after a member edits a scene: "attention" clears, and "photo" is met once a photo is attached. */
export function needsAfterEdit(kind: string, spec: Record<string, unknown>, assetCount: number): Need[] {
  return needsFor(kind, spec).filter((n) => !(n === "photo" && assetCount > 0));
}
