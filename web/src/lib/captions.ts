import "server-only";
import { fixedWords, srtFromWords, type CaptionFix } from "@/lib/editor-core";
import { studioDb } from "@/lib/supabase/service";
import { startJob } from "@/lib/jobs";
import { updateProject } from "@/lib/projects";
import { addActivity } from "@/lib/steps";
import { jobFolder, pathInFolder, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { jobTypeDef } from "@/lib/job-types";
import { isStudioPath } from "@/lib/media-paths";
import type { Member } from "@/lib/members";
import { effectiveSentences } from "@/lib/timings-core";
import { getAlignment, getCurrentVoiceover, signedUrlFor } from "@/lib/voiceovers";
import { PREVIEW_SECONDS, readOptions, toStored, type CaptionOptions, type CaptionStyleRow } from "@/lib/captions-core";

/** The Build tab's Captions card (Phase 5). Callers check login and that the video is open. */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; message?: string; data?: T };

const JOB_COLUMNS = "id, project_id, type, title, compute, status, percent, message, input, result, error_code, error_what, error_try, attempt, last_seq, compute_seconds, step_no, ledger_id, created_by, created_at, started_at, last_heard_at, finished_at";

export async function listCaptionStyles(): Promise<CaptionStyleRow[]> {
  const { data, error } = await studioDb().from("caption_styles").select("id, slug, name, config, builtin").order("created_at");
  if (error) throw new Error("Could not read the caption styles");
  const order = ["clean-bar", "bold-pop", "big-outline", "typewriter"];
  return ((data ?? []) as CaptionStyleRow[]).sort((a, b) => (order.indexOf(a.slug) + 1 || 99) - (order.indexOf(b.slug) + 1 || 99));
}

export type CaptionsView = {
  styles: CaptionStyleRow[];
  styleId: string;
  options: CaptionOptions;
  burn: boolean;
  /** Timings exist for the current voiceover (needed for the SRT and the preview). */
  ready: boolean;
  hasText: boolean;
  preview: JobView | null;
};

async function lastPreview(projectId: string): Promise<JobRow | null> {
  const { data } = await studioDb().from("jobs").select(JOB_COLUMNS).eq("project_id", projectId).eq("type", "captions.preview").order("created_at", { ascending: false }).limit(1);
  return ((data ?? []) as JobRow[])[0] ?? null;
}

async function readyFor(projectId: string) {
  const [vo, align] = await Promise.all([getCurrentVoiceover(projectId), getAlignment(projectId)]);
  return vo && align && align.voiceover_id === vo.id ? { vo, align } : null;
}

type CaptionChoice = { caption_style_id: string | null; burn_captions: boolean; caption_options: Record<string, unknown> };

async function choiceOf(projectId: string): Promise<CaptionChoice | null> {
  const { data, error } = await studioDb().from("projects").select("caption_style_id, burn_captions, caption_options").eq("id", projectId).maybeSingle();
  if (error) throw new Error("Could not read the caption choice");
  return (data as CaptionChoice | null) ?? null;
}

export async function captionsView(projectId: string): Promise<CaptionsView | null> {
  const project = await choiceOf(projectId);
  if (!project) return null;
  const [styles, ready, text, preview] = await Promise.all([
    listCaptionStyles(),
    readyFor(projectId),
    studioDb().from("subtitle_texts").select("project_id").eq("project_id", projectId).maybeSingle(),
    lastPreview(projectId),
  ]);
  const chosen = styles.find((s) => s.id === project.caption_style_id) ?? styles[0];
  return {
    styles,
    styleId: chosen?.id ?? "",
    options: readOptions(project.caption_options, chosen?.config ?? null),
    burn: Boolean(project.burn_captions),
    ready: Boolean(ready),
    hasText: Boolean(text.data),
    preview: preview ? toView(preview) : null,
  };
}

export async function saveCaptionChoice(member: Member, projectId: string, choice: { styleId: string; options: CaptionOptions; burn: boolean }): Promise<Ok | Fail> {
  const styles = await listCaptionStyles();
  const style = styles.find((s) => s.id === choice.styleId);
  if (!style) return { ok: false, error: "Pick one of the four caption styles." };
  const project = await choiceOf(projectId);
  if (!project) return { ok: false, error: "That video is not here." };
  await updateProject(projectId, { caption_style_id: style.id, caption_options: toStored(choice.options), burn_captions: choice.burn });
  if (Boolean(project.burn_captions) !== choice.burn) {
    await addActivity(projectId, member.id, `${member.display_name || member.email} turned burned-in captions ${choice.burn ? "on" : "off"} for the long video.`);
  }
  return { ok: true, message: "Caption choice saved." };
}

export type BurnCaptions = { burn: true; style: Record<string, unknown>; style_slug: string; options: Record<string, unknown>; words: { w: string; s: number; e: number; new_cue?: true }[] };

/** The caption hand fixes (Phase 12, studio.caption_overrides) keyed by word number. */
export async function captionFixesOf(projectId: string): Promise<Record<string, CaptionFix>> {
  const { data } = await studioDb().from("caption_overrides").select("word_index, word, text, new_cue").eq("project_id", projectId);
  const out: Record<string, CaptionFix> = {};
  for (const r of (data ?? []) as { word_index: number; word: string; text: string; new_cue: boolean }[]) out[String(r.word_index)] = { word: r.word, text: r.text, new_cue: Boolean(r.new_cue) };
  return out;
}

/**
 * What the worker needs to burn captions into a built video (Phase 13 wires the Phase 12 caption fixes in here):
 * null when burned-in captions are off. Words come from the accepted timings with the hand fixes applied, so the
 * burned captions read the same as the SRT download.
 */
export async function burnCaptionsFor(projectId: string, words: { w: string; s: number; e: number }[]): Promise<BurnCaptions | null> {
  const project = await choiceOf(projectId);
  if (!project?.burn_captions || !words.length) return null;
  const [styles, fixes] = await Promise.all([listCaptionStyles(), captionFixesOf(projectId)]);
  const style = styles.find((s) => s.id === project.caption_style_id) ?? styles[0];
  if (!style) return null;
  return {
    burn: true,
    style: style.config,
    style_slug: style.slug,
    options: toStored(readOptions(project.caption_options, style.config)),
    words: fixedWords(words, fixes).map((w) => ({ w: w.w, s: w.s, e: w.e, ...(w.newCue ? { new_cue: true as const } : {}) })),
  };
}

/** The subtitle file made with the timings (rule 14: a download only; never pushed to YouTube). */
export async function srtFor(projectId: string): Promise<string | null> {
  const r = await readyFor(projectId);
  if (!r) return null;
  // Phase 12: caption words fixed by hand in the editor — the file is made again from the timed words.
  const fixes = await captionFixesOf(projectId);
  if (Object.keys(fixes).length) {
    const words = effectiveSentences(r.align.sentences, r.align.overrides).flatMap((x) => (x.words ?? []).map(([w, a, b]) => ({ w: String(w), s: Number(a) || 0, e: Number(b) || 0 })));
    const out = srtFromWords(fixedWords(words, fixes));
    if (out) return out;
  }
  return r.align.srt ? r.align.srt : null;
}

export async function plainTextFor(projectId: string): Promise<string | null> {
  const { data } = await studioDb().from("subtitle_texts").select("clean_text").eq("project_id", projectId).maybeSingle();
  const t = (data as { clean_text: string } | null)?.clean_text ?? "";
  return t.trim() ? t : null;
}

/** Starts the 10-second preview: plain background, the voice, captions in the chosen style. Free (worker time only). */
export async function startCaptionPreview(member: Member, projectId: string, choice: { styleId: string; options: CaptionOptions }): Promise<Ok<{ jobId: string }> | Fail> {
  const r = await readyFor(projectId);
  if (!r) return { ok: false, error: "Check the voiceover first." };
  const audio = r.vo.wav_path ?? r.vo.original_path;
  const styles = await listCaptionStyles();
  const style = styles.find((s) => s.id === choice.styleId);
  if (!style) return { ok: false, error: "Pick one of the four caption styles." };
  const eff = effectiveSentences(r.align.sentences, r.align.overrides);
  const t0 = 0;
  const words = eff.flatMap((s) => (s.words ?? []).map(([w, a, b]) => ({ w, s: a, e: b, i: s.i }))).filter((w) => w.e > t0 && w.s < t0 + PREVIEW_SECONDS);
  if (!words.length) return { ok: false, error: "No words in the first 10 seconds. Check the voiceover again." };
  const job = await startJob({
    type: "captions.preview",
    projectId,
    title: `Caption preview — ${style.name}`,
    input: { style: style.config, style_slug: style.slug, options: toStored(choice.options), words, t0, seconds: PREVIEW_SECONDS, small: false },
    files: { audio },
    actor: { id: member.id, name: member.display_name || member.email },
  });
  if (!job.ok) return { ok: false, error: job.message };
  return { ok: true, data: { jobId: job.jobId } };
}

/** A 1-hour link to a finished preview (only the file this job made). */
export async function previewUrl(projectId: string, jobId: string): Promise<string | null> {
  const { data } = await studioDb().from("jobs").select(JOB_COLUMNS).eq("id", jobId).maybeSingle();
  const job = data as JobRow | null;
  if (!job || job.project_id !== projectId || job.type !== "captions.preview" || job.status !== "done") return null;
  const def = jobTypeDef(job.type);
  const path = job.result?.preview_path;
  if (!def || typeof path !== "string" || !isStudioPath(path) || !pathInFolder(path, jobFolder(job, def))) return null;
  return signedUrlFor(path);
}

/** captions.preview finished: the file is registered by the worker callback; nothing else to store. */
export async function onCaptionsPreviewComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  void job;
  void result;
}
