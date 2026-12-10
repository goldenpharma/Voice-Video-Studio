/**
 * Upload pack (Phase 15): which sections are complete, the step 8/9/10 rules and the altered-content answer. Pure.
 *
 * Rule 10 (per channel): English channels always declare altered or synthetic content "Yes"; Golden Pharma and
 * Computer World declare "Yes if narration is AI" — worked out from the voiceover (a Voice Studio take is an AI
 * voice; an upload counts when the team marked it as an AI voice) or Phase 11's `uses_ai`, with a manual switch for
 * the owner only (A15.5). Rule 3: the video is declared as AI on upload; nothing is written on the frames.
 */
import { checkContent } from "@/lib/content-check";
import { checkDescription, checkHook, checkPackChapters, checkTags, type PackChapter } from "@/lib/upload/description";
import { thumbsReady, type ThumbState } from "@/lib/upload/thumbs";
import { checkTitles, titlesReady, type Slot, type TitleInput, type TitleRules } from "@/lib/upload/titles";

export const PACK_SECTIONS = [
  { id: "thumbnails", label: "Thumbnails", step: 8 },
  { id: "titles", label: "Titles", step: 9 },
  { id: "description", label: "Description", step: 10 },
  { id: "tags", label: "Tags", step: 10 },
  { id: "pinned", label: "Pinned comment", step: 10 },
  { id: "transcript", label: "Subtitles transcript", step: null },
  { id: "settings", label: "YouTube settings", step: null },
] as const;
export type SectionId = (typeof PACK_SECTIONS)[number]["id"];

export type AlteredRule = "yes" | "if_ai_narration";

export type Altered = {
  value: boolean;
  /** "Yes", "Yes — narration is AI", "No — narration is a real recording" … */
  text: string;
  /** Worked out by the app (not switched by the owner). */
  auto: boolean;
  /** Only the Tamil channels' answer can be switched, and only by the owner. */
  switchable: boolean;
};

export function alteredFor(rule: AlteredRule, input: { voiceSource: "upload" | "take" | null; narrationMarkedAi: boolean; usesAi: boolean; ownerValue: boolean | null }): Altered {
  if (rule === "yes") return { value: true, text: "Yes", auto: true, switchable: false };
  const narrationAi = input.voiceSource === "take" || input.narrationMarkedAi;
  if (input.ownerValue !== null) {
    return { value: input.ownerValue, text: input.ownerValue ? "Yes — set by the owner" : "No — set by the owner", auto: false, switchable: true };
  }
  if (narrationAi) return { value: true, text: "Yes — narration is AI", auto: true, switchable: true };
  if (input.usesAi) return { value: true, text: "Yes — AI pictures, clips or music are used", auto: true, switchable: true };
  return { value: false, text: "No — narration is a real recording", auto: true, switchable: true };
}

/** Content-rule hits in any of these texts, as one red line naming the words (null when clean). */
export function contentLine(texts: string[]): string | null {
  const terms: string[] = [];
  const labels: string[] = [];
  for (const t of texts) {
    const c = checkContent(t);
    for (const h of c.hits) if (!terms.includes(h.term)) terms.push(h.term);
    for (const l of c.labels) if (!labels.includes(l)) labels.push(l);
  }
  return terms.length ? `Content rule: ${terms.map((t) => `'${t}'`).join(", ")} (${labels.join(", ")}). Change ${terms.length === 1 ? "this word" : "these words"}.` : null;
}

export type PackState = {
  thumbs: ThumbState[];
  ticks: { spelling: boolean; readable: boolean };
  titles: TitleInput[];
  preferred: Slot | null;
  titleRules: TitleRules;
  hook: string;
  cta: string;
  subscribeLine: string;
  chapters: PackChapter[] | null;
  missingCredits: number;
  description: string;
  tags: string[];
  pinned: string;
  transcript: string | null;
};

export type SectionResult = { done: boolean; problems: string[] };

export function packSections(s: PackState): Record<SectionId, SectionResult> {
  const thumbs = thumbsReady(s.thumbs, s.ticks);
  const titleChecks = checkTitles(s.titles, s.titleRules);
  const titleProblems = titleChecks.flatMap((c) => c.problems.map((p) => `${c.slot}: ${p}`));
  if (!s.preferred) titleProblems.push("Choose the preferred title.");

  const desc: string[] = [];
  desc.push(...checkHook(s.hook).problems);
  if (!s.chapters) desc.push("Mark chapter starts in Script → Timings first.");
  else desc.push(...checkPackChapters(s.chapters).problems);
  if (s.missingCredits > 0) desc.push(`${s.missingCredits === 1 ? "One photo has" : `${s.missingCredits} photos have`} no credit line. Add it on the Photos tab.`);
  desc.push(...checkDescription(s.description).problems);
  const dc = contentLine([s.hook, s.cta, s.subscribeLine]);
  if (dc) desc.push(dc);

  const tags = checkTags(s.tags).problems;
  const tc = contentLine(s.tags);
  if (tc) tags.push(tc);

  const pinned: string[] = [];
  if (!s.pinned.trim()) pinned.push("Write the pinned comment.");
  const pc = contentLine([s.pinned]);
  if (pc) pinned.push(pc);

  return {
    thumbnails: { done: thumbs.ok, problems: thumbs.problems },
    titles: { done: titlesReady(titleChecks, s.preferred), problems: titleProblems },
    description: { done: desc.length === 0, problems: desc },
    tags: { done: tags.length === 0, problems: tags },
    pinned: { done: pinned.length === 0, problems: pinned },
    transcript: { done: Boolean(s.transcript?.trim()), problems: s.transcript?.trim() ? [] : ["Make the clean transcript in Script → Transcript first."] },
    settings: { done: true, problems: [] },
  };
}

/** Steps 8, 9 and 10 (step 10 = description + tags + pinned comment — build decisions, workflow step 10). */
export function stepPasses(sections: Record<SectionId, SectionResult>): Record<8 | 9 | 10, boolean> {
  return {
    8: sections.thumbnails.done,
    9: sections.titles.done,
    10: sections.description.done && sections.tags.done && sections.pinned.done,
  };
}

export function sectionsDoneCount(sections: Record<SectionId, SectionResult>): number {
  return PACK_SECTIONS.filter((p) => sections[p.id].done).length;
}

/** "Continue to scheduling" is open once steps 7–10 are finished (done or skipped). */
export function canContinue(states: Record<number, string | undefined>): boolean {
  return [7, 8, 9, 10].every((n) => states[n] === "done" || states[n] === "skipped");
}
