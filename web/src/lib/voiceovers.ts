import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { logTransfer } from "@/lib/transfer-log";
import { startJob, loadJob } from "@/lib/jobs";
import { getChannelById } from "@/lib/channels";
import { getProject, updateProject } from "@/lib/projects";
import { addActivity, getSteps, setStep, type Actor } from "@/lib/steps";
import { registerFile } from "@/lib/storage";
import { listPronunciations } from "@/lib/voices";
import { jobTypeDef } from "@/lib/job-types";
import { jobFolder, pathInFolder, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { isStudioPath } from "@/lib/media-paths";
import type { Member } from "@/lib/members";
import type { Channel } from "@/lib/channels-core";
import type { Project } from "@/lib/projects-core";
import {
  VOICEOVER_COLUMNS,
  acceptSummary,
  canAccept,
  checkRows,
  replaceInScript,
  scriptFromWords,
  statusOf,
  type IntakeReport,
  type UnmatchedRun,
  type VoiceoverRow,
} from "@/lib/voiceover-core";
import { AUTO_PASSED } from "@/lib/auto/voice-check-core";
import { effectiveSentences, sentencesWithWords, type Sentence, type ChapterRow, type ChapterSeed, carryManualChapters } from "@/lib/timings-core";

/** Voiceover check, sentence timing and line replacement (Phase 5). Every function checks its inputs; callers check login. */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data?: T; message?: string };

const NOT_HERE: Fail = { ok: false, error: "That voiceover is not here." };

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

function ownPath(job: JobRow, path: unknown): string | null {
  const def = jobTypeDef(job.type);
  if (typeof path !== "string" || !def || !isStudioPath(path)) return null;
  return pathInFolder(path, jobFolder(job, def)) ? path : null;
}

const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------- reads

export async function getVoiceover(id: string): Promise<VoiceoverRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("voiceovers").select(VOICEOVER_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the voiceover");
  return (data as VoiceoverRow | null) ?? null;
}

export async function getCurrentVoiceover(projectId: string): Promise<VoiceoverRow | null> {
  const { data, error } = await studioDb()
    .from("voiceovers")
    .select(VOICEOVER_COLUMNS)
    .eq("project_id", projectId)
    .eq("is_current", true)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error("Could not read the voiceover");
  return ((data ?? []) as VoiceoverRow[])[0] ?? null;
}

async function patchVoiceover(id: string, patch: Partial<VoiceoverRow>): Promise<void> {
  const { error } = await studioDb().from("voiceovers").update(patch).eq("id", id);
  if (error) throw new Error("Could not save the voiceover");
}

type FileState = { id: string; expires_at: string | null; deleted_at: string | null } | null;

export async function fileState(path: string | null): Promise<FileState> {
  if (!path) return null;
  const { data } = await studioDb().from("media_files").select("id, expires_at, deleted_at").eq("path", path).maybeSingle();
  return (data as FileState) ?? null;
}

export function fileGone(f: FileState, now = Date.now()): boolean {
  return !f || Boolean(f.deleted_at) || Boolean(f.expires_at && new Date(f.expires_at).getTime() <= now);
}

/** Signed 1-hour link for a stored file by its path (only if it still exists). */
export async function signedUrlFor(path: string | null, downloadName?: string): Promise<string | null> {
  const f = await fileState(path);
  if (!path || fileGone(f)) return null;
  const s = downloadName ? await studioDb().bucket().createSignedUrl(path, 3600, { download: downloadName }) : await studioDb().bucket().createSignedUrl(path, 3600);
  if (s.error || !s.data) return null;
  await logTransfer({ who: "browser", path });
  return s.data.signedUrl;
}

async function brandMap(channelId: string): Promise<Record<string, string>> {
  const prons = await listPronunciations(channelId);
  return Object.fromEntries(prons.map((p) => [p.written, p.spoken]));
}

// ---------------------------------------------------------------- steps

/** A check rule failed (e.g. too short): the step is failed once, never retried automatically (it would fail the same way). */
async function failStep(projectId: string, no: number, what: string, tryText: string, actor: Actor): Promise<void> {
  await setStep(projectId, no, "failed", undefined, { actor, failWhat: what, failTry: tryText, noRetry: true });
}

/** A new or replaced voiceover re-opens steps 2–3 (step 10 wiring). Later built items compare against voiceover_changed_at. */
export async function reopenVoiceSteps(projectId: string, actor: Actor, why: string): Promise<boolean> {
  const steps = await getSteps(projectId);
  let reopened = false;
  for (const no of [2, 3]) {
    const s = steps.find((x) => x.step_no === no);
    if (s && s.state !== "todo" && s.state !== "running") {
      await setStep(projectId, no, "todo", why, { actor, activity: null });
      reopened = true;
    }
  }
  return reopened;
}

/** Step 3 ticks itself when the clean transcript has nothing left to check and the voiceover is accepted. */
async function autoTickStep3(projectId: string, actor: Actor): Promise<void> {
  const vo = await getCurrentVoiceover(projectId);
  if (!vo?.accepted_at) return;
  const { data } = await studioDb().from("subtitle_texts").select("issues").eq("project_id", projectId).maybeSingle();
  const issues = ((data as { issues: { kind: string }[] } | null)?.issues ?? []) as { kind: string }[];
  if (!data || issues.some((i) => i.kind === "check")) return;
  const steps = await getSteps(projectId);
  const s3 = steps.find((s) => s.step_no === 3);
  if (s3 && (s3.state === "todo" || s3.state === "failed")) {
    await setStep(projectId, 3, "done", "Clean transcript ready, no issues left.", { actor });
  }
}

// ---------------------------------------------------------------- new voiceover + intake

type Ctx = { project: Project; channel: Channel };

async function ctxFor(projectId: string): Promise<Ctx | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const channel = await getChannelById(project.channel_id);
  return channel ? { project, channel } : null;
}

export async function startIntake(vo: Pick<VoiceoverRow, "id" | "original_path">, ctx: Ctx, actor: Actor): Promise<Ok<{ jobId: string }> | Fail> {
  const r = await startJob({
    type: "voice.intake",
    projectId: ctx.project.id,
    title: "Checking the voiceover",
    // Test videos skip the channel's minimum length (Phase 17).
    input: { voiceover_id: vo.id, language: ctx.channel.language, min_seconds: ctx.project.is_test ? 0 : ctx.channel.min_length_seconds },
    files: { audio: vo.original_path },
    actor,
  });
  if (!r.ok) return { ok: false, error: r.message };
  await patchVoiceover(vo.id, { job_id: r.jobId });
  return { ok: true, data: { jobId: r.jobId } };
}

/** Records a voiceover for the video (upload or a Voice Studio take), makes it current and starts the check. */
export async function addVoiceover(
  actor: Actor,
  projectId: string,
  v: { source: "upload" | "take"; path: string; name: string; takeId?: string | null },
): Promise<Ok<{ voiceoverId: string; jobId: string | null }> | Fail> {
  const ctx = await ctxFor(projectId);
  if (!ctx) return { ok: false, error: "That video is not here." };
  const db = studioDb();
  await db.from("voiceovers").update({ is_current: false }).eq("project_id", projectId).eq("is_current", true);
  const report: IntakeReport = { minSeconds: ctx.project.is_test ? 0 : ctx.channel.min_length_seconds, channelName: ctx.channel.name };
  const { data, error } = await db
    .from("voiceovers")
    .insert({
      project_id: projectId,
      source: v.source,
      take_id: v.takeId ?? null,
      name: v.name.slice(0, 200),
      original_path: v.path,
      intake_status: "checking",
      intake_report: report,
      is_current: true,
      created_by: actor?.id ?? null,
    })
    .select(VOICEOVER_COLUMNS)
    .single();
  if (error || !data) return { ok: false, error: "Could not save the voiceover. Try again." };
  const vo = data as VoiceoverRow;
  await db.from("projects").update({ voiceover_changed_at: new Date().toISOString() }).eq("id", projectId);
  const reopened = await reopenVoiceSteps(projectId, actor, "New voiceover — check it again.");
  await addActivity(projectId, actor?.id ?? null, `${actor?.name ?? "The studio"} added a voiceover (${vo.name || "untitled"}).${reopened ? " Steps 2 and 3 are open again." : ""}`);
  const started = await startIntake(vo, ctx, actor);
  if (!started.ok) return { ok: true, data: { voiceoverId: vo.id, jobId: null }, message: started.error };
  return { ok: true, data: { voiceoverId: vo.id, jobId: started.data!.jobId } };
}

/** Upload path: the browser stored the file with a signed upload; record it and start the check. */
export async function addUploadedVoiceover(member: Member, projectId: string, f: { path: string; bytes: number; name: string; contentType: string | null }) {
  await registerFile({ path: f.path, kind: "voiceover", retention: "working", projectId, bytes: f.bytes, contentType: f.contentType, userId: member.id });
  return addVoiceover(actorOf(member), projectId, { source: "upload", path: f.path, name: f.name });
}

/** "Check again" on the current voiceover. */
export async function checkAgain(member: Member, voiceoverId: string): Promise<Ok<{ jobId: string }> | Fail> {
  const vo = await getVoiceover(voiceoverId);
  if (!vo) return NOT_HERE;
  const ctx = await ctxFor(vo.project_id);
  if (!ctx) return NOT_HERE;
  if (fileGone(await fileState(vo.original_path))) return { ok: false, error: "This voiceover was deleted by the 10-day cleanup. Upload it again to continue." };
  await patchVoiceover(vo.id, {
    intake_status: "checking",
    intake_report: { minSeconds: ctx.project.is_test ? 0 : ctx.channel.min_length_seconds, channelName: ctx.channel.name, rerecord: vo.intake_report?.rerecord ?? [] },
    accepted_at: null,
    accepted_by: null,
  });
  return startIntake(vo, ctx, actorOf(member));
}

/** voice.intake finished: save the measures and heard words, then time the sentences. */
export async function onIntakeComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const vo = await getVoiceover(String(job.input?.voiceover_id ?? result.voiceover_id ?? ""));
  if (!vo) return;
  const ctx = await ctxFor(vo.project_id);
  if (!ctx) return;
  const db = studioDb();
  const words = (Array.isArray(result.words) ? result.words : []) as { w: string; s: number; e: number; p?: number }[];
  const duration = numOrNull(result.duration);
  const report: IntakeReport = {
    ...(vo.intake_report ?? {}),
    minSeconds: ctx.project.is_test ? 0 : ctx.channel.min_length_seconds,
    channelName: ctx.channel.name,
    tooShort: !ctx.project.is_test && duration !== null && ctx.channel.min_length_seconds > 0 && duration <= ctx.channel.min_length_seconds,
    aligned: false,
    alignFailed: false,
    unmatchedRuns: [],
  };

  // No script (project started from a voiceover): the heard text becomes the script (Assumed A5.3).
  if (!ctx.project.script_text.trim() && words.length) {
    const script = scriptFromWords(words);
    await updateProject(ctx.project.id, { script_text: script, script_version: ctx.project.script_version + 1 });
    ctx.project = { ...ctx.project, script_text: script, script_version: ctx.project.script_version + 1 };
    report.scriptFromVoice = true;
    await addActivity(ctx.project.id, null, "The script was made from the voiceover. Read it once and fix names.");
  }

  const patch: Partial<VoiceoverRow> = {
    wav_path: ownPath(job, result.wav_path) ?? vo.wav_path,
    duration_seconds: duration,
    lufs: numOrNull(result.lufs),
    true_peak_db: numOrNull(result.true_peak_db),
    clip_points: (Array.isArray(result.clip_points) ? result.clip_points : []) as VoiceoverRow["clip_points"],
    long_silences: (Array.isArray(result.long_silences) ? result.long_silences : []) as VoiceoverRow["long_silences"],
    pauses: (Array.isArray(result.pauses) ? result.pauses : []) as VoiceoverRow["pauses"],
    peaks: Array.isArray(result.peaks) ? (result.peaks as unknown[]).slice(0, 400).map((p) => Math.max(0, Math.min(1, Number(p) || 0))) : null,
    peaks_path: ownPath(job, result.peaks_path) ?? null,
    intake_report: report,
  };
  patch.intake_status = statusOf(checkRows({ ...vo, ...patch } as VoiceoverRow));
  await patchVoiceover(vo.id, patch);
  await db.from("transcripts").insert({
    voiceover_id: vo.id,
    language: result.language === "ta" ? "ta" : "en-US",
    model: typeof result.model === "string" ? result.model.slice(0, 60) : "",
    words: words.slice(0, 40_000),
    text: typeof result.text === "string" ? result.text.slice(0, 400_000) : "",
  });

  const actor: Actor = null;
  if (report.tooShort && duration !== null) {
    const rows = checkRows({ ...vo, ...patch } as VoiceoverRow);
    const line = rows.find((r) => r.id === "length")?.line ?? "This voiceover is too short.";
    await failStep(vo.project_id, 2, line.replace(/ Add lines or re-record\.$/, ""), "Add lines or re-record, then upload the new voiceover.", actor);
  }
  await startAlign(vo.project_id, actor);
}

// ---------------------------------------------------------------- alignment

type AlignmentRow = {
  id: string;
  project_id: string;
  voiceover_id: string;
  script_version: number;
  sentences: Sentence[];
  match_percent: number | null;
  unmatched_runs: UnmatchedRun[];
  overrides: Record<string, number>;
  pauses: [number, number][];
  duration_seconds: number | null;
  srt: string;
  created_at: string;
};
export const ALIGNMENT_COLUMNS = "id, project_id, voiceover_id, script_version, sentences, match_percent, unmatched_runs, overrides, pauses, duration_seconds, srt, created_at";
export type { AlignmentRow };

export async function getAlignment(projectId: string): Promise<AlignmentRow | null> {
  const { data, error } = await studioDb().from("alignments").select(ALIGNMENT_COLUMNS).eq("project_id", projectId).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error("Could not read the timings");
  return ((data ?? []) as AlignmentRow[])[0] ?? null;
}

export async function getChapters(projectId: string): Promise<ChapterRow[]> {
  const { data, error } = await studioDb().from("chapters").select("id, no, title, sentence_index, t0, source").eq("project_id", projectId).order("no");
  if (error) throw new Error("Could not read the chapters");
  return (data ?? []) as ChapterRow[];
}

/** Rewrites a project's chapters in time order (numbers 1..n), with times from the effective sentences. */
export async function writeChapters(projectId: string, seeds: ChapterSeed[], eff: Sentence[]): Promise<void> {
  const db = studioDb();
  const sorted = [...seeds].filter((c) => eff[c.sentence_index]).sort((a, b) => a.sentence_index - b.sentence_index);
  const { error: delErr } = await db.from("chapters").delete().eq("project_id", projectId);
  if (delErr) throw new Error("Could not save the chapters");
  if (!sorted.length) return;
  const { error } = await db.from("chapters").insert(
    sorted.map((c, k) => ({
      project_id: projectId,
      no: k + 1,
      title: c.title.slice(0, 100),
      sentence_index: c.sentence_index,
      t0: c.sentence_index === 0 ? 0 : (eff[c.sentence_index]?.t0 ?? 0),
      source: c.source,
    })),
  );
  if (error) throw new Error("Could not save the chapters");
}

/** Starts align.run for the current voiceover against the current script. */
export async function startAlign(projectId: string, actor: Actor): Promise<Ok<{ jobId: string }> | Fail> {
  const ctx = await ctxFor(projectId);
  if (!ctx) return { ok: false, error: "That video is not here." };
  const vo = await getCurrentVoiceover(projectId);
  if (!vo || vo.duration_seconds == null) return { ok: false, error: "Check the voiceover first." };
  const { data } = await studioDb().from("transcripts").select("words").eq("voiceover_id", vo.id).order("created_at", { ascending: false }).limit(1);
  const words = ((data ?? []) as { words: unknown[] }[])[0]?.words ?? [];
  if (!words.length) return { ok: false, error: "Check the voiceover first." };
  if (!ctx.project.script_text.trim()) return { ok: false, error: "Paste the script first." };
  const prev = await getAlignment(projectId);
  // Nudged times stay when the voiceover and script are the same as last time.
  const overrides = prev && prev.voiceover_id === vo.id && prev.script_version === ctx.project.script_version ? prev.overrides : {};
  // Fix 22: the worker measures the short pauses again from the voice file while it is still kept (24 hours).
  const files: Record<string, string> = vo.wav_path && !fileGone(await fileState(vo.wav_path)) ? { audio: vo.wav_path } : {};
  const r = await startJob({
    type: "align.run",
    projectId,
    title: "Timing every sentence",
    input: {
      voiceover_id: vo.id,
      script: ctx.project.script_text,
      script_version: ctx.project.script_version,
      words,
      pauses: vo.pauses,
      duration: Number(vo.duration_seconds),
      language: ctx.channel.language,
      brand_map: await brandMap(ctx.channel.id),
      brand_terms: ctx.channel.brand_terms,
      overrides,
    },
    files,
    actor,
  });
  if (!r.ok) return { ok: false, error: r.message };
  await patchVoiceover(vo.id, { job_id: r.jobId });
  return { ok: true, data: { jobId: r.jobId } };
}

/**
 * The script changed after the voiceover (step 10 wiring): the voiceover must be checked and accepted again,
 * built items made from the old timings are out of date, and the sentences are timed again against the new script.
 */
export async function onScriptChanged(projectId: string, actor: Actor): Promise<{ aligning: boolean; message?: string }> {
  const vo = await getCurrentVoiceover(projectId);
  if (!vo) return { aligning: false };
  await patchVoiceover(vo.id, {
    accepted_at: null,
    accepted_by: null,
    intake_report: { ...(vo.intake_report ?? {}), aligned: false, alignFailed: false, unmatchedRuns: [], rerecord: [] },
    intake_status: vo.duration_seconds == null ? vo.intake_status : "checking",
  });
  await studioDb().from("projects").update({ voiceover_changed_at: new Date().toISOString() }).eq("id", projectId);
  if (vo.duration_seconds == null) return { aligning: false };
  const r = await startAlign(projectId, actor);
  return r.ok ? { aligning: true } : { aligning: false, message: r.error };
}

/**
 * Fix 22: the pauses the cuts were checked against (the voice's pauses plus the word gaps the worker cut in), so the
 * scene plan's "cut on a pause" check sees the same list. Null when the worker sent none (older worker).
 */
export function alignPauses(raw: unknown): [number, number][] | null {
  if (!Array.isArray(raw)) return null;
  const out: [number, number][] = [];
  for (const p of raw.slice(0, 5000)) {
    if (!Array.isArray(p) || p.length !== 2) continue;
    const a = Number(p[0]);
    const b = Number(p[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a && a >= 0) out.push([a, b]);
  }
  return out.length ? out : null;
}

/** align.run finished: keep the timing map, chapters, clean transcript and subtitles; fill row 4 of the check. */
export async function onAlignComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const vo = await getVoiceover(String(job.input?.voiceover_id ?? ""));
  if (!vo) return;
  const db = studioDb();
  const projectId = vo.project_id;
  const prev = await getAlignment(projectId);
  const prevChapters = await getChapters(projectId);
  const sentences = sentencesWithWords(
    (Array.isArray(result.sentences) ? result.sentences : []) as Sentence[],
    (Array.isArray(result.words) ? result.words : []) as { w: string; s: number; e: number; i: number }[],
  );
  const runs = (Array.isArray(result.unmatched_runs) ? result.unmatched_runs : []).slice(0, 200) as UnmatchedRun[];
  const overrides = (job.input?.overrides ?? {}) as Record<string, number>;
  const { error } = await db.from("alignments").insert({
    project_id: projectId,
    voiceover_id: vo.id,
    script_version: Number(result.script_version ?? job.input?.script_version ?? 1),
    sentences,
    match_percent: numOrNull(result.match_percent),
    unmatched_runs: runs,
    overrides,
    pauses: alignPauses(result.pauses) ?? vo.pauses,
    duration_seconds: numOrNull(result.duration) ?? vo.duration_seconds,
    srt: typeof result.srt === "string" ? result.srt.slice(0, 2_000_000) : "",
  });
  if (error) throw new Error("Could not save the timings");

  // Chapters: headings from the script, plus chapter starts set by hand that still match a sentence.
  const heading = (Array.isArray(result.chapters) ? result.chapters : []) as { title: string; sentence_index: number }[];
  const eff = effectiveSentences(sentences, overrides);
  const chapters = carryManualChapters(
    heading.map((c) => ({ title: String(c.title ?? "").slice(0, 100), sentence_index: Number(c.sentence_index), source: "heading" as const })),
    prevChapters,
    prev?.sentences ?? [],
    eff,
  );
  await writeChapters(projectId, chapters, eff);

  await db.from("subtitle_texts").upsert(
    {
      project_id: projectId,
      clean_text: typeof result.clean_text === "string" ? result.clean_text.slice(0, 400_000) : "",
      issues: Array.isArray(result.issues) ? (result.issues as unknown[]).slice(0, 200) : [],
      edited_by: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "project_id" },
  );

  const report: IntakeReport = {
    ...(vo.intake_report ?? {}),
    aligned: true,
    alignFailed: false,
    matchPercent: numOrNull(result.match_percent),
    heardPercent: numOrNull(result.heard_percent),
    unmatchedRuns: runs,
  };
  const status = statusOf(checkRows({ ...vo, intake_report: report }));
  await patchVoiceover(vo.id, { intake_report: report, intake_status: status });
  await autoTickStep3(projectId, null);
}

// ---------------------------------------------------------------- accept, changed lines

/**
 * Accept voiceover (step 2). `automatic` (Phase A2): an automatic video's checker passed it for the owner who started
 * the run; the step summary and the check card say "Passed the automatic check" instead of "listened".
 */
export async function acceptVoiceover(member: Member, voiceoverId: string, listened: boolean, override = false, automatic?: { summary: string }): Promise<Ok | Fail> {
  const vo = await getVoiceover(voiceoverId);
  if (!vo || !vo.is_current) return NOT_HERE;
  if (fileGone(await fileState(vo.original_path))) return { ok: false, error: "This voiceover was deleted by the 10-day cleanup. Upload it again to continue." };
  const rows = checkRows(vo);
  const steps = await getSteps(vo.project_id);
  // Only the owner can use a voiceover that failed a rule: by ticking "Use it anyway" or by marking step 2 done.
  const ownerOverride = member.role === "owner" && (override || steps.find((s) => s.step_no === 2)?.state === "done");
  const can = canAccept(rows, listened, { ownerOverride });
  if (!can.ok) return { ok: false, error: can.reason };
  const actor = actorOf(member);
  await patchVoiceover(vo.id, {
    accepted_by: member.id,
    accepted_at: new Date().toISOString(),
    intake_report: { ...vo.intake_report, listened, ...(automatic ? { autoCheck: AUTO_PASSED } : {}) },
  });
  const overridden = rows.some((r) => r.level === "bad");
  const summary = automatic
    ? `${automatic.summary}. ${AUTO_PASSED}`
    : overridden
      ? `${acceptSummary(Number(vo.duration_seconds ?? 0), rows)}; used by the owner although it failed the length check`
      : acceptSummary(Number(vo.duration_seconds ?? 0), rows);
  if (steps.find((s) => s.step_no === 2)?.state !== "done") await setStep(vo.project_id, 2, "done", summary, { actor });
  await autoTickStep3(vo.project_id, actor);
  return { ok: true, message: summary + "." };
}

function runAt(vo: VoiceoverRow, index: number): UnmatchedRun | null {
  const runs = vo.intake_report?.unmatchedRuns ?? [];
  return Number.isInteger(index) && index >= 0 && index < runs.length ? runs[index]! : null;
}

/** "Update script to what was said": the changed words become what was heard; the timings run again. */
export async function updateScriptToHeard(member: Member, voiceoverId: string, runIndex: number): Promise<Ok | Fail> {
  const vo = await getVoiceover(voiceoverId);
  if (!vo || !vo.is_current) return NOT_HERE;
  const run = runAt(vo, runIndex);
  if (!run) return { ok: false, error: "That line is not here any more. Reload the page." };
  if (!run.heard.trim()) return { ok: false, error: "Nothing was heard for this line. Re-record it instead." };
  const project = await getProject(vo.project_id);
  if (!project) return NOT_HERE;
  const next = replaceInScript(project.script_text, run.script, run.heard);
  if (next === null) return { ok: false, error: "That line was not found in the script. It may have been edited — press Check again." };
  const version = project.script_version + 1;
  await updateProject(project.id, { script_text: next, script_version: version });
  const actor = actorOf(member);
  await addActivity(project.id, member.id, `${actor.name} changed a script line to what was said in the voiceover (version ${version}).`);
  const r = await startAlign(project.id, actor);
  return r.ok ? { ok: true, message: "Script updated. Timing the sentences again." } : { ok: true, message: `Script updated. ${r.error}` };
}

export async function markRerecord(member: Member, voiceoverId: string, runIndex: number): Promise<Ok | Fail> {
  const vo = await getVoiceover(voiceoverId);
  if (!vo || !vo.is_current) return NOT_HERE;
  const run = runAt(vo, runIndex);
  if (!run) return { ok: false, error: "That line is not here any more. Reload the page." };
  const first = run.sentences[0] ?? 0;
  const list = Array.from(new Set([...(vo.intake_report?.rerecord ?? []), first]));
  await patchVoiceover(vo.id, { intake_report: { ...vo.intake_report, rerecord: list } });
  await addActivity(vo.project_id, member.id, `${actorOf(member).name} will re-record line ${first + 1}.`);
  return { ok: true, message: "Noted. Use “Replace this line's audio” when the new recording is ready." };
}

// ---------------------------------------------------------------- one-line replacement (voice.splice)

const FREE_FALLBACK = { provider: "kokoro", voice: "af_heart" };

async function freeVoiceFor(vo: VoiceoverRow, channel: Channel): Promise<{ provider: string; voice: string; name: string; settings: Record<string, unknown> }> {
  const db = studioDb();
  const ids: string[] = [];
  if (vo.take_id) {
    const { data } = await db.from("voice_takes").select("voice_id").eq("id", vo.take_id).maybeSingle();
    const id = (data as { voice_id: string | null } | null)?.voice_id;
    if (id) ids.push(id);
  }
  if (channel.default_voice_id) ids.push(channel.default_voice_id);
  for (const id of ids) {
    const { data } = await db.from("voices").select("provider, provider_voice_id, name, is_paid, default_settings, language").eq("id", id).maybeSingle();
    const v = data as { provider: string; provider_voice_id: string; name: string; is_paid: boolean; default_settings: Record<string, unknown>; language: string } | null;
    if (v && !v.is_paid && v.language === "en-US") return { provider: v.provider, voice: v.provider_voice_id, name: v.name, settings: v.default_settings ?? {} };
  }
  return { ...FREE_FALLBACK, name: "Heart", settings: {} };
}

export async function startSplice(
  member: Member,
  voiceoverId: string,
  sentenceIndex: number,
  how: { linePath: string; bytes: number; contentType: string | null } | { generate: true },
): Promise<Ok<{ jobId: string }> | Fail> {
  const vo = await getVoiceover(voiceoverId);
  if (!vo || !vo.is_current) return NOT_HERE;
  const ctx = await ctxFor(vo.project_id);
  if (!ctx) return NOT_HERE;
  if (!vo.wav_path || fileGone(await fileState(vo.wav_path))) return { ok: false, error: "This voiceover was deleted by the 10-day cleanup. Upload it again to continue." };
  const align = await getAlignment(vo.project_id);
  if (!align || align.voiceover_id !== vo.id) return { ok: false, error: "Wait for the sentence timings first." };
  const eff = effectiveSentences(align.sentences, align.overrides);
  const s = eff[sentenceIndex];
  if (!s) return { ok: false, error: "That line is not here any more. Reload the page." };
  const files: Record<string, string> = { audio: vo.wav_path };
  const input: Record<string, unknown> = { voiceover_id: vo.id, sentence_index: sentenceIndex, cut: [s.t0, s.t1] };
  let compute: "cpu" | "gpu" = "cpu";
  if ("linePath" in how) {
    const shape = new RegExp(`^projects/${vo.project_id}/voiceover_line/[0-9a-f-]{36}\\.(mp3|wav|m4a|webm|ogg)$`);
    // Phase 13: a sentence re-voiced in Edit by text (already recorded as a working file by its job).
    const revoiced = new RegExp(`^projects/${vo.project_id}/revoice_audio/[0-9a-f-]{36}\\.wav$`).test(how.linePath);
    if (!shape.test(how.linePath) && !revoiced) return { ok: false, error: "Upload the line again." };
    if (!revoiced) await registerFile({ path: how.linePath, kind: "voiceover_line", retention: "working", projectId: vo.project_id, bytes: how.bytes, contentType: how.contentType, userId: member.id });
    files.line = how.linePath;
  } else {
    if (ctx.channel.language !== "en-US") return { ok: false, error: "Making a line with a voice works for English videos only. Upload a recording of the line instead." };
    const v = await freeVoiceFor(vo, ctx.channel);
    input.generate = { provider: v.provider, voice: v.voice, text: s.text, settings: v.settings };
    compute = "gpu";
  }
  const r = await startJob({ type: "voice.splice", projectId: vo.project_id, title: `Replacing line ${sentenceIndex + 1}`, input, files, compute, actor: actorOf(member) });
  if (!r.ok) return { ok: false, error: r.message };
  await patchVoiceover(vo.id, { job_id: r.jobId });
  return { ok: true, data: { jobId: r.jobId } };
}

/** voice.splice finished: the spliced file becomes the new current voiceover and is checked again. */
export async function onSpliceComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const vo = await getVoiceover(String(job.input?.voiceover_id ?? ""));
  const path = ownPath(job, result.path);
  if (!vo || !path) return;
  const line = Number(result.sentence_index ?? job.input?.sentence_index ?? 0) + 1;
  const base = vo.name.replace(/ \(line \d+ replaced\)$/, "");
  await addVoiceover(null, vo.project_id, { source: vo.source, takeId: vo.take_id, path, name: `${base} (line ${line} replaced)` });
}

// ---------------------------------------------------------------- the Voice tab's data

export type VoiceoverView = {
  vo: VoiceoverRow;
  /** Step 2 is marked done (the owner's "Mark done" counts as using a failed voiceover anyway). */
  step2Done: boolean;
  expired: boolean;
  expiresAt: string | null;
  job: JobView | null;
  sentences: { i: number; text: string; t0: number; t1: number }[];
};

export async function voiceoverView(projectId: string): Promise<VoiceoverView | null> {
  const vo = await getCurrentVoiceover(projectId);
  if (!vo) return null;
  const [orig, job, align, steps] = await Promise.all([fileState(vo.original_path), vo.job_id ? loadJob(vo.job_id) : Promise.resolve(null), getAlignment(projectId), getSteps(projectId)]);
  const sentences = align && align.voiceover_id === vo.id ? effectiveSentences(align.sentences, align.overrides).map((s) => ({ i: s.i, text: s.text, t0: s.t0, t1: s.t1 })) : [];
  return { vo, step2Done: steps.find((s) => s.step_no === 2)?.state === "done", expired: fileGone(orig), expiresAt: orig?.expires_at ?? null, job: job ? toView(job) : null, sentences };
}

/** True when the browser's upload really landed in storage. */
export async function storageHas(path: string): Promise<boolean> {
  const slash = path.lastIndexOf("/");
  const { data, error } = await studioDb().bucket().list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 1 });
  return !error && Array.isArray(data) && data.some((o: { name: string }) => o.name === path.slice(slash + 1));
}
