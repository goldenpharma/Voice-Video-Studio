import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { rowsByPath } from "@/lib/media-lookup";
import { startJob, loadJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { jobFolder, pathInFolder, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { jobTypeDef } from "@/lib/job-types";
import { isStudioPath } from "@/lib/media-paths";
import { registerFile } from "@/lib/storage";
import type { Member } from "@/lib/members";
import { getProject } from "@/lib/projects";
import { getSettings } from "@/lib/settings";
import { addActivity } from "@/lib/steps";
import { effectiveSentences } from "@/lib/timings-core";
import { fileGone, fileState, getAlignment, getCurrentVoiceover, signedUrlFor, startSplice, storageHas } from "@/lib/voiceovers";
import { captionFixesOf, listCaptionStyles } from "@/lib/captions";
import { fixedWords } from "@/lib/editor-core";
import { readOptions, toStored, validOptions, type CaptionOptions } from "@/lib/captions-core";
import { voiceMoney, voiceMoneyInfo } from "@/lib/voice-money";
import { getVoiceRow, listVoiceCards, providerConnections, usableVoices } from "@/lib/voices";
import { PROVIDERS, capReachedText, cleanSettings, voiceJobCompute } from "@/lib/voice-core";
import { RENDER_COLUMNS, type RenderRow } from "@/lib/render-core";
import { keepRanges, type TextPause, type TextWord, type TextEditState } from "@/lib/text-edit-ranges";
import {
  EDIT_TYPES,
  applyStatePatch,
  checkEditFile,
  fixedText,
  inverseOf,
  isFingerprint,
  readState,
  samePatch,
  scenesFor,
  voiceoverSentenceFor,
  wordsFromTimings,
  type EditStatus,
  type StatePatch,
} from "@/lib/text-edits-core";

export { scenesFor };

/** Edit by text (Phase 13): recordings and built videos cut by editing their words. Callers check login. */

type Fail = { ok: false; error: string; reason?: "confirm" | "cap_reached" | "not_connected"; estimateInr?: number };
type Ok<T = undefined> = { ok: true; message?: string; data?: T };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOT_HERE: Fail = { ok: false, error: "That edit is not here any more." };
export const HISTORY_LIMIT = 200;

export type TextEditRow = {
  id: string;
  project_id: string | null;
  source_kind: "upload" | "render";
  source_render_id: string | null;
  source_path: string | null;
  source_bytes: number | null;
  name: string;
  language: "en-US" | "ta";
  duration_seconds: number | null;
  has_video: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
  status: EditStatus;
  words: TextWord[];
  pauses: TextPause[];
  state: unknown;
  proxy_path: string | null;
  poster_path: string | null;
  peaks_path: string | null;
  source_fingerprint: string | null;
  private_checked_by: string | null;
  private_checked_at: string | null;
  caption_style_id: string | null;
  caption_options: Record<string, unknown>;
  burn_captions: boolean;
  job_id: string | null;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const LIST_COLUMNS =
  "id, project_id, source_kind, source_render_id, source_path, source_bytes, name, language, duration_seconds, has_video, width, height, fps, status, proxy_path, poster_path, peaks_path, source_fingerprint, private_checked_by, private_checked_at, caption_style_id, caption_options, burn_captions, job_id, note, created_by, created_at, updated_at";
const COLUMNS = `${LIST_COLUMNS}, words, pauses, state`;

export type ExportRow = {
  id: string;
  edit_id: string;
  status: "exporting" | "ready" | "failed";
  video_path: string | null;
  srt_path: string | null;
  duration_seconds: number | null;
  duration_audio: number | null;
  lufs: number | null;
  true_peak_db: number | null;
  cuts: number;
  burn_captions: boolean;
  auto_checks: { key: string; ok: boolean; line: string }[];
  job_id: string | null;
  created_at: string;
};
const EXPORT_COLUMNS = "id, edit_id, status, video_path, srt_path, duration_seconds, duration_audio, lufs, true_peak_db, cuts, burn_captions, auto_checks, job_id, created_at";

export type RevoiceRow = {
  id: string;
  edit_id: string;
  sentence_from: number;
  sentence_to: number;
  new_text: string;
  voice_id: string | null;
  status: "making" | "ready" | "failed" | "used";
  audio_path: string | null;
  duration_seconds: number | null;
  words: { w: string; s: number; e: number }[];
  cost_inr: number;
  job_id: string | null;
  created_at: string;
};
const REVOICE_COLUMNS = "id, edit_id, sentence_from, sentence_to, new_text, voice_id, status, audio_path, duration_seconds, words, cost_inr, job_id, created_at";

function actorOf(m: Pick<Member, "id" | "display_name" | "email">) {
  return { id: m.id, name: m.display_name || m.email };
}

function ownPath(job: JobRow, path: unknown): string | null {
  const def = jobTypeDef(job.type);
  if (typeof path !== "string" || !def || !isStudioPath(path)) return null;
  return pathInFolder(path, jobFolder(job, def)) ? path : null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------- reads

export async function getEdit(id: string): Promise<TextEditRow | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await studioDb().from("text_edits").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the edit");
  const row = (data as TextEditRow | null) ?? null;
  if (row) {
    row.words = Array.isArray(row.words) ? row.words : [];
    row.pauses = Array.isArray(row.pauses) ? row.pauses : [];
  }
  return row;
}

async function patchEdit(id: string, patch: Partial<TextEditRow> & Record<string, unknown>): Promise<void> {
  const { error } = await studioDb().from("text_edits").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error("Could not save the edit");
}

export function stateOf(row: TextEditRow): TextEditState {
  return readState(row.state, row.words.length);
}

/** What a card or the editor shows: a reading job that failed shows as Could not read. */
export function shownStatus(row: Pick<TextEditRow, "status">, job: JobRow | null): EditStatus {
  if (row.status === "reading" && job && job.status === "failed") return "failed";
  return row.status;
}

export type EditCard = {
  id: string;
  name: string;
  duration: number | null;
  status: EditStatus;
  savedAt: string;
  expiresAt: string | null;
  expired: boolean;
  fromVideo: boolean;
};

export async function listEdits(): Promise<EditCard[]> {
  const db = studioDb();
  const { data, error } = await db.from("text_edits").select(LIST_COLUMNS).order("updated_at", { ascending: false }).limit(60);
  if (error) throw new Error("Could not read the edits");
  const rows = (data ?? []) as TextEditRow[];
  const paths = rows.map((r) => r.source_path).filter((p): p is string => Boolean(p));
  const files = await rowsByPath(paths, (batch) => db.from("media_files").select("path, expires_at, deleted_at").in("path", batch));
  const byPath = new Map((files as { path: string; expires_at: string | null; deleted_at: string | null }[]).map((f) => [f.path, f]));
  const jobIds = rows.filter((r) => r.status === "reading" && r.job_id).map((r) => r.job_id!);
  const jobs = jobIds.length ? ((await db.from("jobs").select("id, status").in("id", jobIds)).data ?? []) : [];
  const jobById = new Map((jobs as { id: string; status: string }[]).map((j) => [j.id, j]));
  return rows.map((r) => {
    const f = r.source_path ? byPath.get(r.source_path) : undefined;
    const job = r.job_id ? jobById.get(r.job_id) : undefined;
    return {
      id: r.id,
      name: r.name || "Recording",
      duration: num(Number(r.duration_seconds)),
      status: shownStatus(r, (job as JobRow | undefined) ?? null),
      savedAt: r.updated_at,
      expiresAt: f?.expires_at ?? null,
      expired: fileGone(f ? { id: "", expires_at: f.expires_at, deleted_at: f.deleted_at } : null),
      fromVideo: r.source_kind === "render",
    };
  });
}

// ---------------------------------------------------------------- new edits

async function startIngest(member: Member | null, row: Pick<TextEditRow, "id" | "project_id" | "language" | "name">, source: string, keepWords: boolean): Promise<Ok<{ jobId: string }> | Fail> {
  const r = await startJob({
    type: "edit.ingest",
    projectId: row.project_id,
    title: keepWords ? `Preparing ${row.name || "the recording"}` : `Reading ${row.name || "the recording"}`,
    input: { edit_id: row.id, language: row.language, ...(keepWords ? { keep_words: true } : {}) },
    files: { source },
    actor: member ? actorOf(member) : null,
  });
  if (!r.ok) return { ok: false, error: r.message, reason: r.reason === "not_connected" ? "not_connected" : undefined };
  await patchEdit(row.id, { job_id: r.jobId, status: "reading" });
  return { ok: true, data: { jobId: r.jobId } };
}

export type UploadedRecording = { path: string; bytes: number; fileName: string; language: "en-US" | "ta"; fingerprint: string | null };

/** The upload finished: record it and start reading it (words, pauses, preview copy). */
export async function addRecording(member: Member, f: UploadedRecording): Promise<Ok<{ editId: string; jobId: string | null }> | Fail> {
  const check = checkEditFile(f.fileName, f.bytes);
  if (!check.ok) return { ok: false, error: check.error };
  if (!new RegExp(`^tools/edit/[0-9a-f-]{36}\\.${check.ext}$`).test(f.path)) return { ok: false, error: "Upload the recording again." };
  if (!(await storageHas(f.path))) return { ok: false, error: "The recording did not finish uploading. Press Resume." };
  await registerFile({ path: f.path, kind: "edit_source", retention: "working", projectId: null, bytes: f.bytes, contentType: EDIT_TYPES[check.ext] ?? null, userId: member.id });
  const name = f.fileName.replace(/\.[^.]+$/, "").slice(0, 200) || "Recording";
  const { data, error } = await studioDb()
    .from("text_edits")
    .insert({
      source_kind: "upload",
      source_path: f.path,
      source_bytes: f.bytes,
      name,
      language: f.language,
      status: "reading",
      source_fingerprint: isFingerprint(f.fingerprint) ? f.fingerprint : null,
      has_video: !["mp3", "wav", "m4a"].includes(check.ext),
      created_by: member.id,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: "Could not save the recording. Try again." };
  const id = (data as { id: string }).id;
  const started = await startIngest(member, { id, project_id: null, language: f.language, name }, f.path, false);
  if (!started.ok) {
    await patchEdit(id, { note: started.reason === "not_connected" ? "worker" : "" });
    return { ok: true, data: { editId: id, jobId: null }, message: started.error };
  }
  return { ok: true, data: { editId: id, jobId: started.data!.jobId }, message: "Uploaded. Reading the words now." };
}

/** The same file uploaded again after the 10-day delete: the words and cuts are kept, only the preview is made again. */
export async function reattachRecording(member: Member, editId: string, f: Omit<UploadedRecording, "language">): Promise<Ok<{ jobId: string | null }> | Fail> {
  const row = await getEdit(editId);
  if (!row || row.source_kind !== "upload") return NOT_HERE;
  const check = checkEditFile(f.fileName, f.bytes);
  if (!check.ok) return { ok: false, error: check.error };
  if (!new RegExp(`^tools/edit/[0-9a-f-]{36}\\.${check.ext}$`).test(f.path)) return { ok: false, error: "Upload the recording again." };
  if (!(await storageHas(f.path))) return { ok: false, error: "The recording did not finish uploading. Press Resume." };
  if (!row.source_fingerprint || f.fingerprint !== row.source_fingerprint) {
    return { ok: false, error: "This is not the same file, so the saved cuts cannot be put back on it. Upload it as a new recording instead." };
  }
  await registerFile({ path: f.path, kind: "edit_source", retention: "working", projectId: null, bytes: f.bytes, contentType: EDIT_TYPES[check.ext] ?? null, userId: member.id });
  await patchEdit(row.id, { source_path: f.path, source_bytes: f.bytes });
  const started = await startIngest(member, row, f.path, true);
  if (!started.ok) return { ok: true, data: { jobId: null }, message: started.error };
  return { ok: true, data: { jobId: started.data!.jobId }, message: "Same file — your cuts are back. Making the preview copy now." };
}

/** "Edit this video by text" on a project's Build tab: the latest finished full video, its words from the timings. */
export async function openBuiltVideo(member: Member, projectId: string): Promise<Ok<{ editId: string }> | Fail> {
  if (!UUID.test(projectId)) return { ok: false, error: "That video is not here." };
  const project = await getProject(projectId);
  if (!project || project.archived_at) return { ok: false, error: "That video is not here, or it is archived." };
  const db = studioDb();
  const { data } = await db.from("renders").select(RENDER_COLUMNS).eq("project_id", projectId).eq("kind", "full").eq("status", "ready").order("created_at", { ascending: false }).limit(1);
  const render = ((data ?? []) as RenderRow[])[0];
  if (!render?.video_path || fileGone(await fileState(render.video_path))) return { ok: false, error: "Build the full video first (videos are deleted 10 days after they are made)." };
  const existing = await db.from("text_edits").select("id").eq("source_render_id", render.id).limit(1);
  const found = ((existing.data ?? []) as { id: string }[])[0];
  if (found) return { ok: true, data: { editId: found.id } };
  const align = await getAlignment(projectId);
  const vo = await getCurrentVoiceover(projectId);
  if (!align || !vo || align.voiceover_id !== vo.id) return { ok: false, error: "Check the voiceover first." };
  const { words, pauses } = wordsFromTimings(effectiveSentences(align.sentences, align.overrides), (align.pauses ?? []).map(([a, b]) => [Number(a), Number(b)] as [number, number]));
  if (!words.length) return { ok: false, error: "The voiceover has no timed words yet. Check it again on the Voice tab." };
  const channel = await db.from("channels").select("language").eq("id", project.channel_id).maybeSingle();
  const language = (channel.data as { language: string } | null)?.language === "ta" ? "ta" : "en-US";
  const { markFillers } = await import("@/lib/text-edit-ranges");
  const { fillerDefs } = await import("@/lib/text-edits-core");
  const name = `${project.title}`.slice(0, 200);
  const ins = await db
    .from("text_edits")
    .insert({
      project_id: projectId,
      source_kind: "render",
      source_render_id: render.id,
      source_path: render.video_path,
      name,
      language,
      duration_seconds: Number(align.duration_seconds) || render.duration_video,
      status: "reading",
      words: markFillers(words, fillerDefs(language)),
      pauses,
      created_by: member.id,
    })
    .select("id")
    .single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not open the video for editing. Try again." };
  const id = (ins.data as { id: string }).id;
  const started = await startIngest(member, { id, project_id: projectId, language, name }, render.video_path, true);
  if (!started.ok) await patchEdit(id, { note: started.reason === "not_connected" ? "worker" : "" });
  return { ok: true, data: { editId: id } };
}

/** edit.ingest finished: the words, pauses and the preview copy. */
export async function onEditIngestComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const row = await getEdit(String(job.input?.edit_id ?? ""));
  if (!row) return;
  const patch: Record<string, unknown> = {
    status: "ready",
    duration_seconds: num(result.duration) ?? row.duration_seconds,
    has_video: Boolean(result.has_video),
    width: num(result.width),
    height: num(result.height),
    fps: num(result.fps),
    proxy_path: ownPath(job, result.proxy_path),
    poster_path: ownPath(job, result.poster_path),
    peaks_path: ownPath(job, result.peaks_path),
    note: "",
  };
  if (typeof result.fingerprint === "string" && isFingerprint(result.fingerprint)) patch.source_fingerprint = result.fingerprint;
  if (!result.keep_words && Array.isArray(result.words)) {
    patch.words = (result.words as TextWord[])
      .filter((w) => w && typeof w.w === "string" && Number.isFinite(Number(w.s)) && Number.isFinite(Number(w.e)))
      .slice(0, 60_000)
      .map((w) => ({ w: String(w.w).slice(0, 60), s: Number(w.s), e: Number(w.e), ...(w.f ? { f: String(w.f), fn: Math.max(1, Math.min(4, Number(w.fn) || 1)) } : {}) }));
    patch.pauses = Array.isArray(result.pauses)
      ? (result.pauses as TextPause[]).filter((p) => Number.isInteger(p?.i) && Number(p.e) > Number(p.s)).map((p) => ({ i: p.i, s: Number(p.s), e: Number(p.e) }))
      : [];
  }
  await patchEdit(row.id, patch);
}

// ---------------------------------------------------------------- the editor's data

export type EditVoice = { id: string; name: string; provider: string; isPaid: boolean; isClone: boolean; language: string };

export type EditorData = {
  edit: Omit<TextEditRow, "state" | "words" | "pauses"> & { duration: number };
  words: TextWord[];
  pauses: TextPause[];
  state: TextEditState;
  status: EditStatus;
  job: JobView | null;
  proxyUrl: string | null;
  posterUrl: string | null;
  sourceExpired: boolean;
  sourceExpiresAt: string | null;
  canUndo: string | null;
  canRedo: string | null;
  exports: (ExportRow & { videoUrl: string | null; srtUrl: string | null; expiresAt: string | null; job: JobView | null })[];
  revoices: (RevoiceRow & { audioUrl: string | null; job: JobView | null })[];
  voices: EditVoice[];
  defaultVoiceId: string | null;
  captions: { styles: { id: string; name: string }[]; styleId: string; options: CaptionOptions; burn: boolean };
  money: { prices: Record<string, { inrPerChar: number; freeChars: number }>; googleFreeLeft: number; confirmOverInr: number; line: { tone: "red" | "amber"; text: string } | null; paidBlocked: boolean };
  project: { id: string; title: string; sentences: { from: number; to: number; index: number }[]; scenes: { idx: number; t0: number; t1: number }[] } | null;
};

async function historyEnds(editId: string): Promise<{ undo: string | null; redo: string | null }> {
  const db = studioDb();
  const [done, undone] = await Promise.all([
    db.from("text_edit_ops").select("label").eq("edit_id", editId).eq("undone", false).order("seq", { ascending: false }).limit(1),
    db.from("text_edit_ops").select("label").eq("edit_id", editId).eq("undone", true).order("seq", { ascending: true }).limit(1),
  ]);
  return { undo: ((done.data ?? []) as { label: string }[])[0]?.label ?? null, redo: ((undone.data ?? []) as { label: string }[])[0]?.label ?? null };
}

async function jobViewOf(id: string | null): Promise<JobView | null> {
  if (!id) return null;
  const j = await loadJob(id).catch(() => null);
  return j ? toView(j) : null;
}

/** The project's own voice for a built video, else the owner's cloned voice, else the first free voice (plan). */
async function defaultVoice(row: TextEditRow, voices: EditVoice[]): Promise<string | null> {
  const fit = voices.filter((v) => v.language === row.language);
  if (row.project_id) {
    const vo = await getCurrentVoiceover(row.project_id);
    if (vo?.take_id) {
      const { data } = await studioDb().from("voice_takes").select("voice_id").eq("id", vo.take_id).maybeSingle();
      const id = (data as { voice_id: string | null } | null)?.voice_id;
      if (id && fit.some((v) => v.id === id)) return id;
    }
  }
  return fit.find((v) => v.isClone)?.id ?? fit.find((v) => !v.isPaid)?.id ?? fit[0]?.id ?? null;
}

export async function editorData(member: Member, editId: string): Promise<EditorData | null> {
  let row = await getEdit(editId);
  if (!row) return null;
  if (row.status === "exporting") {
    await settleFailedExports(row);
    row = (await getEdit(editId)) ?? row;
  }
  const db = studioDb();
  const [job, src, proxyUrl, posterUrl, ends, exportsRes, revoicesRes, cards, styles, money] = await Promise.all([
    row.job_id ? loadJob(row.job_id).catch(() => null) : Promise.resolve(null),
    fileState(row.source_path),
    signedUrlFor(row.proxy_path),
    signedUrlFor(row.poster_path),
    historyEnds(row.id),
    db.from("text_edit_exports").select(EXPORT_COLUMNS).eq("edit_id", row.id).order("created_at", { ascending: false }).limit(5),
    db.from("text_edit_revoices").select(REVOICE_COLUMNS).eq("edit_id", row.id).order("created_at", { ascending: false }).limit(20),
    listVoiceCards(member.id),
    listCaptionStyles(),
    voiceMoneyInfo(),
  ]);
  const voices: EditVoice[] = usableVoices(cards).map((c) => ({ id: c.id, name: c.name, provider: c.provider, isPaid: c.isPaid, isClone: c.isClone, language: c.language }));
  const exports = await Promise.all(
    ((exportsRes.data ?? []) as ExportRow[]).map(async (x) => {
      const f = await fileState(x.video_path);
      return {
        ...x,
        videoUrl: x.status === "ready" ? await signedUrlFor(x.video_path, `${(row.name || "edited").replace(/[^\w .-]+/g, "").slice(0, 80) || "edited"} (edited).mp4`) : null,
        srtUrl: x.status === "ready" ? await signedUrlFor(x.srt_path, `${(row.name || "edited").replace(/[^\w .-]+/g, "").slice(0, 80) || "edited"} (edited).srt`) : null,
        expiresAt: f?.expires_at ?? null,
        job: x.status !== "ready" ? await jobViewOf(x.job_id) : null,
      };
    }),
  );
  const revoices = await Promise.all(
    ((revoicesRes.data ?? []) as RevoiceRow[]).map(async (r) => ({ ...r, audioUrl: r.status === "ready" || r.status === "used" ? await signedUrlFor(r.audio_path) : null, job: r.status === "making" ? await jobViewOf(r.job_id) : null })),
  );
  const chosen = styles.find((s) => s.id === row.caption_style_id) ?? styles[0];
  let project: EditorData["project"] = null;
  if (row.project_id) {
    const p = await getProject(row.project_id);
    const align = await getAlignment(row.project_id);
    if (p && align) {
      const eff = effectiveSentences(align.sentences, align.overrides);
      let k = 0;
      const sentences = eff.map((s) => {
        const n = (s.words ?? []).length;
        const out = { from: k, to: k + n - 1, index: s.i };
        k += n;
        return out;
      });
      const plan = await db.from("scene_plans").select("id").eq("project_id", p.id).order("version", { ascending: false }).limit(1);
      const planId = ((plan.data ?? []) as { id: string }[])[0]?.id;
      const scenes = planId ? (((await db.from("scenes").select("idx, t0, t1").eq("plan_id", planId).order("idx")).data ?? []) as { idx: number; t0: number; t1: number }[]) : [];
      project = { id: p.id, title: p.title, sentences, scenes };
    }
  }
  const { state: _s, words, pauses, ...edit } = row;
  void _s;
  return {
    edit: { ...edit, duration: Number(row.duration_seconds) || (words.length ? words[words.length - 1]!.e : 0) },
    words,
    pauses,
    state: stateOf(row),
    status: shownStatus(row, job),
    job: job ? toView(job) : null,
    proxyUrl,
    posterUrl,
    sourceExpired: fileGone(src),
    sourceExpiresAt: src?.expires_at ?? null,
    canUndo: ends.undo,
    canRedo: ends.redo,
    exports,
    revoices,
    voices,
    defaultVoiceId: await defaultVoice(row, voices),
    captions: { styles: styles.map((s) => ({ id: s.id, name: s.name })), styleId: chosen?.id ?? "", options: readOptions(row.caption_options, chosen?.config ?? null), burn: row.burn_captions },
    money,
    project,
  };
}

// ---------------------------------------------------------------- changes and history

function editable(row: TextEditRow): string | null {
  if (row.status === "reading") return "Wait until the recording has been read.";
  if (!row.words.length) return "There are no words to edit.";
  return null;
}

/** Re-voiced lines of this edit whose audio was made (their real length comes from here, not from the browser). */
async function madeLines(editId: string): Promise<Map<string, RevoiceRow>> {
  const { data } = await studioDb().from("text_edit_revoices").select(REVOICE_COLUMNS).eq("edit_id", editId).in("status", ["ready", "used"]);
  return new Map(((data ?? []) as RevoiceRow[]).map((r) => [r.id, r]));
}

/** Cleans a patch sent by the browser (or kept in the history) against this edit — never trusted as sent. */
function cleanPatch(row: TextEditRow, patch: StatePatch, made: Map<string, RevoiceRow>): StatePatch | null {
  const n = row.words.length;
  const current = stateOf(row);
  const merged = readState({ ...current, ...patch }, n);
  const out: StatePatch = {};
  for (const k of ["cut", "short", "fixes", "revoices"] as const) if (patch[k] !== undefined) (out as Record<string, unknown>)[k] = merged[k];
  if (out.revoices) {
    // Only lines whose audio was made, on the sentence they were made for, at their real length.
    out.revoices = out.revoices.flatMap((r) => {
      const m = made.get(r.id);
      return m && m.sentence_from === r.from && m.sentence_to === r.to && Number(m.duration_seconds) > 0 ? [{ id: r.id, from: r.from, to: r.to, d: Number(m.duration_seconds) }] : [];
    });
  }
  return Object.keys(out).length ? out : null;
}

async function writeOp(row: TextEditRow, member: Member, patch: StatePatch, label: string): Promise<void> {
  const db = studioDb();
  const before = stateOf(row);
  const inverse = inverseOf(before, patch);
  // A new change drops the redo branch (Phase 12 pattern) and keeps the last 200 steps.
  await db.from("text_edit_ops").delete().eq("edit_id", row.id).eq("undone", true);
  const last = await db.from("text_edit_ops").select("seq").eq("edit_id", row.id).order("seq", { ascending: false }).limit(1);
  const seq = (((last.data ?? []) as { seq: number }[])[0]?.seq ?? 0) + 1;
  const ins = await db.from("text_edit_ops").insert({ edit_id: row.id, seq, op: patch, inverse, label: label.slice(0, 200), undone: false, created_by: member.id });
  if (ins.error) throw new Error("Could not save the change");
  if (seq > HISTORY_LIMIT) await db.from("text_edit_ops").delete().eq("edit_id", row.id).lte("seq", seq - HISTORY_LIMIT);
  await patchEdit(row.id, { state: applyStatePatch(before, patch), ...(row.status === "exported" ? { status: "ready" } : {}) });
}

export async function applyChange(member: Member, editId: string, patch: StatePatch, label: string): Promise<Ok<{ state: TextEditState }> | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  const why = editable(row);
  if (why) return { ok: false, error: why };
  const clean = cleanPatch(row, patch, await madeLines(row.id));
  if (!clean || samePatch(stateOf(row), clean)) return { ok: true, data: { state: stateOf(row) } };
  await writeOp(row, member, clean, label || "Change");
  return { ok: true, data: { state: applyStatePatch(stateOf(row), clean) } };
}

export async function undoRedo(member: Member, editId: string, op: "undo" | "redo"): Promise<Ok<{ state: TextEditState }> | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  const why = editable(row);
  if (why) return { ok: false, error: why };
  const db = studioDb();
  const q = db.from("text_edit_ops").select("id, seq, op, inverse, label").eq("edit_id", row.id).eq("undone", op === "redo").order("seq", { ascending: op === "redo" }).limit(1);
  const step = (((await q).data ?? []) as { id: string; op: StatePatch; inverse: StatePatch; label: string }[])[0];
  if (!step) return { ok: false, error: op === "undo" ? "Nothing to undo." : "Nothing to redo." };
  const clean = cleanPatch(row, op === "undo" ? step.inverse : step.op, await madeLines(row.id));
  const next = clean ? applyStatePatch(stateOf(row), clean) : stateOf(row);
  await patchEdit(row.id, { state: next });
  await db.from("text_edit_ops").update({ undone: op === "undo" }).eq("id", step.id);
  void member;
  return { ok: true, data: { state: next }, message: `${op === "undo" ? "Undone" : "Redone"}: ${step.label}` };
}

export async function saveCaptions(member: Member, editId: string, c: { styleId: string; options: CaptionOptions; burn: boolean }): Promise<Ok | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  const styles = await listCaptionStyles();
  if (!styles.some((s) => s.id === c.styleId)) return { ok: false, error: "Pick one of the caption styles." };
  if (!validOptions(c.options)) return { ok: false, error: "Pick a size and a place for the captions." };
  await patchEdit(row.id, { caption_style_id: c.styleId, caption_options: toStored(c.options), burn_captions: Boolean(c.burn) });
  void member;
  return { ok: true, message: c.burn ? "Captions will be drawn into the export." : "Captions saved (not drawn into the video)." };
}

export async function deleteEdit(member: Member, editId: string): Promise<Ok | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  if (member.role !== "owner" && row.created_by !== member.id) return { ok: false, error: "Only the owner or the person who uploaded it can delete this edit." };
  const { error } = await studioDb().from("text_edits").delete().eq("id", row.id);
  if (error) return { ok: false, error: "Could not delete the edit. Try again." };
  return { ok: true, message: "Edit deleted. Its files are removed with the 10-day clean-up." };
}

// ---------------------------------------------------------------- re-voice one sentence

export async function startRevoice(
  member: Member,
  editId: string,
  input: { from: number; to: number; text: string; voiceId: string; confirmed: boolean },
): Promise<Ok<{ revoiceId: string; jobId: string }> | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  const why = editable(row);
  if (why) return { ok: false, error: why };
  const { from, to } = input;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= row.words.length) return { ok: false, error: "Select one whole sentence first." };
  const text = input.text.replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, error: "Type the sentence to say." };
  if (text.length > 1000) return { ok: false, error: "Re-voice one sentence at a time (up to 1,000 characters)." };
  if (!row.source_path || fileGone(await fileState(row.source_path))) return { ok: false, error: "This recording was deleted by the 10-day cleanup. Upload it again first." };
  if (row.source_kind === "render" && row.project_id) {
    // A built video's line goes into its voiceover: check before anything is made (or paid for).
    const align = await getAlignment(row.project_id);
    if (!align) return { ok: false, error: "Check the voiceover first." };
    const found = voiceoverSentenceFor(effectiveSentences(align.sentences, align.overrides), row.words, from, to);
    if (!found.ok) return { ok: false, error: found.error };
  }
  const voice = await getVoiceRow(input.voiceId);
  if (!voice || !voice.enabled) return { ok: false, error: "Pick a voice." };
  if (voice.language !== row.language) return { ok: false, error: "Pick a voice in the recording's language." };
  const info = PROVIDERS[voice.provider];
  const conn = await providerConnections();
  if (info.paid && !conn[voice.provider]) return { ok: false, reason: "not_connected", error: NOT_CONNECTED_MESSAGE };
  if (voice.provider === "chatterbox" && !voice.sample_path) return { ok: false, error: "This voice is not ready yet." };
  const money = await voiceMoney(voice.provider, text.length, "edit.revoice");
  if (money.blocked) return { ok: false, reason: "cap_reached", error: money.line?.text ?? capReachedText((await getSettings()).budget_cap_inr) };
  if (money.plan.needsConfirm && !input.confirmed) return { ok: false, reason: "confirm", error: "Please confirm the cost.", estimateInr: money.plan.estimateInr };

  const db = studioDb();
  const ins = await db.from("text_edit_revoices").insert({ edit_id: row.id, sentence_from: from, sentence_to: to, new_text: text, voice_id: voice.id, status: "making", created_by: member.id }).select("id").single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not start the new line. Try again." };
  const revoiceId = (ins.data as { id: string }).id;
  const s = cleanSettings(voice.default_settings as Record<string, unknown> | null);
  const files: Record<string, string> = { source: row.source_path };
  if (voice.provider === "chatterbox" && voice.sample_path) files.sample = voice.sample_path;
  const started = await startJob({
    type: "edit.revoice",
    projectId: row.project_id,
    title: `Re-voicing a sentence — ${voice.name}`,
    input: {
      edit_id: row.id,
      revoice_id: revoiceId,
      provider: voice.provider,
      voice: voice.provider_voice_id,
      language: row.language,
      text,
      settings: { speed: s.speed, stability: s.stability, similarity: s.similarity, style: s.style },
      s: row.words[from]!.s,
      e: row.words[to]!.e,
      ...(money.plan.paid ? { pricing: money.plan.pricing, char_budget: money.plan.charBudget } : {}),
    },
    files,
    keys: info.key ? [info.key] : [],
    compute: voiceJobCompute(voice.provider, row.language),
    spend: money.plan.paid ? money.spend : null,
    actor: actorOf(member),
  });
  if (!started.ok) {
    await db.from("text_edit_revoices").delete().eq("id", revoiceId);
    if (started.reason === "cap_reached") return { ok: false, reason: "cap_reached", error: started.videoCap ? started.message : capReachedText((await getSettings()).budget_cap_inr) };
    return { ok: false, reason: started.reason === "not_connected" ? "not_connected" : undefined, error: started.message };
  }
  await db.from("text_edit_revoices").update({ job_id: started.jobId, cost_inr: money.plan.paid ? money.plan.estimateInr : 0 }).eq("id", revoiceId);
  return { ok: true, data: { revoiceId, jobId: started.jobId } };
}

export async function onEditRevoiceComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const id = String(job.input?.revoice_id ?? "");
  if (!UUID.test(id)) return;
  const path = ownPath(job, result.audio_path);
  const words = Array.isArray(result.words) ? (result.words as { w: string; s: number; e: number }[]).filter((w) => typeof w?.w === "string").map((w) => ({ w: w.w.slice(0, 60), s: Number(w.s) || 0, e: Number(w.e) || 0 })) : [];
  await studioDb()
    .from("text_edit_revoices")
    .update({ status: path ? "ready" : "failed", audio_path: path, duration_seconds: num(result.duration), words, cost_inr: num(result.cost_inr) ?? 0 })
    .eq("id", id);
}

/** "Use it": an upload gets the new line in its keep ranges; a built video gets it in its voiceover (Phase 5 splice). */
export async function putRevoiceIn(member: Member, editId: string, revoiceId: string): Promise<Ok<{ state?: TextEditState; jobId?: string }> | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  const db = studioDb();
  const r = ((await db.from("text_edit_revoices").select(REVOICE_COLUMNS).eq("id", revoiceId).eq("edit_id", row.id).maybeSingle()).data ?? null) as RevoiceRow | null;
  if (!r || r.status !== "ready" || !r.audio_path || !(Number(r.duration_seconds) > 0)) return { ok: false, error: "Make the new line first." };
  if (fileGone(await fileState(r.audio_path))) return { ok: false, error: "The new line was deleted by the 10-day cleanup. Make it again." };

  if (row.source_kind === "render" && row.project_id) {
    const vo = await getCurrentVoiceover(row.project_id);
    const align = await getAlignment(row.project_id);
    if (!vo || !align || align.voiceover_id !== vo.id) return { ok: false, error: "Check the voiceover first." };
    const eff = effectiveSentences(align.sentences, align.overrides);
    const found = voiceoverSentenceFor(eff, row.words, r.sentence_from, r.sentence_to);
    if (!found.ok) return { ok: false, error: found.error };
    const hit = found.index;
    const done = await startSplice(member, vo.id, hit, { linePath: r.audio_path, bytes: 0, contentType: "audio/wav" });
    if (!done.ok) return done;
    await db.from("text_edit_revoices").update({ status: "used" }).eq("id", r.id);
    const plan = await db.from("scene_plans").select("id").eq("project_id", row.project_id).order("version", { ascending: false }).limit(1);
    const planId = ((plan.data ?? []) as { id: string }[])[0]?.id;
    const scenes = planId ? (((await db.from("scenes").select("idx, t0, t1").eq("plan_id", planId)).data ?? []) as { idx: number; t0: number; t1: number }[]) : [];
    const hit2 = scenesFor(scenes, Number(eff[hit]!.t0) || 0, Number(eff[hit]!.t1) || 0).sort((a, b) => a - b);
    const which = hit2.length ? (hit2.length === 1 ? `scene ${hit2[0]}` : `scenes ${hit2[0]}–${hit2[hit2.length - 1]}`) : "the scenes under it";
    await addActivity(row.project_id, member.id, `${actorOf(member).name} re-voiced line ${hit + 1} in Edit by text — ${which} need a rebuild once the new voiceover is checked.`).catch(() => undefined);
    return { ok: true, data: { jobId: done.data!.jobId }, message: `The new line goes into the voiceover. Check it on the Voice tab, then rebuild ${which}.` };
  }

  const state = stateOf(row);
  const next = state.revoices.filter((x) => x.to < r.sentence_from || x.from > r.sentence_to);
  next.push({ id: r.id, from: r.sentence_from, to: r.sentence_to, d: Number(r.duration_seconds) });
  next.sort((a, b) => a.from - b.from);
  // The re-voiced words are no longer cut (the new line replaces them).
  const before = state;
  const patch: StatePatch = { revoices: next };
  await writeOp(row, member, patch, `Re-voice “${r.new_text.slice(0, 40)}”`);
  await db.from("text_edit_revoices").update({ status: "used" }).eq("id", r.id);
  return { ok: true, data: { state: applyStatePatch(before, patch) }, message: "New line in. Play to hear it." };
}

// ---------------------------------------------------------------- export

/**
 * A built video's words in the same order as the voiceover timings, so the Phase 12 caption word fixes (keyed by
 * word number) reach its burned captions and SRT too; a fix made in this edit still wins. Stale fixes are ignored.
 */
async function withCaptionFixes(row: TextEditRow): Promise<TextWord[]> {
  if (row.source_kind !== "render" || !row.project_id) return row.words;
  const fixes = await captionFixesOf(row.project_id);
  if (!Object.keys(fixes).length) return row.words;
  return fixedWords(row.words, fixes).map(({ w, s, e }) => ({ w, s, e }));
}

export async function startExport(member: Member, editId: string, o: { srt: boolean; privateChecked: boolean }): Promise<Ok<{ exportId: string; jobId: string }> | Fail> {
  const row = await getEdit(editId);
  if (!row) return NOT_HERE;
  const why = editable(row);
  if (why) return { ok: false, error: why };
  if (row.status === "exporting") {
    const running = await studioDb().from("text_edit_exports").select("job_id").eq("edit_id", row.id).eq("status", "exporting").limit(1);
    const jid = ((running.data ?? []) as { job_id: string | null }[])[0]?.job_id;
    const j = jid ? await loadJob(jid).catch(() => null) : null;
    if (j && (j.status === "queued" || j.status === "running")) return { ok: false, error: "An export is already running." };
  }
  if (!row.source_path || fileGone(await fileState(row.source_path))) return { ok: false, error: "This recording was deleted by the 10-day cleanup. Upload it again — your cuts are saved." };
  if (row.source_kind === "upload" && !row.private_checked_at && !o.privateChecked) return { ok: false, error: "Tick that you checked the recording for private details first." };
  const state = stateOf(row);
  const k = keepRanges({ words: row.words, pauses: row.pauses, duration: Number(row.duration_seconds) || 0, state });
  if (!k.segments.length || k.total < 1) return { ok: false, error: "Everything is cut. Restore some words first." };
  const db = studioDb();
  const revoiceRows = state.revoices.length ? (((await db.from("text_edit_revoices").select(REVOICE_COLUMNS).in("id", state.revoices.map((r) => r.id))).data ?? []) as RevoiceRow[]) : [];
  const files: Record<string, string> = { source: row.source_path };
  const revoices = [];
  for (const r of state.revoices) {
    const rr = revoiceRows.find((x) => x.id === r.id);
    if (!rr?.audio_path || fileGone(await fileState(rr.audio_path))) return { ok: false, error: "A re-voiced line was deleted by the 10-day cleanup. Undo it or make it again." };
    files[`rv_${r.id}`] = rr.audio_path;
    revoices.push({ ...r, words: rr.words ?? [] });
  }
  let captions: Record<string, unknown> | null = null;
  if (row.burn_captions) {
    const styles = await listCaptionStyles();
    const style = styles.find((s) => s.id === row.caption_style_id) ?? styles[0];
    if (style) captions = { burn: true, style: style.config, style_slug: style.slug, options: toStored(readOptions(row.caption_options, style.config)) };
  }
  if (row.source_kind === "upload" && !row.private_checked_at) await patchEdit(row.id, { private_checked_by: member.id, private_checked_at: new Date().toISOString() });
  const ins = await db.from("text_edit_exports").insert({ edit_id: row.id, status: "exporting", cuts: k.cuts, burn_captions: Boolean(captions), created_by: member.id }).select("id").single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not start the export. Try again." };
  const exportId = (ins.data as { id: string }).id;
  const started = await startJob({
    type: "edit.export",
    projectId: row.project_id,
    title: `Exporting ${row.name || "the edit"}`,
    input: {
      edit_id: row.id,
      export_id: exportId,
      words: fixedText(await withCaptionFixes(row), state.fixes).map(({ w, s, e }) => ({ w, s, e })),
      pauses: row.pauses,
      state: { cut: state.cut, short: state.short, revoices },
      duration: Number(row.duration_seconds) || 0,
      srt: o.srt,
      ...(captions ? { captions } : {}),
    },
    files,
    actor: actorOf(member),
  });
  if (!started.ok) {
    await db.from("text_edit_exports").delete().eq("id", exportId);
    return { ok: false, error: started.message, reason: started.reason === "not_connected" ? "not_connected" : undefined };
  }
  await db.from("text_edit_exports").update({ job_id: started.jobId }).eq("id", exportId);
  await patchEdit(row.id, { status: "exporting" });
  return { ok: true, data: { exportId, jobId: started.jobId } };
}

export async function onEditExportComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const exportId = String(job.input?.export_id ?? "");
  const editId = String(job.input?.edit_id ?? "");
  if (!UUID.test(exportId) || !UUID.test(editId)) return;
  const video = ownPath(job, result.video_path);
  const checks = Array.isArray(result.auto_checks) ? (result.auto_checks as { key: string; ok: boolean; line: string }[]).slice(0, 10) : [];
  await studioDb()
    .from("text_edit_exports")
    .update({
      status: video ? "ready" : "failed",
      video_path: video,
      srt_path: ownPath(job, result.srt_path),
      duration_seconds: num(result.duration_video),
      duration_audio: num(result.duration_audio),
      lufs: num(result.lufs),
      true_peak_db: num(result.true_peak_db),
      cuts: Math.max(0, Math.round(num(result.cuts) ?? 0)),
      auto_checks: checks,
      // Shorts (Phase 14) cut exports at their own pauses, on the export's timeline.
      words: Array.isArray(result.words)
        ? (result.words as TextWord[])
            .filter((w) => w && typeof w.w === "string" && Number.isFinite(Number(w.s)) && Number.isFinite(Number(w.e)))
            .slice(0, 60_000)
            .map((w) => ({ w: String(w.w).slice(0, 60), s: Number(w.s), e: Number(w.e) }))
        : [],
      pauses: Array.isArray(result.pauses)
        ? (result.pauses as unknown[])
            .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number(p[1]) > Number(p[0]))
            .slice(0, 60_000)
            .map(([a, b]) => [Number(a), Number(b)])
        : [],
    })
    .eq("id", exportId);
  await patchEdit(editId, { status: video ? "exported" : "ready" });
}

/** A failed export frees the edit again (the job card says what failed and what to try). */
export async function settleFailedExports(row: TextEditRow): Promise<void> {
  if (row.status !== "exporting") return;
  const db = studioDb();
  const { data } = await db.from("text_edit_exports").select("id, job_id").eq("edit_id", row.id).eq("status", "exporting");
  let still = false;
  for (const x of (data ?? []) as { id: string; job_id: string | null }[]) {
    const j = x.job_id ? await loadJob(x.job_id).catch(() => null) : null;
    if (!j || j.status === "failed" || j.status === "cancelled") await db.from("text_edit_exports").update({ status: "failed" }).eq("id", x.id);
    else still = true;
  }
  if (!still) await patchEdit(row.id, { status: "ready" });
}
