/**
 * The STOP 1 summary (Phase 7, A7.1): at most 10 short lines, built by code from the scene list (never by Claude),
 * always in this order, leaving out lines that do not apply:
 *  1 scenes and pace · 2 look · 3–6 chapters (grouped so never more than 4 lines) · 7 photos · 8 AI · 9 sound and music · 10 longest scene and pauses.
 * Also the counts kept on the plan, and the re-approval rule (A7.4). Pure; safe for the browser and tests.
 */
import { formatDuration, formatINR } from "@/lib/format";
import { KIND_LABELS, SFX_LABELS, type Look } from "@/lib/scenes/schema";
import { onPause } from "@/lib/scenes/validate";
import { usesPhoto } from "@/lib/scenes/needs";

export const MAX_SUMMARY_LINES = 10;
export const MAX_CHAPTER_LINES = 4;
/** Rough price of one AI clip until the clip phase sets real RunPod prices (shown as "about ₹29"). */
export const AI_CLIP_ESTIMATE_USD = 0.3;

export type SummaryScene = {
  idx: number;
  chapter_no: number;
  t0: number;
  t1: number;
  kind: string;
  spec: Record<string, unknown>;
  needs: string[];
};

export type SummaryChapter = { no: number; title: string; t0: number };

export type SummaryInput = {
  scenes: SummaryScene[];
  chapters: SummaryChapter[];
  look: Look;
  characterStyle: "stick" | "round_head" | "none";
  musicOn: boolean;
  duration: number;
  pauses: [number, number][];
  usdInrRate: number;
};

export type PlanCounts = {
  scenes: number;
  duration: number;
  chapters: number;
  photos: number;
  photos_missing: number;
  recordings: number;
  ai_clips: number;
  ai_pictures: number;
  sfx: number;
  longest: number;
  off_pause: number;
  look: Look;
};

const LOOK_NAMES: Record<Look, string> = {
  doodle: "Whiteboard doodle",
  cards: "Comparison cards",
  maps: "Dark maps",
  painted: "AI-painted",
};

const CHARACTER_NAMES = { stick: "with stick figures", round_head: "with round-head characters", none: "with no characters" } as const;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function sfxCount(spec: Record<string, unknown>): number {
  return Array.isArray(spec.sfx) ? spec.sfx.length : 0;
}

export function countPlan(scenes: SummaryScene[], ctx: Pick<SummaryInput, "duration" | "pauses" | "look" | "chapters">): PlanCounts {
  const sorted = [...scenes].sort((a, b) => a.t0 - b.t0);
  const photos = sorted.filter((s) => usesPhoto(s.kind, s.spec));
  return {
    scenes: sorted.length,
    duration: round1(ctx.duration),
    chapters: new Set(sorted.map((s) => s.chapter_no)).size || ctx.chapters.length,
    photos: photos.length,
    photos_missing: photos.filter((s) => s.needs.includes("photo")).length,
    recordings: sorted.filter((s) => s.needs.includes("recording")).length,
    ai_clips: sorted.filter((s) => s.kind === "ai_clip").length,
    ai_pictures: sorted.filter((s) => s.kind === "ai_picture").length,
    sfx: sorted.filter((s) => sfxCount(s.spec) > 0).length,
    longest: round1(Math.max(0, ...sorted.map((s) => s.t1 - s.t0))),
    off_pause: sorted.slice(1).filter((s) => !onPause(s.t0, ctx.pauses)).length,
    look: ctx.look,
  };
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function kindWord(kind: string): string {
  const label = KIND_LABELS[kind] ?? kind.replace(/_/g, " ");
  const lower = label.startsWith("AI") ? label : label.toLowerCase();
  return `${lower}s`;
}

function topKinds(scenes: SummaryScene[]): string {
  const tally = new Map<string, number>();
  for (const s of scenes) tally.set(s.kind, (tally.get(s.kind) ?? 0) + 1);
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2);
  if (!top.length) return "nothing yet";
  return top.length === 1 ? `all ${kindWord(top[0]![0])}` : `mostly ${kindWord(top[0]![0])} and ${kindWord(top[1]![0])}`;
}

function shortTitle(t: string): string {
  const clean = t.replace(/\s+/g, " ").trim();
  return clean.length > 28 ? `${clean.slice(0, 27)}…` : clean;
}

/** Splits n chapters into at most `max` runs of neighbouring chapters, as even as possible. */
export function groupChapters<T>(chapters: T[], max = MAX_CHAPTER_LINES): T[][] {
  if (chapters.length <= max) return chapters.map((c) => [c]);
  const out: T[][] = [];
  const size = chapters.length / max;
  for (let g = 0; g < max; g++) out.push(chapters.slice(Math.round(g * size), Math.round((g + 1) * size)));
  return out.filter((g) => g.length > 0);
}

function chapterLines(input: SummaryInput): string[] {
  const nos = [...new Set(input.scenes.map((s) => s.chapter_no))].sort((a, b) => a - b);
  const byNo = new Map(input.chapters.map((c) => [c.no, c]));
  const chapters = nos.map((no) => byNo.get(no) ?? { no, title: `Chapter ${no}`, t0: input.scenes.find((s) => s.chapter_no === no)?.t0 ?? 0 });
  return groupChapters(chapters).map((group) => {
    const first = group[0]!;
    const last = group[group.length - 1]!;
    const scenes = input.scenes.filter((s) => s.chapter_no >= first.no && s.chapter_no <= last.no);
    const head = group.length === 1 ? `Ch ${first.no} “${shortTitle(first.title)}”` : `Ch ${first.no}–${last.no} from ${formatDuration(first.t0)}`;
    return `${head}: ${plural(scenes.length, "scene")}, ${topKinds(scenes)}.`;
  });
}

function sfxPlural(name: string): string {
  const word = (SFX_LABELS[name] ?? name).toLowerCase();
  if (word === "typing") return "typing sounds";
  return /(sh|ch|s|x)$/.test(word) ? `${word}es` : `${word}s`;
}

function soundLine(scenes: SummaryScene[], c: PlanCounts, musicOn: boolean): string {
  const music = `Music: ${musicOn ? "on, quiet under the voice" : "off"}.`;
  if (c.sfx === 0) return `Sound: voice only. ${music}`;
  const tally = new Map<string, number>();
  for (const s of scenes) for (const e of (Array.isArray(s.spec.sfx) ? s.spec.sfx : []) as { name?: string }[]) if (e?.name) tally.set(e.name, (tally.get(e.name) ?? 0) + 1);
  const names = [...tally.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([n]) => sfxPlural(n));
  const what = names.length === 2 ? `${names[0]} and ${names[1]}` : (names[0] ?? "sound effects");
  return `Sound: ${what} on ${plural(c.sfx, "scene")}. ${music}`;
}

/** The ≤10 summary lines, in the fixed order. */
export function buildSummary(input: SummaryInput): { lines: string[]; counts: PlanCounts } {
  const scenes = [...input.scenes].sort((a, b) => a.t0 - b.t0);
  const c = countPlan(scenes, input);
  const lines: string[] = [];
  const every = c.scenes ? Math.max(1, Math.round(input.duration / c.scenes)) : 0;
  lines.push(`${plural(c.scenes, "scene")} for ${formatDuration(input.duration)} — about one every ${plural(every, "second")}.`);
  lines.push(`Look: ${LOOK_NAMES[input.look]}${input.look === "doodle" ? ` ${CHARACTER_NAMES[input.characterStyle]}` : ""}.`);
  lines.push(...chapterLines({ ...input, scenes }).slice(0, MAX_CHAPTER_LINES));
  if (c.photos > 0) lines.push(`${plural(c.photos, "scene")} use${c.photos === 1 ? "s" : ""} real photos (${c.photos_missing} still to find).`);
  if (c.ai_clips > 0 || c.ai_pictures > 0) {
    const inr = Math.round(c.ai_clips * AI_CLIP_ESTIMATE_USD * input.usdInrRate);
    const clips = c.ai_clips > 0 ? `${plural(c.ai_clips, "AI clip")} (about ${formatINR(inr)})` : "0 AI clips";
    lines.push(`${clips} · ${plural(c.ai_pictures, "AI picture")}.`);
  }
  lines.push(soundLine(scenes, c, input.musicOn));
  lines.push(`Longest scene ${c.longest} s. ${c.off_pause === 0 ? "Every change lands on a pause." : `${plural(c.off_pause, "change")} off a pause.`}`);
  return { lines: lines.slice(0, MAX_SUMMARY_LINES), counts: c };
}

/** Numbers compared for the re-approval rule (A7.4). */
const WATCHED: (keyof PlanCounts)[] = ["scenes", "photos", "ai_clips", "ai_pictures", "sfx", "recordings"];

/**
 * True when an edit after approval needs the owner's OK again: the look changed, or a watched number moved by
 * more than 10% (any change counts when the approved number was below 10).
 */
export function needsReapproval(approved: Partial<PlanCounts> | null, now: PlanCounts, approvedLook: string | null): { again: boolean; why: string | null } {
  if (!approved) return { again: false, why: null };
  if (approvedLook && approvedLook !== now.look) return { again: true, why: "The look changed." };
  for (const k of WATCHED) {
    const a = Number(approved[k] ?? 0);
    const b = Number(now[k] ?? 0);
    if (Math.abs(b - a) > Math.max(a, 1) * 0.1) return { again: true, why: `The number of ${k.replace(/_/g, " ")} changed from ${a} to ${b}.` };
  }
  return { again: false, why: null };
}

export const REAPPROVAL_MESSAGE = "This changes the approved plan — needs the owner's OK again";
