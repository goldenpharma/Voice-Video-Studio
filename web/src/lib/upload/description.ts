/**
 * Upload pack (Phase 15): the YouTube description, its chapter lines and the tag string. Pure (browser, server, tests).
 *
 * Layout from the owner's upload skill (docs/reference/skills/video-upload-skill):
 *
 *   <two-line hook>
 *
 *   0:00 <chapter 1>
 *   1:14 <chapter 2>
 *
 *   <call to action>
 *   <subscribe line>
 *
 *   <sources line>
 *   <image credits line>
 *
 *   #tag #tag #tag
 *
 * Rule 12: first chapter 0:00, at least three, each at least 10 seconds, times from the real audio (the shared
 * `validateChapters`). Tags go into Studio as one comma-separated string ending with a comma.
 */
import { formatDuration } from "@/lib/format";
import { validateChapters, type ChapterCheck } from "@/lib/timings-core";
import { keepRanges, mapTime, nextKept, type TextEditState, type TextPause, type TextWord } from "@/lib/text-edit-ranges";

export const DESCRIPTION_MAX = 5000;
export const HOOK_MAX_CHARS = 200;
export const HOOK_MAX_LINES = 2;
export const CHAPTER_TITLE_MAX = 60;
export const TAGS_MIN = 8;
export const TAGS_MAX = 12;
export const TAGS_CHARS_MAX = 500;
export const TAG_MAX_CHARS = 100;
export const HASHTAGS_MAX = 3;

export type PackChapter = { id?: string; title: string; t0: number; seconds: number };

/** "0:00", "1:14", "1:02:03" (m:ss, or h:mm:ss over an hour). */
export function chapterTime(t: number): string {
  return formatDuration(t);
}

export function chapterLine(c: Pick<PackChapter, "title" | "t0">): string {
  return `${chapterTime(c.t0)} ${c.title.replace(/\s+/g, " ").trim()}`;
}

/** Spans (start + length) from chapter starts on a film of `duration` seconds; the first chapter counts from 0:00. */
export function spansFrom(starts: { id?: string; title: string; t0: number }[], duration: number): PackChapter[] {
  const sorted = [...starts].sort((a, b) => a.t0 - b.t0);
  return sorted.map((c, k) => {
    const next = sorted[k + 1];
    const t1 = next ? next.t0 : duration;
    return { id: c.id, title: c.title, t0: c.t0, seconds: Math.max(0, t1 - c.t0) };
  });
}

/** Rule 12 for the pack, plus the 60-character title limit. */
export function checkPackChapters(chapters: PackChapter[]): ChapterCheck & { longTitles: string[] } {
  const base = validateChapters(chapters);
  const longTitles = chapters.filter((c) => c.title.trim().length > CHAPTER_TITLE_MAX || !c.title.trim()).map((c) => c.title);
  if (!longTitles.length) return { ...base, longTitles };
  return {
    ...base,
    ok: false,
    problems: [...base.problems, `${longTitles.length === 1 ? "One chapter title is" : `${longTitles.length} chapter titles are`} empty or over ${CHAPTER_TITLE_MAX} characters.`],
    fix: base.fix ?? `Shorten the chapter titles to ${CHAPTER_TITLE_MAX} characters or fewer.`,
    longTitles,
  };
}

/** "9 chapters · first is 0:00 · shortest 0:41 — OK", or what to fix. */
export function chapterRuleLine(chapters: PackChapter[]): { ok: boolean; line: string } {
  if (!chapters.length) return { ok: false, line: "No chapters yet." };
  const c = checkPackChapters(chapters);
  const shortest = chapters.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  const head = `${chapters.length} chapter${chapters.length === 1 ? "" : "s"} · first is ${chapterTime(chapters[0]!.t0)} · shortest ${chapterTime(shortest.seconds)}`;
  return c.ok ? { ok: true, line: `${head} — OK` } : { ok: false, line: `${head} — ${c.problems.join(" ")}` };
}

/**
 * Chapter starts moved onto an Edit-by-text version of the built video (Phase 13). A start inside a cut moves to the
 * next kept moment. Null when the edit's words are missing (then the voice's own times are used).
 */
export function chaptersOnEdit(
  chapters: { id?: string; title: string; t0: number }[],
  edit: { words: Pick<TextWord, "s" | "e">[]; pauses: TextPause[]; duration: number; state: Partial<TextEditState> },
): PackChapter[] | null {
  if (!edit.words.length || !(edit.duration > 0)) return null;
  const keep = keepRanges(edit);
  if (!keep.segments.length) return null;
  const starts = chapters.map((c, k) => {
    if (k === 0 && c.t0 <= 0.001) return { ...c, t0: 0 };
    const at = mapTime(keep.segments, c.t0) ?? (() => {
      const n = nextKept(keep.segments, c.t0);
      return n === null ? keep.total : (mapTime(keep.segments, n) ?? keep.total);
    })();
    return { ...c, t0: Math.round(at * 1000) / 1000 };
  });
  return spansFrom(starts, keep.total);
}

// ---------------------------------------------------------------- hook, sources, hashtags

export function checkHook(hook: string): { ok: boolean; problems: string[] } {
  const t = hook.trim();
  const problems: string[] = [];
  if (!t) problems.push("Write a two-line hook.");
  if (t.length > HOOK_MAX_CHARS) problems.push(`The hook is ${t.length} characters; keep it to ${HOOK_MAX_CHARS}.`);
  if (t.split(/\n/).filter((l) => l.trim()).length > HOOK_MAX_LINES) problems.push(`Keep the hook to ${HOOK_MAX_LINES} lines.`);
  return { ok: problems.length === 0, problems };
}

/** "Sources: https://a · https://b" (only web addresses; empty when none). */
export function sourcesLine(urls: string[]): string {
  const list = [...new Set(urls.map((u) => u.trim()).filter((u) => /^https?:\/\/\S+$/i.test(u)))];
  return list.length ? `Sources: ${list.join(" · ")}` : "";
}

/** "#DeadPhones" from "dead phones"; null when nothing is left. */
export function normaliseHashtag(raw: string): string | null {
  const words = raw
    .replace(/^#+/, "")
    .split(/[\s_-]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  if (!words.length) return null;
  const joined = words.length === 1 ? words[0]! : words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
  return `#${joined.slice(0, 60)}`;
}

export function cleanHashtags(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const h = normaliseHashtag(raw);
    if (h && !out.some((x) => x.toLowerCase() === h.toLowerCase())) out.push(h);
  }
  return out.slice(0, HASHTAGS_MAX);
}

/** Starting hashtags: the channel profile's first default tags, as hashtags. */
export function hashtagsFromTags(defaultTags: string[]): string[] {
  return cleanHashtags(defaultTags);
}

/** The channel profile's description footer: first line is the call to action, the rest is the subscribe line. */
export function footerParts(footer: string): { cta: string; subscribeLine: string } {
  const lines = footer.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return { cta: lines[0] ?? "", subscribeLine: lines.slice(1).join(" ") };
}

// ---------------------------------------------------------------- the description

export type DescriptionParts = {
  hook: string;
  chapters: Pick<PackChapter, "title" | "t0">[];
  cta: string;
  subscribeLine: string;
  sourcesLine: string;
  creditsLine: string;
  hashtags: string[];
};

const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** The description exactly in the upload-skill layout; empty parts are left out without leaving double blank lines. */
export function buildDescription(p: DescriptionParts): string {
  const blocks: string[][] = [
    lines(p.hook),
    p.chapters.map(chapterLine),
    [...lines(p.cta), ...lines(p.subscribeLine)],
    [...lines(p.sourcesLine), ...lines(p.creditsLine)],
    p.hashtags.length ? [cleanHashtags(p.hashtags).join(" ")] : [],
  ];
  return blocks
    .filter((b) => b.length)
    .map((b) => b.join("\n"))
    .join("\n\n");
}

export function checkDescription(text: string): { ok: boolean; length: number; problems: string[] } {
  const problems: string[] = [];
  if (text.length > DESCRIPTION_MAX) problems.push(`The description is ${text.length.toLocaleString("en-IN")} characters; YouTube allows ${DESCRIPTION_MAX.toLocaleString("en-IN")}.`);
  if (/[<>]/.test(text)) problems.push("YouTube does not allow < or > in a description. Remove them.");
  return { ok: problems.length === 0, length: text.length, problems };
}

// ---------------------------------------------------------------- tags

/** One tag: spaces tidied; commas, quotes and angle brackets removed (YouTube refuses them). */
export function cleanTag(raw: string): string {
  return raw.replace(/[,<>"]/g, " ").replace(/\s+/g, " ").trim().slice(0, TAG_MAX_CHARS);
}

export function cleanTags(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const t = cleanTag(raw);
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/** Characters as YouTube counts them: each tag, the commas between, and 2 for the quotes around a tag with a space. */
export function tagsLength(tags: string[]): number {
  if (!tags.length) return 0;
  return tags.reduce((n, t) => n + t.length + (/\s/.test(t) ? 2 : 0), 0) + (tags.length - 1);
}

/** "dead phones, nokia, iden," — one comma-separated string ending with a comma so the last tag commits in Studio. */
export function tagString(tags: string[]): string {
  const list = cleanTags(tags);
  return list.length ? `${list.join(", ")},` : "";
}

export function checkTags(tags: string[]): { ok: boolean; count: number; chars: number; problems: string[] } {
  const list = cleanTags(tags);
  const chars = tagsLength(list);
  const problems: string[] = [];
  if (list.length < TAGS_MIN) problems.push(`Add ${TAGS_MIN - list.length} more tag${TAGS_MIN - list.length === 1 ? "" : "s"} (${TAGS_MIN}–${TAGS_MAX} needed).`);
  if (list.length > TAGS_MAX) problems.push(`Remove ${list.length - TAGS_MAX} tag${list.length - TAGS_MAX === 1 ? "" : "s"} (${TAGS_MIN}–${TAGS_MAX} needed).`);
  if (chars >= TAGS_CHARS_MAX) problems.push(`Tags use ${chars} characters; keep them under ${TAGS_CHARS_MAX}.`);
  return { ok: problems.length === 0, count: list.length, chars, problems };
}
