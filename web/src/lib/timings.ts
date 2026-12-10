import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { loadJob } from "@/lib/jobs";
import { getProject } from "@/lib/projects";
import { addActivity, getSteps, setStep, type Actor } from "@/lib/steps";
import { toView, type JobView } from "@/lib/jobs-core";
import type { Member } from "@/lib/members";
import { getAlignment, getChapters, getCurrentVoiceover, writeChapters, type AlignmentRow } from "@/lib/voiceovers";
import { chapterCheck, effectiveSentences, matchLine, nudgeTarget, type ChapterCheck, type ChapterRow, type Sentence } from "@/lib/timings-core";
import { recheckIssues, tidyTranscript, type TranscriptIssue } from "@/lib/transcript-core";

/** The Script tab's Timings and Transcript panels (Phase 5). Callers check login and that the video is open. */

type Fail = { ok: false; error: string };
type Ok = { ok: true; message?: string };

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

export type TimingSentence = Sentence & { pauseBefore: number; chapterId: string | null };

export type TimingsView = {
  voiceoverId: string;
  duration: number;
  sentences: TimingSentence[];
  chapters: ChapterRow[];
  check: ChapterCheck;
  match: { line: string; low: boolean };
  /** The timings are for an older voiceover or script version (a new timing run is due or running). */
  stale: boolean;
  job: JobView | null;
};

/** Length of the pause just before a sentence start (the cut sits inside it). */
export function pauseBefore(t0: number, pauses: [number, number][]): number {
  let best = 0;
  for (const [a, b] of pauses) if (a - 0.05 <= t0 && t0 <= b + 0.05) best = Math.max(best, b - a);
  return Math.round(best * 100) / 100;
}

function durationOf(a: AlignmentRow): number {
  const d = Number(a.duration_seconds);
  return Number.isFinite(d) && d > 0 ? d : (a.sentences[a.sentences.length - 1]?.t1 ?? 0);
}

export async function timingsView(projectId: string): Promise<TimingsView | null> {
  const [vo, align, project] = await Promise.all([getCurrentVoiceover(projectId), getAlignment(projectId), getProject(projectId)]);
  if (!vo || !align || !project) return null;
  const [chapters, job] = await Promise.all([getChapters(projectId), vo.job_id ? loadJob(vo.job_id) : Promise.resolve(null)]);
  const eff = effectiveSentences(align.sentences, align.overrides);
  const duration = durationOf(align);
  const byIndex = new Map(chapters.map((c) => [c.sentence_index, c.id ?? null]));
  return {
    voiceoverId: vo.id,
    duration,
    sentences: eff.map((s) => ({ ...s, words: undefined, pauseBefore: s.i === 0 ? 0 : pauseBefore(s.t0, align.pauses ?? []), chapterId: byIndex.get(s.i) ?? null })),
    chapters,
    check: chapterCheck(chapters, eff, duration),
    match: matchLine(align.match_percent == null ? null : Number(align.match_percent)),
    stale: align.voiceover_id !== vo.id || align.script_version !== project.script_version,
    job: job && job.type === "align.run" ? toView(job) : null,
  };
}

async function current(projectId: string): Promise<{ align: AlignmentRow; eff: Sentence[]; chapters: ChapterRow[] } | Fail> {
  const [vo, align] = await Promise.all([getCurrentVoiceover(projectId), getAlignment(projectId)]);
  if (!vo || !align || align.voiceover_id !== vo.id) return { ok: false, error: "Check the voiceover first." };
  return { align, eff: effectiveSentences(align.sentences, align.overrides), chapters: await getChapters(projectId) };
}

/** A default chapter title: the sentence's first words. */
export function titleFrom(text: string): string {
  const words = text.replace(/[.!?…:;,]+$/, "").split(/\s+/).filter(Boolean);
  const t = words.slice(0, 6).join(" ");
  return (words.length > 6 ? `${t}…` : t).slice(0, 100) || "Chapter";
}

function cleanTitle(raw: string): string | null {
  const t = raw.replace(/\s+/g, " ").trim();
  return t.length >= 1 && t.length <= 100 ? t : null;
}

export async function setChapterStart(member: Member, projectId: string, sentenceIndex: number, title?: string): Promise<Ok | Fail> {
  const c = await current(projectId);
  if ("ok" in c) return c;
  const s = c.eff[sentenceIndex];
  if (!s) return { ok: false, error: "That sentence is not here. Reload the page." };
  if (c.chapters.some((ch) => ch.sentence_index === sentenceIndex)) return { ok: false, error: "This sentence already starts a chapter." };
  const name = title ? cleanTitle(title) : titleFrom(s.text);
  if (!name) return { ok: false, error: "Give the chapter a title (up to 100 letters)." };
  await writeChapters(projectId, [...c.chapters, { title: name, sentence_index: sentenceIndex, source: "manual" }], c.eff);
  await addActivity(projectId, member.id, `${actorOf(member).name} made sentence ${sentenceIndex + 1} a chapter start.`);
  return { ok: true, message: "Chapter added." };
}

export async function renameChapter(member: Member, projectId: string, chapterId: string, title: string): Promise<Ok | Fail> {
  const name = cleanTitle(title);
  if (!name) return { ok: false, error: "Give the chapter a title (up to 100 letters)." };
  const { data, error } = await studioDb().from("chapters").update({ title: name }).eq("id", chapterId).eq("project_id", projectId).select("id");
  if (error) throw new Error("Could not save the chapter");
  if (!(data ?? []).length) return { ok: false, error: "That chapter is not here. Reload the page." };
  void member;
  return { ok: true, message: "Chapter title saved." };
}

export async function removeChapter(member: Member, projectId: string, chapterId: string): Promise<Ok | Fail> {
  const c = await current(projectId);
  if ("ok" in c) return c;
  const gone = c.chapters.find((ch) => ch.id === chapterId);
  if (!gone) return { ok: false, error: "That chapter is not here. Reload the page." };
  await writeChapters(
    projectId,
    c.chapters.filter((ch) => ch.id !== chapterId),
    c.eff,
  );
  await addActivity(projectId, member.id, `${actorOf(member).name} removed the chapter “${gone.title}”.`);
  return { ok: true, message: "Chapter removed." };
}

/** Moves a sentence start to the previous or next pause; kept as an override on the timing map. */
export async function nudgeSentence(member: Member, projectId: string, sentenceIndex: number, dir: -1 | 1): Promise<Ok | Fail> {
  const c = await current(projectId);
  if ("ok" in c) return c;
  const target = nudgeTarget(c.eff, sentenceIndex, dir, c.align.pauses ?? []);
  if (target === null) return { ok: false, error: dir < 0 ? "No earlier pause to move to." : "No later pause to move to." };
  const key = String(c.eff[sentenceIndex]!.i);
  const overrides = { ...(c.align.overrides ?? {}), [key]: target };
  const { error } = await studioDb().from("alignments").update({ overrides }).eq("id", c.align.id);
  if (error) throw new Error("Could not save the timing");
  const eff = effectiveSentences(c.align.sentences, overrides);
  if (c.chapters.length) await writeChapters(projectId, c.chapters, eff);
  void member;
  return { ok: true, message: "Start moved to the pause." };
}

// ---------------------------------------------------------------- the clean transcript (step 3)

export type TranscriptView = {
  text: string;
  issues: TranscriptIssue[];
  edited: boolean;
  updatedAt: string;
  stepDone: boolean;
  /** Phase 12: caption words fixed by hand in the editor (captions and SRT only). */
  fixedWords: number;
};

export async function transcriptView(projectId: string): Promise<TranscriptView | null> {
  const { data, error } = await studioDb().from("subtitle_texts").select("clean_text, issues, edited_by, updated_at").eq("project_id", projectId).maybeSingle();
  if (error) throw new Error("Could not read the transcript");
  if (!data) return null;
  const row = data as { clean_text: string; issues: TranscriptIssue[]; edited_by: string | null; updated_at: string };
  const [steps, fixes] = await Promise.all([getSteps(projectId), studioDb().from("caption_overrides").select("word_index, word, text").eq("project_id", projectId)]);
  const fixedWords = ((fixes.data ?? []) as { word: string; text: string }[]).filter((f) => f.text !== f.word).length;
  return { text: row.clean_text, issues: Array.isArray(row.issues) ? row.issues : [], edited: Boolean(row.edited_by), updatedAt: row.updated_at, stepDone: steps.find((s) => s.step_no === 3)?.state === "done", fixedWords };
}

export async function saveTranscript(member: Member, projectId: string, raw: string): Promise<(Ok & { left: number }) | Fail> {
  const text = tidyTranscript(raw);
  if (!text) return { ok: false, error: "The transcript cannot be empty." };
  if (text.length > 400_000) return { ok: false, error: "This transcript is too long." };
  const view = await transcriptView(projectId);
  if (!view) return { ok: false, error: "Check the voiceover first." };
  const issues = recheckIssues(view.issues, text);
  const { error } = await studioDb().from("subtitle_texts").update({ clean_text: text, issues, edited_by: member.id, updated_at: new Date().toISOString() }).eq("project_id", projectId);
  if (error) throw new Error("Could not save the transcript");
  const left = issues.filter((i) => i.kind === "check").length;
  if (left === 0) await tickStep3(projectId, actorOf(member), "Clean transcript ready, no issues left.", true);
  return { ok: true, message: left ? `Saved. ${left} item${left === 1 ? "" : "s"} still to check.` : "Saved. No issues left.", left };
}

/** Step 3 done (the Mark button, or automatic when nothing is left and the voiceover is accepted). */
export async function tickStep3(projectId: string, actor: Actor, summary: string, onlyIfAccepted: boolean): Promise<boolean> {
  if (onlyIfAccepted) {
    const vo = await getCurrentVoiceover(projectId);
    if (!vo?.accepted_at) return false;
  }
  const steps = await getSteps(projectId);
  const s3 = steps.find((s) => s.step_no === 3);
  if (!s3 || s3.state === "done" || s3.state === "skipped") return false;
  await setStep(projectId, 3, "done", summary, { actor });
  return true;
}

export async function markStep3Done(member: Member, projectId: string): Promise<Ok | Fail> {
  const view = await transcriptView(projectId);
  if (!view) return { ok: false, error: "Check the voiceover first." };
  if (view.stepDone) return { ok: true, message: "Step 3 is already done." };
  const left = view.issues.filter((i) => i.kind === "check").length;
  await tickStep3(projectId, actorOf(member), left ? `Clean transcript ready (${left} item${left === 1 ? "" : "s"} checked by hand).` : "Clean transcript ready, no issues left.", false);
  return { ok: true, message: "Step 3 done." };
}
