import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { loadJob, startJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { getChannelById } from "@/lib/channels";
import { getProject } from "@/lib/projects";
import { getSteps, setStep, addActivity, type Actor } from "@/lib/steps";
import { registerFile } from "@/lib/storage";
import { deleteStoredFiles } from "@/lib/voices";
import { fileGone, fileState, getAlignment, getChapters, getCurrentVoiceover, signedUrlFor, writeChapters } from "@/lib/voiceovers";
import { renameChapter } from "@/lib/timings";
import { chapterSpans, effectiveSentences } from "@/lib/timings-core";
import { projectCredits } from "@/lib/assets";
import { creditsOneLine, missingCredit } from "@/lib/assets-core";
import { getPlan, listScenes } from "@/lib/scenes";
import { claudeConnected, onResearchJobComplete } from "@/lib/research";
import { claudeMeter, quoteClaude } from "@/lib/claude-money";
import { CLAUDE_MAX_TOKENS, estimateClaudeInr } from "@/lib/claude-core";
import { getSettings } from "@/lib/settings";
import { workerConnected } from "@/lib/worker-config";
import { toView, isActive, type JobRow, type JobView } from "@/lib/jobs-core";
import { deleteCountdown } from "@/lib/render-core";
import { splitInParts } from "@/lib/transcript-core";
import { CATEGORY_LABELS, LANGUAGE_LABELS, type Channel } from "@/lib/channels-core";
import type { Member } from "@/lib/members";
import {
  CHAPTER_TITLE_MAX,
  buildDescription,
  chaptersOnEdit,
  cleanHashtags,
  cleanTags,
  footerParts,
  hashtagsFromTags,
  sourcesLine,
  type PackChapter,
} from "@/lib/upload/description";
import { MADE_WITH, THUMB_MAX_BYTES, readImageSize, thumbExt, thumbProblem, type ImageFormat, type MadeWith } from "@/lib/upload/thumbs";
import { SLOTS, mustWords, type Slot } from "@/lib/upload/titles";
import { alteredFor, packSections, stepPasses, type Altered, type SectionId, type SectionResult } from "@/lib/upload/pack-core";
import type { TextEditState, TextPause, TextWord } from "@/lib/text-edit-ranges";
import { bestPhotos, type PhotoChoice } from "@/lib/auto/package-core";

/**
 * Project → Upload tab → Upload pack (Phase 15; workflow steps 8, 9 and 10). Callers check login and that the video
 * is open. Rule 13 (changed by the owner 15/12/2026): in an automatic run the studio draws 3 thumbnails from the
 * video's real photos plus big text (thumb.make — free, never an AI picture); uploads made in ChatGPT/Gemini still
 * replace them. Every thumbnail is checked. Rule 14: no SRT is pushed (the
 * transcript goes through YouTube's Auto-sync). Rule 3: the video is declared as AI on upload; frames are not labelled.
 */

type Fail = { ok: false; error: string; reason?: "not_connected" | "cap_reached" };
type Ok<T = undefined> = { ok: true; data: T; message?: string };

const PACK_PREFIX = "Upload pack:";
const PACK_COLUMNS =
  "project_id, title_must_include, hook, cta, subscribe_line, source_urls, credits_line, hashtags, tags, pinned_comment, description_final, altered_content, altered_reason, narration_is_ai, spelling_ticked_by, readable_ticked_by, sections_done, suggest_job_id, titles_job_id, updated_by, updated_at";
const THUMB_COLUMNS = "id, project_id, slot, path, preview_path, width, height, bytes, format, phash, words_on_image, made_with, ok, problem, job_id, checked_at, created_by, created_at, updated_at";

export type PackRow = {
  project_id: string;
  title_must_include: string[];
  hook: string;
  cta: string;
  subscribe_line: string;
  source_urls: string[];
  credits_line: string;
  hashtags: string[];
  tags: string[];
  pinned_comment: string;
  description_final: string;
  altered_content: boolean | null;
  altered_reason: string;
  narration_is_ai: boolean;
  spelling_ticked_by: string | null;
  readable_ticked_by: string | null;
  sections_done: Record<string, boolean>;
  suggest_job_id: string | null;
  titles_job_id: string | null;
  updated_by: string | null;
  updated_at: string;
};

type ThumbRow = {
  id: string;
  project_id: string;
  slot: Slot;
  path: string | null;
  preview_path: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  format: ImageFormat | null;
  phash: string | null;
  words_on_image: string;
  made_with: MadeWith;
  ok: boolean;
  problem: string | null;
  job_id: string | null;
  checked_at: string | null;
  created_by: string | null;
};

/** Drawn by the studio (thumb.make): made_with "other" and no person as its maker. A person's upload always has one. */
export function isStudioThumb(r: { made_with: string; created_by: string | null; path: string | null }): boolean {
  return r.made_with === "other" && r.created_by === null && Boolean(r.path);
}

type TitleRow = { slot: Slot; title: string; preferred: boolean; why: string };

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);

// ---------------------------------------------------------------- reading

async function readPack(projectId: string): Promise<PackRow | null> {
  const { data, error } = await studioDb().from("upload_packs").select(PACK_COLUMNS).eq("project_id", projectId).maybeSingle();
  if (error) throw new Error("Could not read the upload pack");
  if (!data) return null;
  const r = data as PackRow;
  return {
    ...r,
    title_must_include: arr(r.title_must_include),
    source_urls: arr(r.source_urls),
    hashtags: arr(r.hashtags),
    tags: arr(r.tags),
    hook: r.hook ?? "",
    cta: r.cta ?? "",
    subscribe_line: r.subscribe_line ?? "",
    pinned_comment: r.pinned_comment ?? "",
    altered_content: r.altered_content ?? null,
    altered_reason: r.altered_reason ?? "",
    narration_is_ai: Boolean(r.narration_is_ai),
    sections_done: (r.sections_done ?? {}) as Record<string, boolean>,
  };
}

/** The exact prompt of a Prompt To Frame video's `prompt` scene (word for word), for the pinned comment. */
async function promptSceneText(projectId: string): Promise<string | null> {
  const plan = await getPlan(projectId).catch(() => null);
  if (!plan) return null;
  const scenes = await listScenes(plan.id).catch(() => []);
  const s = scenes.find((x) => x.kind === "prompt");
  const text = (s?.spec as { text?: unknown } | undefined)?.text;
  return typeof text === "string" && text.trim() ? text : null;
}

/** Starting values for a pack that was never saved (channel profile + project). */
function defaults(projectId: string, channel: Channel, prompt: string | null): PackRow {
  const footer = footerParts(channel.description_footer ?? "");
  return {
    project_id: projectId,
    title_must_include: [],
    hook: "",
    cta: footer.cta,
    subscribe_line: footer.subscribeLine,
    source_urls: [],
    credits_line: "",
    hashtags: hashtagsFromTags(channel.default_tags ?? []),
    tags: cleanTags(channel.default_tags ?? []),
    pinned_comment: prompt ?? "",
    description_final: "",
    altered_content: null,
    altered_reason: "",
    narration_is_ai: false,
    spelling_ticked_by: null,
    readable_ticked_by: null,
    sections_done: {},
    suggest_job_id: null,
    titles_job_id: null,
    updated_by: null,
    updated_at: new Date().toISOString(),
  };
}

async function readThumbs(projectId: string): Promise<ThumbRow[]> {
  const { data, error } = await studioDb().from("thumbnails").select(THUMB_COLUMNS).eq("project_id", projectId);
  if (error) throw new Error("Could not read the thumbnails");
  return ((data ?? []) as ThumbRow[]).sort((a, b) => a.slot.localeCompare(b.slot));
}

async function readTitles(projectId: string): Promise<TitleRow[]> {
  const { data, error } = await studioDb().from("project_titles").select("slot, title, preferred, why").eq("project_id", projectId);
  if (error) throw new Error("Could not read the titles");
  return (data ?? []) as TitleRow[];
}

export type PackChapters = { chapters: PackChapter[]; fromEdit: string | null } | null;

/** Chapter times from the real audio (Phase 5); from the Edit-by-text version when the built video was edited. */
export async function packChapters(projectId: string): Promise<PackChapters> {
  const [vo, align] = await Promise.all([getCurrentVoiceover(projectId), getAlignment(projectId)]);
  if (!vo || !align || align.voiceover_id !== vo.id) return null;
  const rows = await getChapters(projectId);
  if (!rows.length) return { chapters: [], fromEdit: null };
  const eff = effectiveSentences(align.sentences, align.overrides);
  const d = Number(align.duration_seconds);
  const duration = Number.isFinite(d) && d > 0 ? d : (align.sentences[align.sentences.length - 1]?.t1 ?? 0);
  const byIndex = new Map(rows.map((c) => [c.sentence_index, c.id]));
  const spans: PackChapter[] = chapterSpans(rows, eff, duration).map((c) => ({ id: byIndex.get(c.sentence_index), title: c.title, t0: c.t0, seconds: c.seconds }));
  const edit = await editedVersion(projectId);
  if (edit) {
    const moved = chaptersOnEdit(spans, edit);
    if (moved) return { chapters: moved, fromEdit: edit.when };
  }
  return { chapters: spans, fromEdit: null };
}

/** The newest Edit-by-text export of this video's built film, if it is newer than the last full build. */
async function editedVersion(projectId: string): Promise<{ words: TextWord[]; pauses: TextPause[]; duration: number; state: Partial<TextEditState>; when: string } | null> {
  const db = studioDb();
  const { data: edits } = await db.from("text_edits").select("id, words, pauses, duration_seconds, state, source_kind").eq("project_id", projectId).eq("source_kind", "render");
  const list = (edits ?? []) as { id: string; words: TextWord[]; pauses: TextPause[]; duration_seconds: number | null; state: Partial<TextEditState> }[];
  if (!list.length) return null;
  const { data: exps } = await db.from("text_edit_exports").select("edit_id, status, created_at").in("edit_id", list.map((e) => e.id)).eq("status", "ready").order("created_at", { ascending: false }).limit(1);
  const exp = ((exps ?? []) as { edit_id: string; created_at: string }[])[0];
  if (!exp) return null;
  const { data: full } = await db.from("renders").select("created_at").eq("project_id", projectId).eq("kind", "full").order("created_at", { ascending: false }).limit(1);
  const lastFull = ((full ?? []) as { created_at: string }[])[0]?.created_at;
  if (lastFull && lastFull > exp.created_at) return null;
  const e = list.find((x) => x.id === exp.edit_id)!;
  return { words: Array.isArray(e.words) ? e.words : [], pauses: Array.isArray(e.pauses) ? e.pauses : [], duration: Number(e.duration_seconds) || 0, state: e.state ?? {}, when: exp.created_at };
}

async function factSources(projectId: string): Promise<{ url: string; claim: string }[]> {
  const { data } = await studioDb().from("fact_items").select("claim, source_urls, idx").eq("project_id", projectId).order("idx", { ascending: true });
  const out: { url: string; claim: string }[] = [];
  for (const f of (data ?? []) as { claim: string; source_urls: string[] | null }[]) {
    for (const u of f.source_urls ?? []) if (/^https?:\/\//i.test(u) && !out.some((o) => o.url === u)) out.push({ url: u, claim: f.claim.slice(0, 120) });
  }
  return out.slice(0, 40);
}

async function jobView(id: string | null): Promise<JobView | null> {
  if (!id) return null;
  const j = await loadJob(id).catch(() => null);
  return j && (isActive(j.status) || j.status === "failed") ? toView(j) : null;
}

async function scriptFor(projectId: string): Promise<{ script: string; title: string }> {
  const p = await getProject(projectId);
  const { data } = await studioDb().from("subtitle_texts").select("clean_text").eq("project_id", projectId).maybeSingle();
  const clean = (data as { clean_text?: string } | null)?.clean_text ?? "";
  return { script: (clean || p?.script_text || "").slice(0, 12000), title: p?.title ?? "" };
}

function estimateFor(scriptChars: number, maxTokens: number, prices: Parameters<typeof estimateClaudeInr>[1]): number {
  return estimateClaudeInr({ promptChars: Math.min(12000, scriptChars) + 6000, maxTokens }, prices);
}

// ---------------------------------------------------------------- the view

export type ThumbView = {
  slot: Slot;
  id: string | null;
  url: string | null;
  previewUrl: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  format: ImageFormat | null;
  phash: string | null;
  words: string;
  madeWith: MadeWith;
  ok: boolean;
  problem: string | null;
  gone: boolean;
  countdown: string | null;
  checked: boolean;
  job: JobView | null;
  /** Drawn by the studio from the video's real photos (automatic video). */
  byStudio: boolean;
};

export type PackView = {
  projectId: string;
  videoBuilt: boolean;
  workerOn: boolean;
  claude: { connected: boolean; titlesInr: number; bitsInr: number };
  channel: {
    name: string;
    slug: string;
    language: "en-US" | "ta";
    titlePattern: string;
    titleMax: number;
    mustInclude: string[];
    defaultTags: string[];
  };
  thumbs: ThumbView[];
  ticks: { spelling: boolean; readable: boolean };
  titles: { slot: Slot; title: string }[];
  preferred: Slot | null;
  why: string;
  mustIncludeProject: string[];
  titlesJob: JobView | null;
  bitsJob: JobView | null;
  chapters: PackChapter[] | null;
  chaptersFromEdit: string | null;
  hook: string;
  cta: string;
  subscribeLine: string;
  sourceOptions: { url: string; claim: string }[];
  sourceUrls: string[];
  credits: { line: string; missing: string[]; count: number };
  hashtags: string[];
  tags: string[];
  pinned: string;
  pinnedFromPrompt: boolean;
  transcript: string | null;
  transcriptParts: string[];
  settings: {
    language: string;
    madeForKids: boolean;
    altered: Altered;
    narrationIsAi: boolean;
    voiceSource: "upload" | "take" | null;
    comments: string;
    category: string;
  };
  sections: Record<SectionId, SectionResult>;
  steps: Record<number, string | undefined>;
  savedAt: string | null;
};

export async function packView(projectId: string): Promise<PackView | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const channel = await getChannelById(project.channel_id);
  if (!channel) return null;
  const db = studioDb();
  const [stored, thumbRows, titleRows, chapters, credits, sources, steps, vo, prompt, workerOn, connected, transcriptRow, flags, fullRender] = await Promise.all([
    readPack(projectId),
    readThumbs(projectId),
    readTitles(projectId),
    packChapters(projectId).catch(() => null),
    projectCredits(projectId).catch(() => []),
    factSources(projectId).catch(() => []),
    getSteps(projectId),
    getCurrentVoiceover(projectId).catch(() => null),
    channel.slug === "prompt-to-frame" ? promptSceneText(projectId) : Promise.resolve(null),
    workerConnected(),
    claudeConnected(),
    db.from("subtitle_texts").select("clean_text").eq("project_id", projectId).maybeSingle(),
    db.from("projects").select("uses_ai").eq("id", projectId).maybeSingle(),
    db.from("renders").select("id").eq("project_id", projectId).eq("kind", "full").in("status", ["ready", "approved"]).limit(1),
  ]);
  const pack = stored ?? defaults(projectId, channel, prompt);
  const transcript = ((transcriptRow.data as { clean_text?: string } | null)?.clean_text ?? "").trim() || null;
  const usesAi = Boolean((flags.data as { uses_ai?: boolean } | null)?.uses_ai);
  const stepStates: Record<number, string | undefined> = Object.fromEntries(steps.map((s) => [s.step_no, s.state]));

  const thumbs: ThumbView[] = [];
  for (const slot of SLOTS) {
    const r = thumbRows.find((t) => t.slot === slot);
    if (!r) {
      thumbs.push({ slot, id: null, url: null, previewUrl: null, width: null, height: null, bytes: null, format: null, phash: null, words: "", madeWith: "chatgpt", ok: false, problem: null, gone: false, countdown: null, checked: false, job: null, byStudio: false });
      continue;
    }
    const f = r.path ? await fileState(r.path) : null;
    const gone = Boolean(r.path) && fileGone(f);
    thumbs.push({
      slot,
      id: r.id,
      url: gone ? null : await signedUrlFor(r.path),
      previewUrl: gone || !r.preview_path ? null : await signedUrlFor(r.preview_path),
      width: r.width,
      height: r.height,
      bytes: r.bytes,
      format: r.format,
      phash: r.phash,
      words: r.words_on_image ?? "",
      madeWith: (r.made_with in MADE_WITH ? r.made_with : "other") as MadeWith,
      ok: r.ok,
      problem: r.problem,
      gone,
      countdown: gone ? null : deleteCountdown(f?.expires_at),
      checked: Boolean(r.checked_at),
      job: await jobView(r.job_id),
      byStudio: isStudioThumb(r),
    });
  }

  const titles = SLOTS.map((slot) => ({ slot, title: titleRows.find((t) => t.slot === slot)?.title ?? "" }));
  const pref = titleRows.find((t) => t.preferred);
  const missing = credits.filter(missingCredit).map((c) => c.title || "Untitled photo");
  const creditsLine = creditsOneLine(credits);
  const description = buildDescription({
    hook: pack.hook,
    chapters: chapters?.chapters ?? [],
    cta: pack.cta,
    subscribeLine: pack.subscribe_line,
    sourcesLine: sourcesLine(pack.source_urls),
    creditsLine,
    hashtags: pack.hashtags,
  });
  const titleRules = { maxChars: channel.title_max_chars ?? 90, mustInclude: mustWords(channel.title_must_include ?? [], pack.title_must_include) };
  const sections = packSections({
    thumbs: thumbs.filter((t) => t.id).map((t) => ({ slot: t.slot, ok: t.ok, gone: t.gone })),
    ticks: { spelling: Boolean(pack.spelling_ticked_by), readable: Boolean(pack.readable_ticked_by) },
    titles,
    preferred: pref?.slot ?? null,
    titleRules,
    hook: pack.hook,
    cta: pack.cta,
    subscribeLine: pack.subscribe_line,
    chapters: chapters && chapters.chapters.length ? chapters.chapters : null,
    missingCredits: missing.length,
    description,
    tags: pack.tags,
    pinned: pack.pinned_comment,
    transcript,
  });

  let titlesInr = 0;
  let bitsInr = 0;
  if (connected) {
    const meter = await claudeMeter().catch(() => null);
    if (meter) {
      const chars = (transcript ?? project.script_text ?? "").length;
      titlesInr = estimateFor(chars, CLAUDE_MAX_TOKENS["llm.titles"], meter.prices);
      bitsInr = estimateFor(chars, CLAUDE_MAX_TOKENS["llm.description_bits"], meter.prices);
    }
  }

  return {
    projectId,
    videoBuilt: stepStates[6] === "done" || ((fullRender.data ?? []) as unknown[]).length > 0,
    workerOn,
    claude: { connected, titlesInr, bitsInr },
    channel: {
      name: channel.name,
      slug: channel.slug,
      language: channel.language,
      titlePattern: channel.title_pattern ?? "",
      titleMax: channel.title_max_chars ?? 90,
      mustInclude: channel.title_must_include ?? [],
      defaultTags: channel.default_tags ?? [],
    },
    thumbs,
    ticks: { spelling: Boolean(pack.spelling_ticked_by), readable: Boolean(pack.readable_ticked_by) },
    titles,
    preferred: pref?.slot ?? null,
    why: pref?.why ?? "",
    mustIncludeProject: pack.title_must_include,
    titlesJob: await jobView(pack.titles_job_id),
    bitsJob: await jobView(pack.suggest_job_id),
    chapters: chapters ? chapters.chapters : null,
    chaptersFromEdit: chapters?.fromEdit ?? null,
    hook: pack.hook,
    cta: pack.cta,
    subscribeLine: pack.subscribe_line,
    sourceOptions: sources,
    sourceUrls: pack.source_urls,
    credits: { line: creditsLine, missing, count: credits.length },
    hashtags: pack.hashtags,
    tags: pack.tags,
    pinned: pack.pinned_comment,
    pinnedFromPrompt: Boolean(prompt) && pack.pinned_comment === prompt,
    transcript,
    transcriptParts: transcript ? splitInParts(transcript, 3) : [],
    settings: {
      language: LANGUAGE_LABELS[channel.language] ?? channel.language,
      madeForKids: Boolean(channel.made_for_kids),
      altered: alteredFor(channel.altered_content, { voiceSource: vo?.source ?? null, narrationMarkedAi: pack.narration_is_ai, usesAi, ownerValue: pack.altered_content }),
      narrationIsAi: pack.narration_is_ai,
      voiceSource: vo?.source ?? null,
      comments: "On",
      category: CATEGORY_LABELS[channel.category_id] ?? `Category ${channel.category_id}`,
    },
    sections,
    steps: stepStates,
    savedAt: stored?.updated_at ?? null,
  };
}

// ---------------------------------------------------------------- saving and the step ticks

async function upsertPack(projectId: string, patch: Partial<PackRow>, memberId: string | null): Promise<void> {
  const existing = await readPack(projectId);
  let base: PackRow | null = existing;
  if (!base) {
    const project = await getProject(projectId);
    const channel = project ? await getChannelById(project.channel_id) : null;
    if (!channel) throw new Error("channel missing");
    base = defaults(projectId, channel, channel.slug === "prompt-to-frame" ? await promptSceneText(projectId) : null);
  }
  const row = {
    project_id: projectId,
    title_must_include: base.title_must_include,
    hook: base.hook,
    cta: base.cta,
    subscribe_line: base.subscribe_line,
    source_urls: base.source_urls,
    hashtags: base.hashtags,
    tags: base.tags,
    pinned_comment: base.pinned_comment,
    altered_content: base.altered_content,
    altered_reason: base.altered_reason,
    narration_is_ai: base.narration_is_ai,
    spelling_ticked_by: base.spelling_ticked_by,
    readable_ticked_by: base.readable_ticked_by,
    suggest_job_id: base.suggest_job_id,
    titles_job_id: base.titles_job_id,
    ...patch,
    updated_by: memberId,
    updated_at: new Date().toISOString(),
  };
  const { error } = await studioDb().from("upload_packs").upsert(row, { onConflict: "project_id" });
  if (error) throw new Error("Could not save the upload pack");
}

/**
 * After every change: store the assembled description, the credits line and which sections are complete, then tick
 * steps 8, 9 and 10 when their checks pass (and put a step the pack ticked back to "To do" when it no longer passes,
 * while scheduling has not started).
 */
export async function syncPack(projectId: string, actor: Actor): Promise<void> {
  const view = await packView(projectId);
  if (!view) return;
  const description = buildDescription({
    hook: view.hook,
    chapters: view.chapters ?? [],
    cta: view.cta,
    subscribeLine: view.subscribeLine,
    sourcesLine: sourcesLine(view.sourceUrls),
    creditsLine: view.credits.line,
    hashtags: view.hashtags,
  });
  const done = Object.fromEntries(Object.entries(view.sections).map(([k, v]) => [k, v.done]));
  await studioDb()
    .from("upload_packs")
    .update({ description_final: description.slice(0, 10000), credits_line: view.credits.line.slice(0, 3000), sections_done: done })
    .eq("project_id", projectId);
  const pass = stepPasses(view.sections);
  const steps = await getSteps(projectId);
  const s11 = steps.find((s) => s.step_no === 11)?.state ?? "todo";
  const summary: Record<8 | 9 | 10, string> = {
    8: `${PACK_PREFIX} ${view.thumbs.filter((t) => t.ok && !t.gone).length} thumbnail${view.thumbs.filter((t) => t.ok && !t.gone).length === 1 ? "" : "s"} at 1280 × 720.`,
    9: `${PACK_PREFIX} 3 titles, ${view.preferred ?? "A"} preferred.`,
    10: `${PACK_PREFIX} description with ${view.chapters?.length ?? 0} chapters, ${view.tags.length} tags and a pinned comment.`,
  };
  for (const no of [8, 9, 10] as const) {
    const s = steps.find((x) => x.step_no === no);
    if (!s) continue;
    if (pass[no] && (s.state === "todo" || s.state === "failed" || s.state === "running")) {
      await setStep(projectId, no, "done", summary[no], { actor });
    } else if (!pass[no] && s.state === "done" && (s.summary ?? "").startsWith(PACK_PREFIX) && s11 === "todo") {
      await setStep(projectId, no, "todo", `${PACK_PREFIX} needs another look.`, { actor });
    }
  }
}

function cleanText(v: unknown, max: number): string {
  return String(v ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
    .slice(0, max);
}

export type PackPatch = {
  hook?: string;
  cta?: string;
  subscribeLine?: string;
  sourceUrls?: string[];
  hashtags?: string[];
  tags?: string[];
  pinned?: string;
  mustInclude?: string[];
  narrationIsAi?: boolean;
};

export async function savePack(member: Member, projectId: string, p: PackPatch): Promise<Ok | Fail> {
  const patch: Partial<PackRow> = {};
  if (p.hook !== undefined) patch.hook = cleanText(p.hook, 400);
  if (p.cta !== undefined) patch.cta = cleanText(p.cta, 500);
  if (p.subscribeLine !== undefined) patch.subscribe_line = cleanText(p.subscribeLine, 500);
  if (p.sourceUrls !== undefined) {
    const allowed = new Set((await factSources(projectId)).map((s) => s.url));
    patch.source_urls = [...new Set(arr(p.sourceUrls).filter((u) => allowed.has(u)))].slice(0, 20);
  }
  if (p.hashtags !== undefined) patch.hashtags = cleanHashtags(arr(p.hashtags));
  if (p.tags !== undefined) patch.tags = cleanTags(arr(p.tags)).slice(0, 30);
  if (p.pinned !== undefined) patch.pinned_comment = cleanText(p.pinned, 10000);
  if (p.mustInclude !== undefined) patch.title_must_include = mustWords([], arr(p.mustInclude).map((w) => w.slice(0, 40))).slice(0, 10);
  if (p.narrationIsAi !== undefined) {
    // Unticking turns a Tamil channel's altered-content answer to No (rule 10): owner only. Editors may only tick it on.
    if (p.narrationIsAi !== true && member.role !== "owner" && (await readPack(projectId))?.narration_is_ai) {
      return { ok: false, error: "Only the owner can untick this (it changes altered content to No)." };
    }
    patch.narration_is_ai = p.narrationIsAi === true;
  }
  await upsertPack(projectId, patch, member.id);
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: undefined, message: "Saved." };
}

export async function saveTitles(member: Member, projectId: string, input: { titles: { slot: Slot; title: string }[]; preferred: Slot | null; why: string }): Promise<Ok | Fail> {
  const now = new Date().toISOString();
  const rows = SLOTS.map((slot) => {
    const t = input.titles.find((x) => x.slot === slot)?.title ?? "";
    return { project_id: projectId, slot, title: cleanText(t, 100).replace(/\s+/g, " "), preferred: input.preferred === slot, why: input.preferred === slot ? cleanText(input.why, 300) : "", updated_at: now };
  });
  const { error } = await studioDb().from("project_titles").upsert(rows, { onConflict: "project_id,slot" });
  if (error) throw new Error("Could not save the titles");
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: undefined, message: "Titles saved." };
}

export async function renamePackChapter(member: Member, projectId: string, chapterId: string, title: string): Promise<Ok | Fail> {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t || t.length > CHAPTER_TITLE_MAX) return { ok: false, error: `Give the chapter a title of up to ${CHAPTER_TITLE_MAX} characters.` };
  const r = await renameChapter(member, projectId, chapterId, t);
  if (!r.ok) return r;
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: undefined, message: "Chapter title saved." };
}

/** "Re-read from timings": stores the chapter times again from the current sentence timings. */
export async function rereadChapters(member: Member, projectId: string): Promise<Ok | Fail> {
  const [vo, align] = await Promise.all([getCurrentVoiceover(projectId), getAlignment(projectId)]);
  if (!vo || !align || align.voiceover_id !== vo.id) return { ok: false, error: "Mark chapter starts in Script → Timings first." };
  const chapters = await getChapters(projectId);
  if (!chapters.length) return { ok: false, error: "Mark chapter starts in Script → Timings first." };
  await writeChapters(projectId, chapters, effectiveSentences(align.sentences, align.overrides));
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: undefined, message: "Chapter times read again from the voice." };
}

export async function setTicks(member: Member, projectId: string, which: "spelling" | "readable", on: boolean): Promise<Ok | Fail> {
  await upsertPack(projectId, which === "spelling" ? { spelling_ticked_by: on ? member.id : null } : { readable_ticked_by: on ? member.id : null }, member.id);
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: undefined };
}

/** Owner only (checked by the caller and again here): the Tamil channels' "Yes if narration is AI" answer. */
export async function setAltered(member: Member, projectId: string, value: boolean | null, reason: string): Promise<Ok | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can change this." };
  const project = await getProject(projectId);
  const channel = project ? await getChannelById(project.channel_id) : null;
  if (!channel) return { ok: false, error: "That video is not here." };
  if (channel.altered_content !== "if_ai_narration") return { ok: false, error: "This channel always declares altered or synthetic content." };
  await upsertPack(projectId, { altered_content: value, altered_reason: value === null ? "" : cleanText(reason, 300) }, member.id);
  await addActivity(projectId, member.id, `${actorOf(member).name} set altered or synthetic content to ${value === null ? "automatic" : value ? "Yes" : "No"}.`);
  return { ok: true, data: undefined, message: "Saved." };
}

// ---------------------------------------------------------------- thumbnails

export function thumbPathOk(projectId: string, path: string): boolean {
  return new RegExp(`^projects/${projectId}/thumbnail/[0-9a-f-]{36}\\.(jpg|png)$`).test(path);
}

/** "1234-5678/300000" → 300000 (the whole file's size from a ranged answer). */
function totalFromRange(h: string | null): number | null {
  const m = /\/(\d+)\s*$/.exec(h ?? "");
  return m ? Number(m[1]) : null;
}

/**
 * Reads the real width, height and byte size from the stored file (no decoding on Vercel). The browser's numbers are
 * never trusted (rule 13): the size comes from the ranged answer's Content-Range total, or Content-Length on a 200.
 */
async function serverSize(path: string): Promise<{ width: number; height: number; format: ImageFormat; bytes: number | null } | null> {
  try {
    const s = await studioDb().bucket().createSignedUrl(path, 120);
    if (s.error || !s.data) return null;
    const head = await fetch(s.data.signedUrl, { headers: { Range: "bytes=0-65535" }, cache: "no-store" });
    if (!head.ok) return null;
    const buf = new Uint8Array(await head.arrayBuffer());
    const lenHeader = Number(head.headers.get("content-length"));
    const bytes = head.status === 206 ? totalFromRange(head.headers.get("content-range")) : Number.isFinite(lenHeader) && lenHeader > 0 ? lenHeader : buf.length;
    const found = readImageSize(buf.slice(0, THUMB_MAX_BYTES + 1));
    if (found) return { ...found, bytes };
    if (buf.length < 65536 || head.status === 200) return null;
    if (bytes !== null && bytes > THUMB_MAX_BYTES) return null;
    const all = await fetch(s.data.signedUrl, { cache: "no-store" });
    if (!all.ok) return null;
    const whole = new Uint8Array(await all.arrayBuffer());
    const f2 = readImageSize(whole);
    return f2 ? { ...f2, bytes: whole.length } : null;
  } catch {
    return null;
  }
}

export const SIZE_NOT_READ = "Size not read yet — try again";

export async function addThumbnail(
  member: Member,
  projectId: string,
  input: { slot: Slot; path: string; bytes: number; fileName: string; madeWith: MadeWith; width: number; height: number },
): Promise<Ok<{ jobId: string | null; problem: string | null }> | Fail> {
  const ext = thumbExt(input.fileName);
  if (!ext || !thumbPathOk(projectId, input.path) || !input.path.endsWith(`.${ext}`)) return { ok: false, error: "Upload the file again." };
  const real = await serverSize(input.path);
  // The real byte size from storage wins; a file over YouTube's 2 MB limit is deleted at once.
  if (real?.bytes != null && real.bytes > THUMB_MAX_BYTES) {
    await deleteStoredFiles([input.path]);
    return { ok: false, error: `Too big for YouTube (${(real.bytes / (1024 * 1024)).toFixed(1)} MB). Save it as JPG and upload again.` };
  }
  const bytes = real?.bytes ?? null;
  await registerFile({ path: input.path, kind: "thumbnail", retention: "working", projectId, bytes: bytes ?? 0, contentType: ext === "png" ? "image/png" : "image/jpeg", userId: member.id });
  // Rule 13: never trust the browser's width and height. Without the server's reading the thumbnail is not OK.
  const facts = real
    ? { width: real.width, height: real.height, bytes, format: real.format }
    : { width: null, height: null, bytes, format: (ext === "png" ? "png" : "jpeg") as ImageFormat };
  const problem = real ? thumbProblem(facts) : SIZE_NOT_READ;
  const db = studioDb();
  const { data: old } = await db.from("thumbnails").select("id, path, preview_path, words_on_image").eq("project_id", projectId).eq("slot", input.slot).maybeSingle();
  const prev = old as { id: string; path: string | null; preview_path: string | null; words_on_image: string } | null;
  const row = {
    project_id: projectId,
    slot: input.slot,
    path: input.path,
    preview_path: null,
    width: facts.width,
    height: facts.height,
    bytes: facts.bytes,
    format: facts.format,
    phash: null,
    words_on_image: prev?.words_on_image ?? "",
    made_with: input.madeWith in MADE_WITH ? input.madeWith : "other",
    ok: problem === null,
    problem,
    job_id: null,
    checked_at: null,
    created_by: member.id,
    updated_at: new Date().toISOString(),
  };
  const { data: saved, error } = await db.from("thumbnails").upsert(row, { onConflict: "project_id,slot" }).select("id").single();
  if (error || !saved) throw new Error("Could not save the thumbnail");
  const id = (saved as { id: string }).id;
  if (prev && prev.path !== input.path) await deleteStoredFiles([prev.path, prev.preview_path]);
  let jobId: string | null = null;
  if (problem === null) {
    const r = await startJob({ type: "thumb.check", projectId, title: `Checking thumbnail ${input.slot}`, input: { thumbnail_id: id, ext }, files: { thumb: input.path }, actor: actorOf(member) });
    if (r.ok) {
      jobId = r.jobId;
      await db.from("thumbnails").update({ job_id: r.jobId }).eq("id", id);
    }
  }
  await addActivity(projectId, member.id, `${actorOf(member).name} uploaded thumbnail ${input.slot}${problem ? ` (${problem})` : ""}.`);
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: { jobId, problem }, message: problem ?? `Thumbnail ${input.slot} added.` };
}

export async function updateThumbnail(member: Member, projectId: string, slot: Slot, p: { words?: string; madeWith?: MadeWith }): Promise<Ok | Fail> {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (p.words !== undefined) patch.words_on_image = cleanText(p.words, 200).replace(/\s+/g, " ");
  if (p.madeWith !== undefined) {
    if (!(p.madeWith in MADE_WITH)) return { ok: false, error: "Pick ChatGPT, Gemini or Other." };
    patch.made_with = p.madeWith;
  }
  const { data, error } = await studioDb().from("thumbnails").update(patch).eq("project_id", projectId).eq("slot", slot).select("id");
  if (error) throw new Error("Could not save the thumbnail");
  if (!(data ?? []).length) return { ok: false, error: "Upload the thumbnail first." };
  void member;
  return { ok: true, data: undefined, message: "Saved." };
}

export async function removeThumbnail(member: Member, projectId: string, slot: Slot): Promise<Ok | Fail> {
  const db = studioDb();
  const { data } = await db.from("thumbnails").select("id, path, preview_path").eq("project_id", projectId).eq("slot", slot).maybeSingle();
  const row = data as { id: string; path: string | null; preview_path: string | null } | null;
  if (!row) return { ok: true, data: undefined };
  await deleteStoredFiles([row.path, row.preview_path]);
  await db.from("thumbnails").delete().eq("id", row.id);
  await addActivity(projectId, member.id, `${actorOf(member).name} removed thumbnail ${slot}.`);
  await syncPack(projectId, actorOf(member));
  return { ok: true, data: undefined, message: `Thumbnail ${slot} removed.` };
}

/** thumb.check finished: the worker's real numbers win; the picture hash and the 246-px preview are stored. */
export async function onThumbCheckComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const id = String(job.input?.thumbnail_id ?? result.thumbnail_id ?? "");
  if (!id) return;
  const db = studioDb();
  const { data } = await db.from("thumbnails").select("id, project_id, job_id").eq("id", id).maybeSingle();
  const row = data as { id: string; project_id: string; job_id: string | null } | null;
  if (!row || row.job_id !== job.id) return;
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
  const fmt = ["jpeg", "png", "webp", "gif"].includes(String(result.format)) ? (String(result.format) as ImageFormat) : "other";
  const facts = { width: n(result.width), height: n(result.height), bytes: n(result.bytes), format: fmt };
  const problem = thumbProblem(facts);
  const phash = typeof result.phash === "string" && /^[0-9a-f]{16}$/.test(result.phash) ? result.phash : null;
  const preview = typeof result.preview_path === "string" && result.preview_path.startsWith(`projects/${row.project_id}/`) ? result.preview_path : null;
  await db
    .from("thumbnails")
    .update({ ...facts, phash, preview_path: preview, ok: problem === null, problem, checked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id);
  await syncPack(row.project_id, null);
}

export const CHECK_NOT_FINISHED = "The check did not finish — upload it again.";

/** thumb.check failed for good: the thumbnail is not OK until it is checked (step 8 goes back to To do). */
export async function onThumbCheckFailed(job: JobRow): Promise<void> {
  const id = String(job.input?.thumbnail_id ?? "");
  if (!id) return;
  const db = studioDb();
  const { data } = await db.from("thumbnails").select("id, project_id, job_id").eq("id", id).maybeSingle();
  const row = data as { id: string; project_id: string; job_id: string | null } | null;
  if (!row || row.job_id !== job.id) return;
  await db.from("thumbnails").update({ ok: false, problem: CHECK_NOT_FINISHED, updated_at: new Date().toISOString() }).eq("id", id);
  await syncPack(row.project_id, null);
}

// ---------------------------------------------------------------- Claude suggestions (Claude meter, cost first)

async function channelInput(channel: Channel): Promise<Record<string, unknown>> {
  return {
    name: channel.name,
    script_rules: channel.script_rules,
    title_pattern: channel.title_pattern,
    title_max_chars: channel.title_max_chars,
    title_must_include: channel.title_must_include,
    chapter_rules: channel.chapter_rules,
    min_length_seconds: channel.min_length_seconds,
    target_min_seconds: channel.target_min_seconds,
    target_max_seconds: channel.target_max_seconds,
    min_words: channel.min_words,
    words_per_minute: channel.words_per_minute,
    brand_terms: channel.brand_terms,
  };
}

async function competitorTitles(projectId: string): Promise<{ id: string; title: string; channel: string }[]> {
  const db = studioDb();
  const { data: sessions } = await db.from("research_sessions").select("id").eq("project_id", projectId);
  const ids = ((sessions ?? []) as { id: string }[]).map((s) => s.id);
  if (!ids.length) return [];
  const { data } = await db.from("competitor_videos").select("youtube_video_id, title, channel_title").in("session_id", ids).limit(25);
  return ((data ?? []) as { youtube_video_id: string; title: string; channel_title: string }[]).map((v) => ({ id: v.youtube_video_id, title: v.title, channel: v.channel_title }));
}

async function startClaude(member: Member, projectId: string, type: "llm.titles" | "llm.description_bits", title: string, input: Record<string, unknown>): Promise<Ok<{ jobId: string }> | Fail> {
  if (!(await claudeConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE, reason: "not_connected" };
  const maxTokens = CLAUDE_MAX_TOKENS[type];
  const quote = await quoteClaude(type, { promptChars: JSON.stringify(input).length + 6000, maxTokens });
  if (!quote.ok) return { ok: false, error: quote.message, reason: "cap_reached" };
  const s = await getSettings();
  const r = await startJob({
    type,
    projectId,
    title,
    input: {
      ...input,
      model: quote.prices.model,
      prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
      usd_inr_rate: s.usd_inr_rate,
      max_tokens: maxTokens,
    },
    keys: ["anthropic_api_key"],
    spend: quote.spend,
    actor: actorOf(member),
  });
  if (!r.ok) return { ok: false, error: r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message, reason: r.reason === "not_connected" || r.reason === "cap_reached" ? r.reason : undefined };
  return { ok: true, data: { jobId: r.jobId }, message: quote.line };
}

/** "Suggest 3 with Claude": fills empty title boxes only, unless "replace all" is ticked. */
export async function suggestTitles(member: Member, projectId: string, replaceAll: boolean): Promise<Ok<{ jobId: string }> | Fail> {
  const project = await getProject(projectId);
  const channel = project ? await getChannelById(project.channel_id) : null;
  if (!project || !channel) return { ok: false, error: "That video is not here." };
  const pack = await readPack(projectId);
  if (await isRunning(pack?.titles_job_id ?? null)) return { ok: false, error: "Claude is already writing titles." };
  const { script, title } = await scriptFor(projectId);
  const current = (await readTitles(projectId)).map((t) => t.title).filter(Boolean);
  const r = await startClaude(member, projectId, "llm.titles", `Titles — ${project.title}`.slice(0, 200), {
    for: "upload_pack",
    project_id: projectId,
    replace_all: replaceAll,
    channel: await channelInput(channel),
    title,
    script,
    results: await competitorTitles(projectId),
    current,
    must_include: pack?.title_must_include ?? [],
  });
  if (r.ok) await upsertPack(projectId, { titles_job_id: r.data.jobId }, member.id);
  return r;
}

const WANTS = ["hook", "tags", "pinned"] as const;
export type Want = (typeof WANTS)[number];

/**
 * "Suggest with Claude" for the hook, the tags or the pinned comment (one call writes all three; only `want` is used).
 * The automatic video (Phase A6) asks for every piece it still needs in that one call.
 */
export async function suggestBits(member: Member, projectId: string, wantIn: Want | Want[]): Promise<Ok<{ jobId: string }> | Fail> {
  const want = [...new Set(Array.isArray(wantIn) ? wantIn : [wantIn])];
  if (!want.length || !want.every((w) => WANTS.includes(w))) return { ok: false, error: "Pick what to suggest." };
  const project = await getProject(projectId);
  const channel = project ? await getChannelById(project.channel_id) : null;
  if (!project || !channel) return { ok: false, error: "That video is not here." };
  const pack = await readPack(projectId);
  if (await isRunning(pack?.suggest_job_id ?? null)) return { ok: false, error: "Claude is already writing suggestions." };
  const { script } = await scriptFor(projectId);
  const titles = await readTitles(projectId);
  const chapters = await packChapters(projectId).catch(() => null);
  const r = await startClaude(member, projectId, "llm.description_bits", `Description pieces — ${project.title}`.slice(0, 200), {
    project_id: projectId,
    want,
    channel: await channelInput(channel),
    title: (titles.find((t) => t.preferred) ?? titles[0])?.title || project.title,
    script,
    chapters: (chapters?.chapters ?? []).map((c) => c.title),
    default_tags: channel.default_tags ?? [],
    language: channel.language,
  });
  if (r.ok) await upsertPack(projectId, { suggest_job_id: r.data.jobId }, member.id);
  return r;
}

async function isRunning(jobId: string | null): Promise<boolean> {
  if (!jobId) return false;
  const j = await loadJob(jobId).catch(() => null);
  return Boolean(j && isActive(j.status));
}

/** llm.titles finished: the pack's own runs fill the three boxes; Research runs go to Research as before. */
export async function onTitlesJobComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  if (job.input?.for !== "upload_pack") return onResearchJobComplete(job, result);
  const projectId = String(job.input?.project_id ?? job.project_id ?? "");
  if (!projectId) return;
  const replaceAll = job.input?.replace_all === true;
  const got = Array.isArray(result.titles) ? (result.titles as { slot: Slot; title: string }[]) : [];
  const current = await readTitles(projectId);
  const titles = SLOTS.map((slot) => {
    const old = current.find((t) => t.slot === slot)?.title ?? "";
    const fresh = got.find((t) => t.slot === slot)?.title ?? "";
    return { slot, title: replaceAll || !old.trim() ? fresh || old : old };
  });
  const hadPreferred = current.find((t) => t.preferred)?.slot ?? null;
  const preferredIn = ["A", "B", "C"].includes(String(result.preferred)) ? (String(result.preferred) as Slot) : null;
  const preferred = replaceAll || !hadPreferred ? (preferredIn ?? hadPreferred) : hadPreferred;
  const why = preferred && preferred !== hadPreferred ? String(result.why ?? "").slice(0, 300) : (current.find((t) => t.preferred)?.why ?? "");
  const now = new Date().toISOString();
  await studioDb()
    .from("project_titles")
    .upsert(SLOTS.map((slot) => ({ project_id: projectId, slot, title: (titles.find((t) => t.slot === slot)?.title ?? "").slice(0, 100), preferred: preferred === slot, why: preferred === slot ? why : "", updated_at: now })), { onConflict: "project_id,slot" });
  await syncPack(projectId, null);
}

/** llm.description_bits finished: writes only the piece that was asked for (tags are added to the ones there). */
export async function onBitsComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const projectId = String(job.input?.project_id ?? job.project_id ?? "");
  if (!projectId) return;
  const want = arr(job.input?.want);
  const pack = await readPack(projectId);
  if (pack && pack.suggest_job_id !== job.id) return;
  const patch: Partial<PackRow> = {};
  if (want.includes("hook") && typeof result.hook === "string") patch.hook = cleanText(result.hook, 400);
  if (want.includes("pinned") && typeof result.pinned_comment === "string") patch.pinned_comment = cleanText(result.pinned_comment, 10000);
  if (want.includes("tags")) patch.tags = cleanTags([...(pack?.tags ?? []), ...arr(result.tags)]).slice(0, 12);
  await upsertPack(projectId, patch, job.created_by ?? null);
  await syncPack(projectId, null);
}

// ---------------------------------------------------------------- studio thumbnails (Phase A6, automatic video)

export type ThumbVariant = { slot: Slot; words: string };

/** Up to 3 of the video's own real photos for the thumbnails, best first, with their files still kept. */
async function thumbPhotos(projectId: string): Promise<string[]> {
  const credits = await projectCredits(projectId).catch(() => []);
  const first = new Map(credits.map((c) => [c.assetId, c.firstScene]));
  if (!first.size) return [];
  const { data } = await studioDb().from("assets").select("id, kind, source, path, width, sharpness, gate").in("id", [...first.keys()]);
  const rows = (data ?? []) as { id: string; kind: string; source: string; path: string | null; width: number | null; sharpness: number | null; gate: string }[];
  const alive: PhotoChoice[] = [];
  for (const r of rows) {
    if (!r.path || fileGone(await fileState(r.path))) continue;
    alive.push({ assetId: r.id, path: r.path, firstScene: first.get(r.id) ?? 0, width: r.width == null ? null : Number(r.width), sharpness: r.sharpness == null ? null : Number(r.sharpness), gate: r.gate, kind: r.kind, source: r.source });
  }
  return bestPhotos(alive).map((p) => p.path);
}

/**
 * The automatic video draws thumbnails A/B/C (thumb.make, free). A slot that holds a person's own upload is left
 * alone — uploads always win. Returns the job, or null when every slot already has a person's thumbnail.
 */
export async function startThumbMake(member: Member, projectId: string, variants: ThumbVariant[]): Promise<Ok<{ jobId: string | null; slots: Slot[] }> | Fail> {
  const project = await getProject(projectId);
  if (!project) return { ok: false, error: "That video is not here." };
  const rows = await readThumbs(projectId);
  const slots: Slot[] = [];
  for (const slot of SLOTS) {
    const r = rows.find((t) => t.slot === slot);
    const ownUpload = r && r.path && !isStudioThumb(r) && !fileGone(await fileState(r.path));
    if (!ownUpload) slots.push(slot);
  }
  const wanted = variants.filter((v) => slots.includes(v.slot) && v.words.trim());
  if (!wanted.length) return { ok: true, data: { jobId: null, slots: [] } };
  const photos = await thumbPhotos(projectId);
  const files = Object.fromEntries(photos.map((p, i) => [`photo_${i + 1}`, p]));
  const r = await startJob({
    type: "thumb.make",
    projectId,
    title: `Drawing thumbnails — ${project.title}`.slice(0, 200),
    input: { look: project.look ?? "doodle", variants: wanted.map((v) => ({ slot: v.slot, words: v.words.slice(0, 80) })) },
    files,
    actor: actorOf(member),
  });
  if (!r.ok) return { ok: false, error: r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message };
  return { ok: true, data: { jobId: r.jobId, slots: wanted.map((v) => v.slot) }, message: `Drawing ${wanted.length} thumbnail${wanted.length === 1 ? "" : "s"} from ${photos.length} of the video's photos.` };
}

/**
 * thumb.make finished: each drawn picture becomes that slot's thumbnail ("Made by the studio": made_with "other", no
 * person as maker), unless a person uploaded one there meanwhile. Then the usual thumb.check runs on it. Safe to call
 * again (a lost callback is caught up by the automatic run).
 */
export async function onThumbMakeComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const projectId = job.project_id;
  if (!projectId) return;
  const got = Array.isArray(result.thumbnails) ? (result.thumbnails as Record<string, unknown>[]) : [];
  const db = studioDb();
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
  let saved = 0;
  for (const t of got) {
    const slot = String(t.slot) as Slot;
    const path = typeof t.path === "string" ? t.path : "";
    if (!SLOTS.includes(slot) || !thumbPathOk(projectId, path)) continue;
    const { data: old } = await db.from("thumbnails").select("id, path, preview_path, made_with, created_by").eq("project_id", projectId).eq("slot", slot).maybeSingle();
    const prev = old as { id: string; path: string | null; preview_path: string | null; made_with: string; created_by: string | null } | null;
    if (prev?.path === path) continue; // already saved
    if (prev && prev.path && !isStudioThumb(prev) && !fileGone(await fileState(prev.path))) continue; // a person's upload wins
    const fmt = String(t.format) === "png" ? "png" : "jpeg";
    const facts = { width: n(t.width), height: n(t.height), bytes: n(t.bytes), format: fmt as ImageFormat };
    const problem = thumbProblem(facts);
    const { data: row, error } = await db
      .from("thumbnails")
      .upsert(
        {
          project_id: projectId,
          slot,
          path,
          preview_path: null,
          ...facts,
          phash: null,
          words_on_image: cleanText(t.words, 200).replace(/\s+/g, " "),
          made_with: "other",
          ok: problem === null,
          problem,
          job_id: null,
          checked_at: null,
          created_by: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "project_id,slot" },
      )
      .select("id")
      .single();
    if (error || !row) continue;
    saved++;
    if (prev && prev.path !== path) await deleteStoredFiles([prev.path, prev.preview_path]);
    const id = (row as { id: string }).id;
    if (problem === null) {
      const c = await startJob({ type: "thumb.check", projectId, title: `Checking thumbnail ${slot}`, input: { thumbnail_id: id, ext: fmt === "png" ? "png" : "jpg" }, files: { thumb: path }, actor: job.created_by ? { id: job.created_by, name: "The studio" } : null });
      if (c.ok) await db.from("thumbnails").update({ job_id: c.jobId }).eq("id", id);
    }
  }
  if (saved) await addActivity(projectId, null, `The studio drew ${saved} thumbnail${saved === 1 ? "" : "s"} from the video's real photos (made by the studio, no AI picture). Upload your own to replace ${saved === 1 ? "it" : "them"}.`);
  await syncPack(projectId, null);
}

/**
 * The automatic video ticks "I checked the spelling" and "Readable at small size" for the owner who started it:
 * the words on a studio thumbnail are cut from titles that passed the title checks (US spelling, content rules) and
 * are drawn at least 64 px tall at 1280 wide. Recorded as "Passed the automatic check".
 */
export async function autoTickThumbs(member: Member, projectId: string): Promise<void> {
  const pack = await readPack(projectId);
  if (pack?.spelling_ticked_by && pack.readable_ticked_by) return;
  await upsertPack(projectId, { spelling_ticked_by: pack?.spelling_ticked_by ?? member.id, readable_ticked_by: pack?.readable_ticked_by ?? member.id }, member.id);
  await addActivity(projectId, member.id, `${actorOf(member).name}'s automatic video ticked the thumbnail spelling and small-size checks. Passed the automatic check.`);
  await syncPack(projectId, actorOf(member));
}
