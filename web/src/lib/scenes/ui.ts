/** Small pure helpers for the Scenes tab (filters, time labels, starting details when the kind changes). */
import { formatDuration } from "@/lib/format";
import { textKind } from "@/lib/scenes/edit";
import { AI_KINDS, type Look } from "@/lib/scenes/schema";
import { usesPhoto } from "@/lib/scenes/needs";

export const SCENE_FILTERS = [
  { id: "all", label: "All" },
  { id: "needs", label: "Needs something" },
  { id: "photos", label: "Photos" },
  { id: "ai", label: "AI" },
  { id: "long", label: "Longer than 10 s" },
] as const;
export type SceneFilter = (typeof SCENE_FILTERS)[number]["id"];

type FilterScene = { kind: string; spec: Record<string, unknown>; needs: string[]; t0: number; t1: number };

export function matchesFilter(s: FilterScene, f: SceneFilter): boolean {
  switch (f) {
    case "all":
      return true;
    case "needs":
      return s.needs.length > 0;
    case "photos":
      return usesPhoto(s.kind, s.spec);
    case "ai":
      return (AI_KINDS as readonly string[]).includes(s.kind);
    case "long":
      return s.t1 - s.t0 > 10;
  }
}

/** "0:50–0:54 · 4.1 s" */
export function timeLabel(t0: number, t1: number): string {
  return `${formatDuration(t0)}–${formatDuration(t1)} · ${(Math.round((t1 - t0) * 10) / 10).toFixed(1)} s`;
}

/** Details a scene starts with when its kind is changed in the edit panel (the rest is typed in). */
export function templateSpec(look: Look, kind: string, words: string, current: Record<string, unknown>): Record<string, unknown> {
  const keep: Record<string, unknown> = {};
  for (const k of ["sfx", "source_line"]) if (current[k] !== undefined) keep[k] = current[k];
  const short = words.split(/\s+/).filter(Boolean).slice(0, 8).join(" ");
  const tk = textKind(look);
  if (kind === tk.kind) return { ...tk.spec(words), ...keep };
  switch (kind) {
    case "photo_full":
      return { photo_query: String(current.photo_query ?? current.prompt ?? short).slice(0, 120) || "real photo", move: "push_in", ...keep };
    case "ai_picture":
      return { style: "cinematic illustration", prompt: String(current.prompt ?? short).slice(0, 1000) || "…", ...keep };
    case "ai_clip":
      return { prompt: String(current.prompt ?? short).slice(0, 1000) || "…", seconds: 5, ...keep };
    case "text_card":
      return { text: [{ text: short.slice(0, 200) || "…", role: "big" }], ...keep };
    case "title":
    case "title_card":
      return { big: short.slice(0, 80) || "…", ...keep };
    case "recording":
      return { ...keep };
    default:
      return { ...keep };
  }
}

/** Parses "1:05", "65" or "1:05.5" into seconds; null when it is not a time. */
export function parseClock(text: string): number | null {
  const t = text.trim();
  const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(t);
  if (!m) return null;
  const v = (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
  return Number.isFinite(v) ? v : null;
}

/**
 * The scene numbers a check names, written out so a phone (no hover) can see them: "" when the check is fine, names
 * no scene, or its own text already says which scenes ("Gap before scene 3."). At most 6 numbers, then "…".
 */
export function checkSceneLine(c: { level: string; text: string; scenes: number[] }): string {
  if (c.level === "ok" || !c.scenes.length) return "";
  if (/\bscenes? \d/i.test(c.text)) return "";
  const list = c.scenes.slice(0, 6).join(", ");
  return ` (scene${c.scenes.length === 1 ? "" : "s"} ${list}${c.scenes.length > 6 ? "…" : ""})`;
}
