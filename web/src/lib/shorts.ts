import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { startJob, loadJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { jobFolder, pathInFolder, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { jobTypeDef } from "@/lib/job-types";
import { isStudioPath } from "@/lib/media-paths";
import type { Member } from "@/lib/members";
import { getProject } from "@/lib/projects";
import { getSettings } from "@/lib/settings";
import { getChannelById } from "@/lib/channels";
import { effectiveSentences } from "@/lib/timings-core";
import { fileGone, fileState, getAlignment, getChapters, signedUrlFor } from "@/lib/voiceovers";
import { captionFixesOf, listCaptionStyles } from "@/lib/captions";
import { readOptions, toStored, type CaptionStyleConfig } from "@/lib/captions-core";
import { fixedWords } from "@/lib/editor-core";
import { listScenes } from "@/lib/scenes";
import { RENDER_COLUMNS, deleteCountdown, type RenderRow } from "@/lib/render-core";
import { checkContent } from "@/lib/content-check";
import { claudeMeter, quoteClaude } from "@/lib/claude-money";
import { CLAUDE_MAX_TOKENS, estimateClaudeInr } from "@/lib/claude-core";
import { claudeConnected } from "@/lib/research";
import {
  DEFAULT_COUNT,
  DEFAULT_STYLE_SLUG,
  MAX_COUNT,
  MAX_PICKED,
  endPoints,
  lengthState,
  linesFor,
  readLook,
  sentencesFromWords,
  shortTitle,
  snapWindow,
  startPoints,
  type LookOptions,
  type MomentStatus,
  type Pause,
  type ShortWord,
  type SourceSentence,
} from "@/lib/shorts-core";

/** Shorts cutter (Phase 14): sources, moments, the Look, making the Shorts and the zip. Callers check login. */

type Fail = { ok: false; error: string; reason?: "not_connected" | "cap_reached" };
type Ok<T = undefined> = { ok: true; message?: string; data?: T };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOT_HERE: Fail = { ok: false, error: "Those Shorts are not here any more." };
const EXPIRED = "This video was deleted by the 10-day cleanup. Rebuild it to cut Shorts.";
const LOOKS = ["doodle", "cards", "maps", "painted", "recording"] as const;
type SourceLook = (typeof LOOKS)[number];

export type SourceScene = { t0: number; t1: number; spec?: Record<string, unknown> };

export type SourceRow = {
  id: string;
  project_id: string | null;
  render_id: string | null;
  text_edit_export_id: string | null;
  title: string;
  video_path: string | null;
  duration_seconds: number | null;
  look: SourceLook;
  channel_name: string;
  has_burned_captions: boolean;
  sentences: SourceSentence[];
  pauses: Pause[];
  words: (ShortWord & { new_cue?: boolean })[];
  scenes: SourceScene[];
  options: Record<string, unknown>;
  find_status: "new" | "finding" | "found" | "failed";
  find_job_id: string | null;
  pick_job_id: string | null;
  zip_path: string | null;
  zip_job_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
const SOURCE_LIST_COLUMNS =
  "id, project_id, render_id, text_edit_export_id, title, video_path, duration_seconds, look, channel_name, has_burned_captions, options, find_status, find_job_id, pick_job_id, zip_path, zip_job_id, created_by, created_at, updated_at";
const SOURCE_COLUMNS = `${SOURCE_LIST_COLUMNS}, sentences, pauses, words, scenes`;

export type ShortRow = {
  id: string;
  source_id: string;
  rank: number;
  t0: number;
  t1: number;
  score: number;
  reason: string;
  first_line: string;
  last_line: string;
  picked_by: "auto" | "claude" | "manual";
  title: string;
  framing: "fit" | "fill";
  focus: number;
  follow_action: boolean;
  caption_style_id: string | null;
  caption_options: Record<string, unknown>;
  show_channel_name: boolean;
  selected: boolean;
  status: MomentStatus;
  video_path: string | null;
  duration_seconds: number | null;
  lufs: number | null;
  true_peak_db: number | null;
  auto_checks: { key: string; ok: boolean; line: string }[];
  job_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
const SHORT_COLUMNS =
  "id, source_id, rank, t0, t1, score, reason, first_line, last_line, picked_by, title, framing, focus, follow_action, caption_style_id, caption_options, show_channel_name, selected, status, video_path, duration_seconds, lufs, true_peak_db, auto_checks, job_id, created_by, created_at, updated_at";

function actorOf(m: Pick<Member, "id" | "display_name" | "email">) {
  return { id: m.id, name: m.display_name || m.email };
}

function ownPath(job: JobRow, path: unknown): string | null {
  const def = jobTypeDef(job.type);
  if (typeof path !== "string" || !def || !isStudioPath(path)) return null;
  return pathInFolder(path, jobFolder(job, def)) ? path : null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const now = () => new Date().toISOString();

async function jobViewOf(id: string | null): Promise<JobView | null> {
  if (!id) return null;
  const j = await loadJob(id).catch(() => null);
  return j ? toView(j) : null;
}

const running = (j: Pick<JobRow, "status"> | Pick<JobView, "status"> | null) => Boolean(j && (j.status === "queued" || j.status === "running"));

// ---------------------------------------------------------------- reads

export async function getSource(id: string): Promise<SourceRow | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await studioDb().from("short_sources").select(SOURCE_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the Shorts");
  return (data as SourceRow | null) ?? null;
}

export async function listShorts(sourceId: string): Promise<ShortRow[]> {
  const { data, error } = await studioDb().from("shorts").select(SHORT_COLUMNS).eq("source_id", sourceId).order("rank", { ascending: true });
  if (error) throw new Error("Could not read the Shorts");
  return ((data ?? []) as ShortRow[]).map((r) => ({ ...r, t0: Number(r.t0), t1: Number(r.t1), focus: Number(r.focus) }));
}

async function getShort(id: string): Promise<ShortRow | null> {
  if (!UUID.test(id)) return null;
  const { data } = await studioDb().from("shorts").select(SHORT_COLUMNS).eq("id", id).maybeSingle();
  const r = data as ShortRow | null;
  return r ? { ...r, t0: Number(r.t0), t1: Number(r.t1), focus: Number(r.focus) } : null;
}

async function patchSource(id: string, patch: Record<string, unknown>): Promise<void> {
  await studioDb().from("short_sources").update({ ...patch, updated_at: now() }).eq("id", id);
}

async function patchShort(id: string, patch: Record<string, unknown>): Promise<void> {
  await studioDb().from("shorts").update({ ...patch, updated_at: now() }).eq("id", id);
}

// ---------------------------------------------------------------- the source picker (/shorts)

export type SourceCard = { kind: "render" | "export"; id: string; title: string; seconds: number | null; countdown: string | null; sub: string; projectId: string | null };

/** Finished videos that still exist: built projects' full videos and Edit-by-text exports (newest first). */
export async function listSourceCards(): Promise<SourceCard[]> {
  const db = studioDb();
  const out: SourceCard[] = [];
  const renders = await db.from("renders").select(RENDER_COLUMNS).eq("kind", "full").eq("status", "ready").order("created_at", { ascending: false }).limit(40);
  if (renders.error) throw new Error("Could not read the videos");
  const seen = new Set<string>();
  for (const r of (renders.data ?? []) as RenderRow[]) {
    if (seen.has(r.project_id) || !r.video_path) continue;
    seen.add(r.project_id);
    const f = await fileState(r.video_path);
    if (fileGone(f)) continue;
    const p = await getProject(r.project_id);
    if (!p || p.archived_at) continue;
    out.push({ kind: "render", id: r.id, title: p.title, seconds: num(Number(r.duration_video)), countdown: deleteCountdown(f?.expires_at), sub: "Built video", projectId: p.id });
  }
  const exports = await db.from("text_edit_exports").select("id, edit_id, video_path, duration_seconds, created_at").eq("status", "ready").order("created_at", { ascending: false }).limit(30);
  for (const x of (exports.data ?? []) as { id: string; edit_id: string; video_path: string | null; duration_seconds: number | null }[]) {
    if (!x.video_path) continue;
    const f = await fileState(x.video_path);
    if (fileGone(f)) continue;
    const e = await db.from("text_edits").select("name, project_id").eq("id", x.edit_id).maybeSingle();
    const edit = e.data as { name: string; project_id: string | null } | null;
    if (!edit) continue;
    out.push({ kind: "export", id: x.id, title: edit.name || "Edited recording", seconds: num(Number(x.duration_seconds)), countdown: deleteCountdown(f?.expires_at), sub: "Edit by text", projectId: edit.project_id });
  }
  return out;
}

async function existingSource(col: "render_id" | "text_edit_export_id", id: string): Promise<string | null> {
  const { data } = await studioDb().from("short_sources").select("id").eq(col, id).limit(1);
  return ((data ?? []) as { id: string }[])[0]?.id ?? null;
}

/** A project's newest full video as a Shorts source (Build tab → Cut Shorts). */
export async function openFromProject(member: Member, projectId: string): Promise<Ok<{ sourceId: string }> | Fail> {
  if (!UUID.test(projectId)) return { ok: false, error: "That video is not here." };
  const { data } = await studioDb().from("renders").select(RENDER_COLUMNS).eq("project_id", projectId).eq("kind", "full").eq("status", "ready").order("created_at", { ascending: false }).limit(1);
  const render = ((data ?? []) as RenderRow[])[0];
  if (!render) return { ok: false, error: "Build the full video first." };
  return openFromRender(member, render.id);
}

export async function openFromRender(member: Member, renderId: string): Promise<Ok<{ sourceId: string }> | Fail> {
  if (!UUID.test(renderId)) return { ok: false, error: "That video is not here." };
  const db = studioDb();
  const { data } = await db.from("renders").select(RENDER_COLUMNS).eq("id", renderId).maybeSingle();
  const render = data as RenderRow | null;
  if (!render || render.kind !== "full" || render.status !== "ready") return { ok: false, error: "That video is not here." };
  const project = await getProject(render.project_id);
  if (!project || project.archived_at) return { ok: false, error: "That video is not here, or it is archived." };
  const found = await existingSource("render_id", render.id);
  if (found) return { ok: true, data: { sourceId: found } };
  if (!render.video_path || fileGone(await fileState(render.video_path))) return { ok: false, error: EXPIRED };
  const align = await getAlignment(project.id);
  if (!align) return { ok: false, error: "Check the voiceover first." };
  const chapters = await getChapters(project.id);
  const chapterStarts = new Set(chapters.map((c) => c.sentence_index));
  const eff = effectiveSentences(align.sentences, align.overrides);
  // The spoken span of each sentence (its first word's start to its last word's end), not the edit's back-to-back
  // sentence times: the free scorer looks for the pauses between sentences.
  const spoken = (s: (typeof eff)[number], k: number) => {
    const w = s.words ?? [];
    const raw = align.sentences[k];
    return w.length ? { t0: Number(w[0]![1]), t1: Number(w[w.length - 1]![2]) } : { t0: Number(raw?.t0 ?? s.t0), t1: Number(raw?.t1 ?? s.t1) };
  };
  const sentences: SourceSentence[] = eff
    .map((s, k) => ({ s, k, span: spoken(s, k) }))
    .filter(({ s, span }) => span.t1 > span.t0 && s.text.trim())
    .map(({ s, k, span }) => ({ text: s.text.trim().slice(0, 600), t0: span.t0, t1: span.t1, ...(chapterStarts.has(s.i ?? k) && (s.i ?? k) > 0 ? { chapter_start: true } : {}) }));
  if (!sentences.length) return { ok: false, error: "The voiceover has no timed sentences yet. Check it again on the Voice tab." };
  const rawWords = eff.flatMap((x) => (x.words ?? []).map(([w, a, b]) => ({ w: String(w), s: Number(a) || 0, e: Number(b) || 0 })));
  const fixes = await captionFixesOf(project.id);
  const words = fixedWords(rawWords, fixes).map((w) => ({ w: w.w, s: w.s, e: w.e, ...(w.newCue ? { new_cue: true } : {}) }));
  let scenes: SourceScene[] = [];
  if (render.plan_id) {
    scenes = (await listScenes(render.plan_id).catch(() => [])).map((s) => ({ t0: Number(s.t0), t1: Number(s.t1), spec: (s.spec ?? {}) as Record<string, unknown> }));
  }
  const caps = await db.from("projects").select("burn_captions").eq("id", project.id).maybeSingle();
  const channel = await getChannelById(project.channel_id);
  const look: SourceLook = (LOOKS as readonly string[]).includes(render.look) ? (render.look as SourceLook) : "doodle";
  const ins = await db
    .from("short_sources")
    .insert({
      project_id: project.id,
      render_id: render.id,
      title: project.title.slice(0, 200),
      video_path: render.video_path,
      duration_seconds: Number(render.duration_video) || Number(align.duration_seconds) || null,
      look,
      channel_name: (channel?.name ?? "").slice(0, 100),
      has_burned_captions: Boolean((caps.data as { burn_captions?: boolean } | null)?.burn_captions),
      sentences,
      pauses: (align.pauses ?? []).map(([a, b]) => [Number(a), Number(b)]),
      words,
      scenes,
      created_by: member.id,
    })
    .select("id")
    .single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not open the video for Shorts. Try again." };
  return { ok: true, data: { sourceId: (ins.data as { id: string }).id } };
}

/** An Edit-by-text export as a Shorts source (its words and pauses are on the export's own timeline). */
export async function openFromExport(member: Member, exportId: string): Promise<Ok<{ sourceId: string }> | Fail> {
  if (!UUID.test(exportId)) return { ok: false, error: "That export is not here." };
  const db = studioDb();
  const { data } = await db.from("text_edit_exports").select("id, edit_id, status, video_path, duration_seconds, burn_captions, words, pauses").eq("id", exportId).maybeSingle();
  const x = data as { id: string; edit_id: string; status: string; video_path: string | null; duration_seconds: number | null; burn_captions: boolean; words: ShortWord[] | null; pauses: Pause[] | null } | null;
  if (!x || x.status !== "ready") return { ok: false, error: "That export is not here." };
  const found = await existingSource("text_edit_export_id", x.id);
  if (found) return { ok: true, data: { sourceId: found } };
  if (!x.video_path || fileGone(await fileState(x.video_path))) return { ok: false, error: "This export was deleted by the 10-day cleanup. Export it again to cut Shorts." };
  const words = (x.words ?? []).filter((w) => w && typeof w.w === "string" && Number(w.e) > Number(w.s));
  if (!words.length) return { ok: false, error: "This export has no timed words. Export it again to cut Shorts." };
  const e = await db.from("text_edits").select("name, project_id, source_kind").eq("id", x.edit_id).maybeSingle();
  const edit = e.data as { name: string; project_id: string | null; source_kind: string } | null;
  let channelName = "";
  let look: SourceLook = "recording";
  if (edit?.project_id) {
    const p = await getProject(edit.project_id);
    if (p) {
      channelName = (await getChannelById(p.channel_id))?.name ?? "";
      if (edit.source_kind === "render" && (LOOKS as readonly string[]).includes(p.look)) look = p.look as SourceLook;
    }
  }
  const pauses = (x.pauses ?? []).filter((p) => Array.isArray(p) && Number(p[1]) > Number(p[0])).map(([a, b]) => [Number(a), Number(b)] as Pause);
  const ins = await db
    .from("short_sources")
    .insert({
      project_id: edit?.project_id ?? null,
      text_edit_export_id: x.id,
      title: (edit?.name || "Edited recording").slice(0, 200),
      video_path: x.video_path,
      duration_seconds: num(Number(x.duration_seconds)),
      look,
      channel_name: channelName.slice(0, 100),
      has_burned_captions: Boolean(x.burn_captions),
      sentences: sentencesFromWords(words, pauses),
      pauses,
      words: words.map((w) => ({ w: w.w, s: Number(w.s), e: Number(w.e) })),
      scenes: [],
      created_by: member.id,
    })
    .select("id")
    .single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not open the export for Shorts. Try again." };
  return { ok: true, data: { sourceId: (ins.data as { id: string }).id } };
}

// ---------------------------------------------------------------- the moments page

export type ShortCardData = {
  id: string;
  rank: number;
  t0: number;
  t1: number;
  score: number;
  reason: string;
  firstLine: string;
  lastLine: string;
  pickedBy: ShortRow["picked_by"];
  title: string;
  focus: number;
  followAction: boolean;
  selected: boolean;
  status: MomentStatus;
  videoUrl: string | null;
  downloadUrl: string | null;
  countdown: string | null;
  duration: number | null;
  lufs: number | null;
  truePeak: number | null;
  checks: ShortRow["auto_checks"];
  job: JobView | null;
};

export type ShortsPageData = {
  source: {
    id: string;
    title: string;
    duration: number;
    look: SourceLook;
    channelName: string;
    hasBurnedCaptions: boolean;
    hasScenes: boolean;
    projectId: string | null;
    expired: boolean;
    countdown: string | null;
    videoUrl: string | null;
    findStatus: SourceRow["find_status"];
  };
  sentences: SourceSentence[];
  pauses: Pause[];
  starts: number[];
  ends: number[];
  shorts: ShortCardData[];
  look: LookOptions;
  styles: { id: string; slug: string; name: string }[];
  findJob: JobView | null;
  pickJob: JobView | null;
  zip: { job: JobView | null; url: string | null; countdown: string | null; fresh: boolean };
  claude: { connected: boolean; costInr: number };
};

/** A make job that failed, was stopped or is gone leaves its Shorts red (the card says what to try). */
async function settle(source: SourceRow, rows: ShortRow[]): Promise<ShortRow[]> {
  const jobs = new Map<string, JobRow | null>();
  for (const r of rows) {
    if (r.status !== "making") continue;
    if (!jobs.has(r.job_id ?? "")) jobs.set(r.job_id ?? "", r.job_id ? await loadJob(r.job_id).catch(() => null) : null);
    const j = jobs.get(r.job_id ?? "") ?? null;
    if (!j || j.status === "failed" || j.status === "cancelled" || j.status === "done") {
      await patchShort(r.id, { status: "failed" });
      r.status = "failed";
    }
  }
  if (source.find_status === "finding") {
    const j = source.find_job_id ? await loadJob(source.find_job_id).catch(() => null) : null;
    if (!j || j.status === "failed" || j.status === "cancelled") {
      await patchSource(source.id, { find_status: "failed" });
      source.find_status = "failed";
    }
  }
  return rows;
}

function pickPrompt(source: SourceRow): { promptChars: number; maxTokens: number } {
  const chars = source.sentences.reduce((n, s) => n + Math.min(300, s.text.length) + 8, 0);
  return { promptChars: Math.min(24_000, chars) + 30 * 120 + 6000, maxTokens: CLAUDE_MAX_TOKENS["llm.shorts_pick"] };
}

export async function shortsPageData(sourceId: string): Promise<ShortsPageData | null> {
  const source = await getSource(sourceId);
  if (!source) return null;
  const rows = await settle(source, await listShorts(source.id));
  const vf = await fileState(source.video_path);
  const expired = fileGone(vf);
  const duration = Number(source.duration_seconds) || 0;
  const styles = await listCaptionStyles();
  const defStyle = styles.find((s) => s.slug === DEFAULT_STYLE_SLUG) ?? styles[0];
  const look = readLook(source.options, defStyle?.id ?? null, source.look);
  if (look.styleId && !styles.some((s) => s.id === look.styleId)) look.styleId = defStyle?.id ?? null;
  const shorts: ShortCardData[] = [];
  for (const r of rows) {
    const f = r.video_path ? await fileState(r.video_path) : null;
    const live = Boolean(r.video_path) && !fileGone(f);
    shorts.push({
      id: r.id,
      rank: r.rank,
      t0: r.t0,
      t1: r.t1,
      score: r.score,
      reason: r.reason,
      firstLine: r.first_line,
      lastLine: r.last_line,
      pickedBy: r.picked_by,
      title: r.title,
      focus: r.focus,
      followAction: r.follow_action,
      selected: r.selected,
      status: r.status,
      videoUrl: live && r.status === "ready" ? await signedUrlFor(r.video_path) : null,
      downloadUrl: live && r.status === "ready" ? await signedUrlFor(r.video_path, `${(r.title || "Short").replace(/[^\w .,'()-]+/g, "").trim().slice(0, 60) || "Short"}.mp4`) : null,
      countdown: live ? deleteCountdown(f?.expires_at) : r.video_path && r.status === "ready" ? "Deleted" : null,
      duration: num(Number(r.duration_seconds)),
      lufs: num(Number(r.lufs)),
      truePeak: num(Number(r.true_peak_db)),
      checks: Array.isArray(r.auto_checks) ? r.auto_checks : [],
      job: r.status === "making" || r.status === "failed" ? await jobViewOf(r.job_id) : null,
    });
  }
  const zipJob = await jobViewOf(source.zip_job_id);
  const zf = source.zip_path ? await fileState(source.zip_path) : null;
  const zipLive = Boolean(source.zip_path) && !fileGone(zf);
  const readyIds = shorts.filter((s) => s.status === "ready" && s.videoUrl).map((s) => s.id).sort();
  const zipIds = ((zipJob?.status === "done" ? ((await loadJob(source.zip_job_id!).catch(() => null))?.input?.items as { id: string }[] | undefined) : undefined) ?? []).map((x) => x.id).sort();
  const connected = await claudeConnected();
  const meter = connected ? await claudeMeter().catch(() => null) : null;
  return {
    source: {
      id: source.id,
      title: source.title,
      duration,
      look: source.look,
      channelName: source.channel_name,
      hasBurnedCaptions: source.has_burned_captions,
      hasScenes: Array.isArray(source.scenes) && source.scenes.length > 0,
      projectId: source.project_id,
      expired,
      countdown: expired ? null : deleteCountdown(vf?.expires_at),
      videoUrl: expired ? null : await signedUrlFor(source.video_path),
      findStatus: source.find_status,
    },
    sentences: source.sentences ?? [],
    pauses: source.pauses ?? [],
    starts: startPoints(source.pauses, duration),
    ends: endPoints(source.pauses, duration),
    shorts,
    look,
    styles: styles.map((s) => ({ id: s.id, slug: s.slug, name: s.name })),
    findJob: await jobViewOf(source.find_job_id),
    pickJob: await jobViewOf(source.pick_job_id),
    zip: {
      job: zipJob,
      url: zipLive ? await signedUrlFor(source.zip_path, `${source.title.replace(/[^\w .,'()-]+/g, "").trim().slice(0, 60) || "Shorts"} - Shorts.zip`) : null,
      countdown: zipLive ? deleteCountdown(zf?.expires_at) : null,
      fresh: zipLive && readyIds.length > 0 && readyIds.join(",") === zipIds.join(","),
    },
    claude: { connected, costInr: meter ? estimateClaudeInr(pickPrompt(source), meter.prices) : 0 },
  };
}

// ---------------------------------------------------------------- finding moments

function usableSource(source: SourceRow | null): Fail | null {
  if (!source) return NOT_HERE;
  if (!(Number(source.duration_seconds) > 0) || !source.sentences?.length) return { ok: false, error: "This video has no timed sentences." };
  return null;
}

async function sourceAlive(source: SourceRow): Promise<boolean> {
  return Boolean(source.video_path) && !fileGone(await fileState(source.video_path));
}

const clampCount = (n: unknown) => Math.max(1, Math.min(MAX_COUNT, Math.round(Number(n) || DEFAULT_COUNT)));

/** "Find moments" (free): replaces the unticked automatic suggestions; ticked, hand-added and made ones stay. */
export async function startFind(member: Member, sourceId: string, count: number): Promise<Ok<{ jobId: string }> | Fail> {
  const source = await getSource(sourceId);
  const bad = usableSource(source);
  if (bad || !source) return bad ?? NOT_HERE;
  if (running(await loadJob(source.find_job_id ?? "").catch(() => null)) || running(await loadJob(source.pick_job_id ?? "").catch(() => null))) return { ok: false, error: "Already looking for moments." };
  const started = await startJob({
    type: "shorts.find",
    projectId: source.project_id,
    title: `Finding Shorts — ${source.title}`.slice(0, 200),
    input: {
      source_id: source.id,
      duration: Number(source.duration_seconds),
      sentences: source.sentences,
      pauses: source.pauses,
      scenes: (source.scenes ?? []).map((s) => ({ t0: s.t0, t1: s.t1 })),
      count: clampCount(count),
    },
    actor: actorOf(member),
  });
  if (!started.ok) return { ok: false, error: started.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : started.message, reason: started.reason === "not_connected" ? "not_connected" : undefined };
  await patchSource(source.id, { find_status: "finding", find_job_id: started.jobId });
  return { ok: true, data: { jobId: started.jobId } };
}

type FoundMoment = { t0: number; t1: number; score?: number; reason?: string; first_line?: string; last_line?: string; title?: string; content_labels?: string[] };

function cleanTitle(m: FoundMoment): string {
  const want = typeof m.title === "string" ? m.title.trim().slice(0, 100) : "";
  if (want && !(m.content_labels ?? []).length && !checkContent(want).blocked) return want;
  const fallback = shortTitle(String(m.first_line ?? ""));
  return fallback && !checkContent(fallback).blocked ? fallback : "";
}

/** Writes found moments in: unticked automatic suggestions go, overlaps with kept moments are skipped. */
async function putMoments(source: SourceRow, moments: unknown, by: "auto" | "claude", createdBy: string | null): Promise<number> {
  const db = studioDb();
  const rows = await listShorts(source.id);
  const drop = rows.filter((r) => !r.selected && r.status === "suggested" && r.picked_by !== "manual");
  if (drop.length) await db.from("shorts").delete().in("id", drop.map((r) => r.id));
  const kept = rows.filter((r) => !drop.includes(r));
  const duration = Number(source.duration_seconds) || 0;
  const starts = startPoints(source.pauses, duration);
  const ends = endPoints(source.pauses, duration);
  const onPoint = (t: number, pts: number[]) => pts.some((p) => Math.abs(p - t) <= 0.002);
  let rank = kept.reduce((m, r) => Math.max(m, r.rank), 0);
  let n = 0;
  for (const m of (Array.isArray(moments) ? moments : []) as FoundMoment[]) {
    const t0 = Number(m?.t0);
    const t1 = Number(m?.t1);
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || lengthState(t1 - t0) === "bad") continue;
    if (!onPoint(t0, starts) || !onPoint(t1, ends)) continue; // rule 17: only edges on pauses
    if (kept.some((k) => k.t0 < t1 && t0 < k.t1)) continue;
    const lines = linesFor(source.sentences, t0, t1);
    const row = {
      source_id: source.id,
      rank: ++rank,
      t0,
      t1,
      score: Math.max(0, Math.min(100, Math.round(Number(m.score) || 0))),
      reason: String(m.reason ?? "").slice(0, 300),
      first_line: String(m.first_line || lines.first).slice(0, 400),
      last_line: String(m.last_line || lines.last).slice(0, 400),
      picked_by: by,
      title: cleanTitle({ ...m, first_line: m.first_line || lines.first }),
      created_by: createdBy,
    };
    const ins = await db.from("shorts").insert(row).select("id").single();
    if (!ins.error) {
      kept.push({ ...(row as unknown as ShortRow), id: (ins.data as { id: string }).id });
      n++;
    }
  }
  return n;
}

export async function onShortsFindComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const source = await getSource(String(job.input?.source_id ?? ""));
  if (!source || source.find_job_id !== job.id) return;
  await putMoments(source, result.moments, "auto", job.created_by ?? null);
  await patchSource(source.id, { find_status: "found" });
}

/** "Ask Claude to pick" (optional, Claude meter): cost first, refused over the limit. */
export async function startPick(member: Member, sourceId: string, count: number): Promise<Ok<{ jobId: string }> | Fail> {
  const source = await getSource(sourceId);
  const bad = usableSource(source);
  if (bad || !source) return bad ?? NOT_HERE;
  if (!(await claudeConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE, reason: "not_connected" };
  if (running(await loadJob(source.find_job_id ?? "").catch(() => null)) || running(await loadJob(source.pick_job_id ?? "").catch(() => null))) return { ok: false, error: "Already looking for moments." };
  const est = pickPrompt(source);
  const quote = await quoteClaude("llm.shorts_pick", est);
  if (!quote.ok) return { ok: false, error: quote.message, reason: "cap_reached" };
  const s = await getSettings();
  const started = await startJob({
    type: "llm.shorts_pick",
    projectId: source.project_id,
    title: `Claude picks Shorts — ${source.title}`.slice(0, 200),
    input: {
      source_id: source.id,
      duration: Number(source.duration_seconds),
      sentences: source.sentences,
      pauses: source.pauses,
      scenes: (source.scenes ?? []).map((x) => ({ t0: x.t0, t1: x.t1 })),
      count: clampCount(count),
      channel: { name: source.channel_name || "this channel" },
      model: quote.prices.model,
      prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
      usd_inr_rate: s.usd_inr_rate,
      max_tokens: est.maxTokens,
    },
    keys: ["anthropic_api_key"],
    spend: quote.spend,
    actor: actorOf(member),
  });
  if (!started.ok) return { ok: false, error: started.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : started.message, reason: started.reason === "not_connected" || started.reason === "cap_reached" ? started.reason : undefined };
  await patchSource(source.id, { pick_job_id: started.jobId });
  return { ok: true, data: { jobId: started.jobId }, message: quote.line };
}

export async function onShortsPickComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const source = await getSource(String(job.input?.source_id ?? ""));
  if (!source || source.pick_job_id !== job.id) return;
  await putMoments(source, result.moments, "claude", job.created_by ?? null);
  await patchSource(source.id, { find_status: "found" });
}

// ---------------------------------------------------------------- changing moments

async function shortAndSource(shortId: string): Promise<{ row: ShortRow; source: SourceRow } | Fail> {
  const row = await getShort(shortId);
  if (!row) return { ok: false, error: "That moment is not here any more. Reload the page." };
  const source = await getSource(row.source_id);
  if (!source) return NOT_HERE;
  return { row, source };
}

export async function addManual(member: Member, sourceId: string, t0: number, t1: number): Promise<Ok<{ id: string; t0: number; t1: number }> | Fail> {
  const source = await getSource(sourceId);
  const bad = usableSource(source);
  if (bad || !source) return bad ?? NOT_HERE;
  const w = snapWindow(t0, t1, source.pauses, Number(source.duration_seconds));
  if (!w.ok) return { ok: false, error: w.error };
  const rows = await listShorts(source.id);
  if (rows.some((r) => Math.abs(r.t0 - w.t0) < 0.01 && Math.abs(r.t1 - w.t1) < 0.01)) return { ok: false, error: "That moment is already in the list." };
  const lines = linesFor(source.sentences, w.t0, w.t1);
  const ins = await studioDb()
    .from("shorts")
    .insert({
      source_id: source.id,
      rank: rows.reduce((m, r) => Math.max(m, r.rank), 0) + 1,
      t0: w.t0,
      t1: w.t1,
      score: 0,
      reason: "Added by hand",
      first_line: lines.first.slice(0, 400),
      last_line: lines.last.slice(0, 400),
      picked_by: "manual",
      title: cleanTitle({ t0: w.t0, t1: w.t1, first_line: lines.first }),
      selected: rows.filter((r) => r.selected).length < MAX_PICKED,
      created_by: member.id,
    })
    .select("id")
    .single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not add the moment. Try again." };
  return { ok: true, data: { id: (ins.data as { id: string }).id, t0: w.t0, t1: w.t1 } };
}

export type MomentPatch = { t0?: number; t1?: number; title?: string; selected?: boolean; focus?: number; followAction?: boolean };

/** Adjust, the title box, the tick, Fill's focus slider. Edges must be on allowed pause points (rule 17). */
export async function updateMoment(member: Member, shortId: string, p: MomentPatch): Promise<Ok | Fail> {
  void member;
  const got = await shortAndSource(shortId);
  if ("ok" in got) return got;
  const { row, source } = got;
  if (row.status === "making") return { ok: false, error: "This Short is being made. Wait for it to finish." };
  const patch: Record<string, unknown> = {};
  if (p.t0 !== undefined || p.t1 !== undefined) {
    const t0 = p.t0 ?? row.t0;
    const t1 = p.t1 ?? row.t1;
    const duration = Number(source.duration_seconds) || 0;
    const ok0 = startPoints(source.pauses, duration).some((x) => Math.abs(x - t0) <= 0.002);
    const ok1 = endPoints(source.pauses, duration).some((x) => Math.abs(x - t1) <= 0.002);
    if (!ok0 || !ok1) return { ok: false, error: "Start and end must sit on a pause in the voice." };
    if (lengthState(t1 - t0) === "bad") return { ok: false, error: "A Short must be 15 to 60 seconds." };
    const lines = linesFor(source.sentences, t0, t1);
    Object.assign(patch, { t0, t1, first_line: lines.first.slice(0, 400), last_line: lines.last.slice(0, 400) });
    if (row.status !== "suggested") Object.assign(patch, { status: "suggested" }); // the made file no longer matches
  }
  if (p.title !== undefined) {
    const t = p.title.replace(/\s+/g, " ").trim();
    if (t.length > 100) return { ok: false, error: "Keep the title under 100 characters." };
    const c = checkContent(t);
    if (c.blocked) return { ok: false, error: c.message ?? "This title is not allowed." };
    patch.title = t;
  }
  if (p.selected !== undefined) {
    if (p.selected && !row.selected) {
      const picked = (await listShorts(source.id)).filter((r) => r.selected).length;
      if (picked >= MAX_PICKED) return { ok: false, error: `Pick up to ${MAX_PICKED} at a time.` };
    }
    patch.selected = Boolean(p.selected);
  }
  if (p.focus !== undefined) {
    if (!Number.isFinite(p.focus)) return { ok: false, error: "Move the slider again." };
    patch.focus = Math.max(0, Math.min(1, Math.round(p.focus * 100) / 100));
  }
  if (p.followAction !== undefined) patch.follow_action = Boolean(p.followAction) && (source.scenes ?? []).length > 0;
  if (!Object.keys(patch).length) return { ok: true };
  await patchShort(row.id, patch);
  return { ok: true };
}

export async function deleteMoment(member: Member, shortId: string): Promise<Ok | Fail> {
  void member;
  const got = await shortAndSource(shortId);
  if ("ok" in got) return got;
  if (got.row.status === "making") return { ok: false, error: "This Short is being made. Wait for it to finish." };
  await studioDb().from("shorts").delete().eq("id", got.row.id);
  return { ok: true };
}

export async function saveLook(member: Member, sourceId: string, look: LookOptions): Promise<Ok | Fail> {
  void member;
  const source = await getSource(sourceId);
  if (!source) return NOT_HERE;
  const styles = await listCaptionStyles();
  if (look.styleId && !styles.some((s) => s.id === look.styleId)) return { ok: false, error: "Pick one of the caption styles." };
  const clean = readLook(look, look.styleId, source.look);
  await patchSource(source.id, { options: { framing: clean.framing, styleId: clean.styleId, size: clean.size, showChannelName: clean.showChannelName } });
  return { ok: true };
}

// ---------------------------------------------------------------- making the Shorts

async function captionsFor(look: LookOptions): Promise<{ id: string | null; config: CaptionStyleConfig; slug: string; options: ReturnType<typeof toStored> } | null> {
  const styles = await listCaptionStyles();
  const style = styles.find((s) => s.id === look.styleId) ?? styles.find((s) => s.slug === DEFAULT_STYLE_SLUG) ?? styles[0];
  if (!style) return null;
  const o = readOptions(null, style.config);
  return { id: style.id, config: style.config, slug: style.slug, options: toStored({ ...o, size: look.size, position: "bottom" }) };
}

const inWindows = <T extends { s: number; e: number }>(words: T[], wins: { t0: number; t1: number }[]) =>
  words.filter((w) => wins.some((x) => w.s >= x.t0 - 0.05 && w.e <= x.t1 + 0.05));

function shortInput(r: ShortRow, look: LookOptions, caps: NonNullable<Awaited<ReturnType<typeof captionsFor>>>, hasScenes: boolean) {
  return {
    id: r.id,
    t0: r.t0,
    t1: r.t1,
    framing: look.framing,
    focus: r.focus,
    follow_action: look.framing === "fill" && hasScenes && r.follow_action,
    show_channel_name: look.showChannelName,
    captions: { style: caps.config, style_slug: caps.slug, options: caps.options },
  };
}

/** One job for the ticked moments ("Making Short 2 of 3"), or for one Short ("Make again"). Free (worker time). */
export async function makeShorts(member: Member, sourceId: string, onlyId?: string): Promise<Ok<{ jobId: string; count: number }> | Fail> {
  const source = await getSource(sourceId);
  const bad = usableSource(source);
  if (bad || !source) return bad ?? NOT_HERE;
  if (!(await sourceAlive(source))) return { ok: false, error: EXPIRED };
  const all = await listShorts(source.id);
  const picked = onlyId ? all.filter((r) => r.id === onlyId) : all.filter((r) => r.selected);
  if (!picked.length) return { ok: false, error: onlyId ? "That moment is not here any more. Reload the page." : "Tick the moments to make first." };
  if (picked.length > MAX_PICKED) return { ok: false, error: `Make up to ${MAX_PICKED} at a time.` };
  if (picked.some((r) => r.status === "making")) return { ok: false, error: "Some of these are being made already." };
  if (picked.some((r) => lengthState(r.t1 - r.t0) === "bad")) return { ok: false, error: "Each Short must be 15 to 60 seconds." };
  const badTitle = picked.find((r) => checkContent(r.title).blocked);
  if (badTitle) return { ok: false, error: `Change the title "${badTitle.title.slice(0, 40)}" first: ${checkContent(badTitle.title).message ?? "it is not allowed"}` };
  const styles = await listCaptionStyles();
  const defStyle = styles.find((s) => s.slug === DEFAULT_STYLE_SLUG) ?? styles[0];
  const look = readLook(source.options, defStyle?.id ?? null, source.look);
  const caps = await captionsFor(look);
  if (!caps) return { ok: false, error: "The caption styles are missing. Reload the page." };
  const hasScenes = (source.scenes ?? []).length > 0;
  const wins = picked.map((r) => ({ t0: r.t0, t1: r.t1 }));
  const started = await startJob({
    type: "shorts.render",
    projectId: source.project_id,
    title: `Making ${picked.length} Short${picked.length === 1 ? "" : "s"} — ${source.title}`.slice(0, 200),
    input: {
      source_id: source.id,
      duration: Number(source.duration_seconds),
      look: source.look,
      channel_name: source.channel_name,
      pauses: source.pauses,
      words: inWindows(source.words ?? [], wins),
      scenes: (source.scenes ?? []).filter((s) => wins.some((x) => s.t1 > x.t0 - 1 && s.t0 < x.t1 + 1)),
      shorts: picked.map((r) => shortInput(r, look, caps, hasScenes)),
    },
    files: { source: source.video_path! },
    actor: actorOf(member),
  });
  if (!started.ok) return { ok: false, error: started.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : started.message, reason: started.reason === "not_connected" ? "not_connected" : undefined };
  const db = studioDb();
  await db
    .from("shorts")
    .update({ status: "making", job_id: started.jobId, framing: look.framing, caption_style_id: caps.id, caption_options: caps.options, show_channel_name: look.showChannelName, updated_at: now() })
    .in("id", picked.map((r) => r.id));
  return { ok: true, data: { jobId: started.jobId, count: picked.length } };
}

export async function onShortsRenderComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const ids = new Set(((job.input?.shorts as { id: string }[] | undefined) ?? []).map((s) => String(s.id)).filter((id) => UUID.test(id)));
  const out = Array.isArray(result.shorts) ? (result.shorts as Record<string, unknown>[]) : [];
  for (const id of ids) {
    const row = await getShort(id);
    if (!row || row.job_id !== job.id) continue;
    const r = out.find((x) => String(x.id) === id);
    const video = r?.ok ? ownPath(job, r.video_path) : null;
    if (!video) {
      await patchShort(id, { status: "failed" });
      continue;
    }
    await patchShort(id, {
      status: "ready",
      video_path: video,
      duration_seconds: num(r!.duration),
      lufs: num(r!.lufs),
      true_peak_db: num(r!.true_peak_db),
      auto_checks: Array.isArray(r!.auto_checks) ? (r!.auto_checks as ShortRow["auto_checks"]).slice(0, 10) : [],
    });
  }
}

/** "Download all": one zip of the made Shorts (worker; a final file, deleted by the 10-day cleanup). */
export async function startZip(member: Member, sourceId: string): Promise<Ok<{ jobId: string }> | Fail> {
  const source = await getSource(sourceId);
  if (!source) return NOT_HERE;
  if (running(await loadJob(source.zip_job_id ?? "").catch(() => null))) return { ok: false, error: "The zip is being made." };
  const ready: ShortRow[] = [];
  for (const r of await listShorts(source.id)) if (r.status === "ready" && r.video_path && !fileGone(await fileState(r.video_path))) ready.push(r);
  if (!ready.length) return { ok: false, error: "Make some Shorts first." };
  const files: Record<string, string> = {};
  for (const r of ready) files[`s_${r.id}`] = r.video_path!;
  const started = await startJob({
    type: "shorts.zip",
    projectId: source.project_id,
    title: `Zipping ${ready.length} Shorts — ${source.title}`.slice(0, 200),
    input: { source_id: source.id, items: ready.map((r) => ({ id: r.id, title: r.title })) },
    files,
    actor: actorOf(member),
  });
  if (!started.ok) return { ok: false, error: started.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : started.message, reason: started.reason === "not_connected" ? "not_connected" : undefined };
  await patchSource(source.id, { zip_job_id: started.jobId });
  return { ok: true, data: { jobId: started.jobId } };
}

export async function onShortsZipComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const source = await getSource(String(job.input?.source_id ?? ""));
  if (!source || source.zip_job_id !== job.id) return;
  const path = ownPath(job, result.zip_path);
  if (path) await patchSource(source.id, { zip_path: path });
}

// ---------------------------------------------------------------- the Look panel's 9:16 still

/** One tall still of a moment with the Look as it is on screen (render.scene_stills, variant shorts.still). Free. */
export async function startStill(member: Member, shortId: string, look: LookOptions, at?: number): Promise<Ok<{ jobId: string }> | Fail> {
  const got = await shortAndSource(shortId);
  if ("ok" in got) return got;
  const { row, source } = got;
  if (!(await sourceAlive(source))) return { ok: false, error: EXPIRED };
  const clean = readLook(look, look.styleId, source.look);
  const caps = await captionsFor(clean);
  if (!caps) return { ok: false, error: "The caption styles are missing. Reload the page." };
  const win = [{ t0: row.t0, t1: row.t1 }];
  const t = Number.isFinite(at) && at! >= row.t0 && at! <= row.t1 ? at! : row.t0 + Math.min(2, (row.t1 - row.t0) / 2);
  const s = shortInput(row, clean, caps, (source.scenes ?? []).length > 0);
  const started = await startJob({
    type: "render.scene_stills",
    projectId: source.project_id,
    title: "Previewing a Short",
    input: {
      variant: "shorts.still",
      short_id: row.id,
      t0: row.t0,
      t1: row.t1,
      at: Math.round(t * 1000) / 1000,
      look: source.look,
      channel_name: source.channel_name,
      framing: s.framing,
      focus: s.focus,
      follow_action: s.follow_action,
      show_channel_name: s.show_channel_name,
      captions: s.captions,
      words: inWindows(source.words ?? [], win),
      scenes: (source.scenes ?? []).filter((x) => x.t1 > row.t0 - 1 && x.t0 < row.t1 + 1),
    },
    files: { source: source.video_path! },
    actor: actorOf(member),
  });
  if (!started.ok) return { ok: false, error: started.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : started.message, reason: started.reason === "not_connected" ? "not_connected" : undefined };
  return { ok: true, data: { jobId: started.jobId } };
}

/** The finished still as a signed link (null while it runs or when it failed). */
export async function stillUrl(jobId: string): Promise<string | null> {
  if (!UUID.test(jobId)) return null;
  const job = await loadJob(jobId).catch(() => null);
  if (!job || job.type !== "render.scene_stills" || job.status !== "done" || job.input?.variant !== "shorts.still") return null;
  const stills = (job.result as Record<string, unknown> | null)?.stills;
  const first = Array.isArray(stills) ? (stills[0] as Record<string, unknown> | undefined) : undefined;
  const path = ownPath(job, first?.path);
  return path ? await signedUrlFor(path) : null;
}
