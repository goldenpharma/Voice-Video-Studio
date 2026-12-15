import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { rowsByPath } from "@/lib/media-lookup";
import { startJob, loadJob, retryJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { toView, type JobView } from "@/lib/jobs-core";
import type { Member } from "@/lib/members";
import { getProject } from "@/lib/projects";
import { voiceMoney } from "@/lib/voice-money";
import { getVoiceRow, listPronunciations, providerConnections, signedUrlForPath, deleteStoredFiles, type VoiceRow } from "@/lib/voices";
import { chunkScript } from "@/lib/voice-chunking";
import {
  MAX_SCRIPT_CHARS,
  PROVIDERS,
  applyPronunciations,
  capReachedText,
  cleanSettings,
  takeStatusFrom,
  voiceJobCompute,
  type ChunkStatus,
  type ChunkView,
  type TakeStatus,
  type VoiceLanguage,
  type VoiceSettings,
} from "@/lib/voice-core";
import { getSettings } from "@/lib/settings";
import { markTakeDownloaded } from "@/lib/retention";

/** Voice takes: create + generate, redo one paragraph, accept, edit, choose, history, delete. */

export const TAKE_COLUMNS =
  "id, project_id, voice_id, settings, language, script_text, chars, status, wav_path, mp3_path, duration_seconds, peaks, chosen, job_id, cost_inr, created_by, created_at";
export const CHUNK_COLUMNS =
  "id, take_id, idx, paragraph, text, chars, status, audio_path, duration_seconds, md5, heard_text, match_percent, check_note, accepted_by, attempt";

export type TakeRow = {
  id: string;
  project_id: string | null;
  voice_id: string | null;
  settings: Partial<VoiceSettings> | null;
  language: VoiceLanguage;
  script_text: string;
  chars: number;
  status: TakeStatus;
  wav_path: string | null;
  mp3_path: string | null;
  duration_seconds: number | string | null;
  peaks: number[] | null;
  chosen: boolean;
  job_id: string | null;
  cost_inr: number | string;
  created_by: string | null;
  created_at: string;
};

export type ChunkRow = {
  id: string;
  take_id: string;
  idx: number;
  paragraph: number;
  text: string;
  chars: number;
  status: ChunkStatus;
  audio_path: string | null;
  duration_seconds: number | string | null;
  md5: string | null;
  heard_text: string | null;
  match_percent: number | string | null;
  check_note: string | null;
  accepted_by: string | null;
  attempt: number;
};

export type TakeView = {
  id: string;
  projectId: string | null;
  voice: { id: string; name: string; provider: string } | null;
  language: VoiceLanguage;
  settings: VoiceSettings;
  status: TakeStatus;
  chars: number;
  duration: number | null;
  peaks: number[];
  chosen: boolean;
  costInr: number;
  hasFull: boolean;
  expiresAt: string | null;
  /** When the full take was first downloaded; until then it is kept (keep rule 3). */
  downloadedAt: string | null;
  createdAt: string;
  chunks: ChunkView[];
  job: Pick<JobView, "id" | "status" | "percent" | "message" | "errorWhat" | "errorTry"> | null;
};

export type TakeSummary = {
  id: string;
  firstWords: string;
  voiceName: string;
  createdAt: string;
  duration: number | null;
  status: TakeStatus;
  chosen: boolean;
  expiresAt: string | null;
  /** The full take is kept until downloaded (keep rule 3): true while it has not been. */
  keptUntilDownloaded: boolean;
};

type Fail = { ok: false; error: string; reason?: "not_connected" | "cap_reached" | "confirm"; estimateInr?: number };

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

function isUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

export async function loadTake(id: string): Promise<TakeRow | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await studioDb().from("voice_takes").select(TAKE_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the take");
  return (data as TakeRow | null) ?? null;
}

export async function loadChunks(takeId: string): Promise<ChunkRow[]> {
  const { data, error } = await studioDb().from("voice_chunks").select(CHUNK_COLUMNS).eq("take_id", takeId).order("idx", { ascending: true });
  if (error) throw new Error("Could not read the paragraphs");
  return (data ?? []) as ChunkRow[];
}

/** Standalone takes belong to whoever made them; project takes to everyone (all members see all projects). */
export function canSeeTake(take: Pick<TakeRow, "project_id" | "created_by">, member: Pick<Member, "id" | "role">): boolean {
  return take.project_id !== null || take.created_by === member.id || member.role === "owner";
}

function chunkView(c: ChunkRow): ChunkView {
  return {
    idx: c.idx,
    paragraph: c.paragraph,
    text: c.text,
    status: c.status,
    accepted: Boolean(c.accepted_by),
    hasAudio: Boolean(c.audio_path),
    duration: num(c.duration_seconds),
    heard: c.heard_text,
    matchPercent: num(c.match_percent),
    note: c.check_note,
    attempt: c.attempt,
  };
}

async function patchTake(id: string, patch: Partial<TakeRow>) {
  const { error } = await studioDb().from("voice_takes").update(patch).eq("id", id);
  if (error) throw new Error("Could not save the take");
}

async function patchChunk(takeId: string, idx: number, patch: Partial<ChunkRow>) {
  const { error } = await studioDb().from("voice_chunks").update(patch).eq("take_id", takeId).eq("idx", idx);
  if (error) throw new Error("Could not save the paragraph");
}

/** Re-works out a take's status from its paragraphs (after accept / edit / a finished job). */
export async function refreshTakeStatus(takeId: string): Promise<TakeStatus> {
  const take = await loadTake(takeId);
  if (!take) return "failed";
  const chunks = (await loadChunks(takeId)).map(chunkView);
  const status = takeStatusFrom(chunks, Boolean(take.wav_path));
  if (status !== take.status) await patchTake(takeId, { status });
  return status;
}

// ------------------------------------------------------------------ starting work

async function spokenFor(texts: string[], projectChannelId: string | null, fix: boolean): Promise<string[]> {
  if (!fix) return texts;
  const list = await listPronunciations(projectChannelId);
  return texts.map((t) => applyPronunciations(t, list));
}

function providerKeyMissing(voice: VoiceRow, conn: Record<string, boolean>): boolean {
  return PROVIDERS[voice.provider].paid && !conn[voice.provider];
}

type JobPlan = { input: Record<string, unknown>; files?: Record<string, string>; keys: import("@/lib/secret-names").SecretName[]; compute: "cpu" | "gpu" };

function jobBase(voice: VoiceRow, language: VoiceLanguage, settings: VoiceSettings): JobPlan {
  const info = PROVIDERS[voice.provider];
  return {
    input: {
      provider: voice.provider,
      voice: voice.provider_voice_id,
      language,
      settings: { speed: settings.speed, stability: settings.stability, similarity: settings.similarity, style: settings.style },
      pause: settings.pause,
    },
    files: voice.provider === "chatterbox" && voice.sample_path ? { sample: voice.sample_path } : undefined,
    keys: info.key ? [info.key] : [],
    compute: voiceJobCompute(voice.provider, language),
  };
}

export type GenerateInput = {
  script: string;
  voiceId: string;
  language: VoiceLanguage;
  settings: Partial<VoiceSettings>;
  projectId: string | null;
  confirmed: boolean;
};

/** Makes the take and its paragraph rows, reserves money for a paid voice, and sends voice.generate. */
export async function generateTake(member: Member, req: GenerateInput): Promise<{ ok: true; takeId: string } | Fail> {
  const script = (req.script ?? "").replace(/\r\n?/g, "\n").trim();
  if (!script) return { ok: false, error: "Paste your script first." };
  if (script.length > MAX_SCRIPT_CHARS) return { ok: false, error: "This is very long. Split it into two takes." };
  const voice = await getVoiceRow(req.voiceId);
  if (!voice || !voice.enabled) return { ok: false, error: "Pick a voice first." };
  if (voice.language !== req.language) return { ok: false, error: "This voice does not speak that language. Pick another voice." };
  if (voice.provider === "chatterbox" && !voice.sample_path) return { ok: false, error: "This voice is not ready yet." };
  const conn = await providerConnections();
  if (providerKeyMissing(voice, conn)) return { ok: false, reason: "not_connected", error: NOT_CONNECTED_MESSAGE };

  let channelId: string | null = null;
  if (req.projectId) {
    const project = await getProject(req.projectId);
    if (!project) return { ok: false, error: "That video is not here." };
    if (project.archived_at) return { ok: false, error: "This video is archived. Restore it first." };
    channelId = project.channel_id;
  }

  const settings = cleanSettings(req.settings);
  const info = PROVIDERS[voice.provider];
  const chunks = chunkScript(script, info.maxChars);
  if (!chunks.length) return { ok: false, error: "Paste your script first." };
  const spoken = await spokenFor(
    chunks.map((c) => c.text),
    channelId,
    settings.fixPronunciations,
  );
  const chars = spoken.reduce((s, t) => s + t.length, 0);

  const money = await voiceMoney(voice.provider, chars, "voice.generate");
  if (money.blocked) return { ok: false, reason: "cap_reached", error: money.line?.text ?? capReachedText((await getSettings()).budget_cap_inr) };
  if (money.plan.needsConfirm && !req.confirmed) {
    return { ok: false, reason: "confirm", error: "Please confirm the cost.", estimateInr: money.plan.estimateInr };
  }

  const db = studioDb();
  const { data: takeRow, error } = await db
    .from("voice_takes")
    .insert({
      project_id: req.projectId,
      voice_id: voice.id,
      settings,
      language: req.language,
      script_text: script,
      chars,
      status: "making",
      created_by: member.id,
    })
    .select("id")
    .single();
  if (error || !takeRow) return { ok: false, error: "Could not start the voiceover. Try again." };
  const takeId = (takeRow as { id: string }).id;
  const rows = chunks.map((c, i) => ({ take_id: takeId, idx: c.idx, paragraph: c.paragraph, text: c.text, chars: spoken[i]!.length, status: "waiting" }));
  const ins = await db.from("voice_chunks").insert(rows);
  if (ins.error) {
    await db.from("voice_takes").delete().eq("id", takeId);
    return { ok: false, error: "Could not start the voiceover. Try again." };
  }

  const base = jobBase(voice, req.language, settings);
  const started = await startJob({
    type: "voice.generate",
    projectId: req.projectId,
    title: `Voiceover — ${voice.name}`,
    input: {
      ...base.input,
      take_id: takeId,
      chunks: chunks.map((c, i) => ({ idx: c.idx, paragraph: c.paragraph, text: c.text, spoken: spoken[i] })),
      ...(money.plan.paid ? { pricing: money.plan.pricing, char_budget: money.plan.charBudget } : {}),
    },
    files: base.files,
    keys: base.keys,
    compute: base.compute,
    spend: money.plan.paid ? money.spend : null,
    actor: { id: member.id, name: member.display_name || member.email },
  });
  if (!started.ok) {
    await db.from("voice_takes").delete().eq("id", takeId);
    if (started.reason === "cap_reached") return { ok: false, reason: "cap_reached", error: started.videoCap ? started.message : capReachedText((await getSettings()).budget_cap_inr) };
    return { ok: false, reason: started.reason === "not_connected" ? "not_connected" : undefined, error: started.message };
  }
  await patchTake(takeId, { job_id: started.jobId });
  return { ok: true, takeId };
}

async function takeForChange(takeId: string, member: Member): Promise<{ take: TakeRow; chunks: ChunkRow[] } | Fail> {
  const take = await loadTake(takeId);
  if (!take || !canSeeTake(take, member)) return { ok: false, error: "That voiceover is not here." };
  if (take.job_id) {
    const job = await loadJob(take.job_id);
    if (job && (job.status === "queued" || job.status === "running")) return { ok: false, error: "Wait until the voice is finished." };
  }
  return { take, chunks: await loadChunks(takeId) };
}

/** Makes one paragraph again (paid voices: that paragraph's cost) and joins the full take again. */
export async function redoChunk(member: Member, takeId: string, idx: number, confirmed: boolean): Promise<{ ok: true } | Fail> {
  const got = await takeForChange(takeId, member);
  if ("ok" in got) return got;
  const { take, chunks } = got;
  const chunk = chunks.find((c) => c.idx === idx);
  if (!chunk) return { ok: false, error: "That paragraph is not here." };
  const voice = take.voice_id ? await getVoiceRow(take.voice_id) : null;
  if (!voice || !voice.enabled) return { ok: false, error: "The voice of this take is gone. Make a new take." };
  const conn = await providerConnections();
  if (providerKeyMissing(voice, conn)) return { ok: false, reason: "not_connected", error: NOT_CONNECTED_MESSAGE };

  const settings = cleanSettings(take.settings);
  let channelId: string | null = null;
  if (take.project_id) channelId = (await getProject(take.project_id))?.channel_id ?? null;
  const [spoken] = await spokenFor([chunk.text], channelId, settings.fixPronunciations);
  const money = await voiceMoney(voice.provider, spoken!.length, "voice.redo_chunk");
  if (money.blocked) return { ok: false, reason: "cap_reached", error: money.line?.text ?? capReachedText((await getSettings()).budget_cap_inr) };
  if (money.plan.needsConfirm && !confirmed) return { ok: false, reason: "confirm", error: "Please confirm the cost.", estimateInr: money.plan.estimateInr };

  const others = chunks.filter((c) => c.idx !== idx && c.audio_path);
  const base = jobBase(voice, take.language, settings);
  const files: Record<string, string> = { ...(base.files ?? {}) };
  for (const o of others) files[`chunk_${o.idx}`] = o.audio_path!;

  await patchChunk(take.id, idx, { status: "waiting", accepted_by: null, check_note: null, chars: spoken!.length });
  await patchTake(take.id, { status: "making" });
  const started = await startJob({
    type: "voice.redo_chunk",
    projectId: take.project_id,
    title: `Paragraph ${idx + 1} again — ${voice.name}`,
    input: {
      ...base.input,
      take_id: take.id,
      chunk: { idx, paragraph: chunk.paragraph, text: chunk.text, spoken },
      others: others.map((o) => ({ idx: o.idx, name: `chunk_${o.idx}` })),
      total: chunks.length,
      ...(money.plan.paid ? { pricing: money.plan.pricing, char_budget: money.plan.charBudget } : {}),
    },
    files,
    keys: base.keys,
    compute: base.compute,
    spend: money.plan.paid ? money.spend : null,
    actor: { id: member.id, name: member.display_name || member.email },
  });
  if (!started.ok) {
    await patchChunk(take.id, idx, { status: chunk.status });
    await refreshTakeStatus(take.id);
    return { ok: false, reason: started.reason === "cap_reached" ? "cap_reached" : started.reason === "not_connected" ? "not_connected" : undefined, error: started.message };
  }
  await patchTake(take.id, { job_id: started.jobId });
  return { ok: true };
}

export async function acceptChunk(member: Member, takeId: string, idx: number): Promise<{ ok: true } | Fail> {
  const got = await takeForChange(takeId, member);
  if ("ok" in got) return got;
  const chunk = got.chunks.find((c) => c.idx === idx);
  if (!chunk || chunk.status !== "check" || !chunk.audio_path) return { ok: false, error: "Only a paragraph marked Check this can be accepted." };
  await patchChunk(takeId, idx, { accepted_by: member.id });
  await refreshTakeStatus(takeId);
  return { ok: true };
}

export async function editChunk(member: Member, takeId: string, idx: number, text: string): Promise<{ ok: true } | Fail> {
  const got = await takeForChange(takeId, member);
  if ("ok" in got) return got;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { ok: false, error: "A paragraph cannot be empty." };
  if (clean.length > 5000) return { ok: false, error: "This paragraph is too long. Split it into two." };
  const chunk = got.chunks.find((c) => c.idx === idx);
  if (!chunk) return { ok: false, error: "That paragraph is not here." };
  if (chunk.text === clean) return { ok: true };
  await patchChunk(takeId, idx, { text: clean, chars: clean.length, status: "changed", accepted_by: null, check_note: null });
  const script = got.chunks.map((c) => (c.idx === idx ? clean : c.text)).join("\n\n");
  // The joined take no longer matches the text: it is made again after Redo.
  await patchTake(takeId, { script_text: script, status: "review" });
  return { ok: true };
}

/** "Use this voiceover": marks the take as the project's chosen one (Phase 5 sends it to the Voiceover check). */
export async function chooseTake(member: Member, takeId: string): Promise<{ ok: true } | Fail> {
  const take = await loadTake(takeId);
  if (!take || !take.project_id || !canSeeTake(take, member)) return { ok: false, error: "That voiceover is not here." };
  if (take.status !== "ready") return { ok: false, error: "Every paragraph must be Good or accepted first." };
  const db = studioDb();
  await db.from("voice_takes").update({ chosen: false }).eq("project_id", take.project_id);
  await patchTake(takeId, { chosen: true });
  await db.from("project_activity").insert({ project_id: take.project_id, member_id: member.id, text: `${member.display_name || member.email} chose a voiceover from Voice Studio.` });
  return { ok: true };
}

export async function deleteTake(member: Member, takeId: string): Promise<{ ok: true } | Fail> {
  const got = await takeForChange(takeId, member);
  if ("ok" in got) return got;
  await deleteStoredFiles([got.take.wav_path, got.take.mp3_path, ...got.chunks.map((c) => c.audio_path)]);
  const { error } = await studioDb().from("voice_takes").delete().eq("id", takeId);
  if (error) return { ok: false, error: "Could not delete the take. Try again." };
  return { ok: true };
}

/** "Try again" after a failed or stopped voice job: a fresh job with the same work, for the same take. */
export async function retryTake(member: Member, takeId: string): Promise<{ ok: true; jobId: string } | Fail> {
  const take = await loadTake(takeId);
  if (!take || !canSeeTake(take, member) || !take.job_id) return { ok: false, error: "That voiceover is not here." };
  const job = await loadJob(take.job_id);
  if (!job || (job.status !== "failed" && job.status !== "cancelled")) return { ok: false, error: "Only a voiceover that stopped can be tried again." };
  const r = await retryJob(job.id, { id: member.id, name: member.display_name || member.email });
  if (!r.ok) return { ok: false, error: r.reason === "cap_reached" && !r.videoCap ? capReachedText((await getSettings()).budget_cap_inr) : r.message };
  const db = studioDb();
  // Only the paragraphs this job makes go back to Waiting (a redo makes one paragraph).
  let reset = db.from("voice_chunks").update({ status: "waiting", check_note: null }).eq("take_id", takeId).eq("status", "failed");
  const redoIdx = (job.input?.chunk as { idx?: unknown } | undefined)?.idx;
  if (job.type === "voice.redo_chunk" && typeof redoIdx === "number") reset = reset.eq("idx", redoIdx);
  await reset;
  await patchTake(takeId, { job_id: r.jobId, status: "making" });
  return { ok: true, jobId: r.jobId };
}

/** The take a voice job is making, if any (so "Start again" on the Jobs page goes through retryTake). */
export async function takeIdForJob(jobId: string): Promise<string | null> {
  const { data } = await studioDb().from("voice_takes").select("id").eq("job_id", jobId).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

// ------------------------------------------------------------------ reading

/**
 * A finished job saves the joined take a moment after the job itself is marked Done. If that saving step never
 * happened (it failed quietly), the take would look "being made" forever: after this long, work its status out
 * from its paragraphs instead.
 */
export const SAVE_GRACE_MS = 90_000;

export function takeStuckAfterDone(take: Pick<TakeRow, "status">, job: { status: string; finished_at?: string | null } | null, now = Date.now()): boolean {
  if (!job || job.status !== "done" || take.status !== "making" || !job.finished_at) return false;
  const t = new Date(job.finished_at).getTime();
  return Number.isFinite(t) && now - t > SAVE_GRACE_MS;
}

/** A job that failed or was stopped leaves its paragraphs unfinished: show them as Failed. */
async function settleAfterJobEnded(take: TakeRow, chunks: ChunkRow[], job: { status: string; finished_at?: string | null } | null): Promise<ChunkRow[]> {
  if (takeStuckAfterDone(take, job)) {
    await refreshTakeStatus(take.id);
    return loadChunks(take.id);
  }
  if (!job || (job.status !== "failed" && job.status !== "cancelled")) return chunks;
  const open = chunks.filter((c) => c.status === "waiting" || c.status === "making" || c.status === "checking");
  if (!open.length) return chunks;
  for (const c of open) await patchChunk(take.id, c.idx, { status: c.audio_path ? "check" : "failed", check_note: c.audio_path ? c.check_note : "The voice service did not answer." });
  await refreshTakeStatus(take.id);
  return loadChunks(take.id);
}

export async function getTakeView(member: Member, takeId: string): Promise<TakeView | null> {
  let take = await loadTake(takeId);
  if (!take || !canSeeTake(take, member)) return null;
  const jobRow = take.job_id ? await loadJob(take.job_id) : null;
  let chunks = await loadChunks(take.id);
  const before = chunks;
  chunks = await settleAfterJobEnded(take, chunks, jobRow);
  if (chunks !== before) take = (await loadTake(takeId)) ?? take;
  const voice = take.voice_id ? await getVoiceRow(take.voice_id) : null;
  let expiresAt: string | null = null;
  let downloadedAt: string | null = null;
  if (take.mp3_path) {
    const { data } = await studioDb().from("media_files").select("expires_at, downloaded_at").eq("path", take.mp3_path).maybeSingle();
    const row = data as { expires_at: string | null; downloaded_at?: string | null } | null;
    expiresAt = row?.expires_at ?? null;
    downloadedAt = row?.downloaded_at ?? null;
  }
  const jv = jobRow ? toView(jobRow) : null;
  return {
    id: take.id,
    projectId: take.project_id,
    voice: voice ? { id: voice.id, name: voice.name, provider: voice.provider } : null,
    language: take.language,
    settings: cleanSettings(take.settings),
    status: take.status,
    chars: take.chars,
    duration: num(take.duration_seconds),
    peaks: Array.isArray(take.peaks) ? take.peaks.slice(0, 400).map(Number) : [],
    chosen: take.chosen,
    costInr: Number(take.cost_inr) || 0,
    hasFull: Boolean(take.wav_path && take.mp3_path),
    expiresAt,
    downloadedAt,
    createdAt: take.created_at,
    chunks: chunks.map(chunkView),
    job: jv ? { id: jv.id, status: jv.status, percent: jv.percent, message: jv.message, errorWhat: jv.errorWhat, errorTry: jv.errorTry } : null,
  };
}

export async function listTakes(member: Member, projectId: string | null, limit = 30): Promise<TakeSummary[]> {
  let q = studioDb().from("voice_takes").select(TAKE_COLUMNS);
  q = projectId ? q.eq("project_id", projectId) : q.is("project_id", null).eq("created_by", member.id);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(limit);
  if (error) return [];
  const takes = (data ?? []) as TakeRow[];
  const voiceIds = [...new Set(takes.map((t) => t.voice_id).filter(Boolean))] as string[];
  const paths = takes.map((t) => t.mp3_path).filter(Boolean) as string[];
  const db = studioDb();
  const [voices, files] = await Promise.all([
    voiceIds.length ? db.from("voices").select("id, name").in("id", voiceIds) : Promise.resolve({ data: [] }),
    rowsByPath(paths, (batch) => db.from("media_files").select("path, expires_at, downloaded_at").is("deleted_at", null).in("path", batch)).then((data) => ({ data })),
  ]);
  const names = new Map(((voices.data ?? []) as { id: string; name: string }[]).map((v) => [v.id, v.name]));
  const fileRows = (files.data ?? []) as { path: string; expires_at: string | null; downloaded_at?: string | null }[];
  const expiry = new Map(fileRows.map((f) => [f.path, f.expires_at]));
  const notDownloaded = new Set(fileRows.filter((f) => !f.downloaded_at).map((f) => f.path));
  return takes.map((t) => {
    const words = t.script_text.split(/\s+/).filter(Boolean);
    return {
      id: t.id,
      firstWords: words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : ""),
      voiceName: (t.voice_id && names.get(t.voice_id)) || "Voice removed",
      createdAt: t.created_at,
      duration: num(t.duration_seconds),
      status: t.status,
      chosen: t.chosen,
      expiresAt: t.mp3_path ? (expiry.get(t.mp3_path) ?? null) : null,
      keptUntilDownloaded: Boolean(t.mp3_path && notDownloaded.has(t.mp3_path)),
    };
  });
}

/** File name for a downloaded take: "voiceover-15-12-2026-ab12cd34.mp3". */
export function takeFileName(take: Pick<TakeRow, "id" | "created_at">, ext: "mp3" | "wav"): string {
  const d = new Date(take.created_at);
  const day = Number.isNaN(d.getTime())
    ? "take"
    : d.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-");
  return `voiceover-${day}-${take.id.slice(0, 8)}.${ext}`;
}

/**
 * One-hour link to play or download the take or one paragraph. Null when the file is gone.
 * `download` (Download MP3 / WAV): the link saves the file, and the take counts as downloaded, so the keep rule
 * that holds a take until it is downloaded lets go of it (CLAUDE.md rule 6).
 */
export async function takeAudioUrl(member: Member, takeId: string, which: "mp3" | "wav" | "chunk", idx?: number, download = false): Promise<string | null> {
  const take = await loadTake(takeId);
  if (!take || !canSeeTake(take, member)) return null;
  if (which === "mp3" || which === "wav") {
    const path = which === "mp3" ? take.mp3_path : take.wav_path;
    if (!download) return signedUrlForPath(path);
    const url = await signedUrlForPath(path, takeFileName(take, which));
    if (url) await markTakeDownloaded([take.mp3_path, take.wav_path], member.id).catch(() => null);
    return url;
  }
  const chunk = (await loadChunks(takeId)).find((c) => c.idx === idx);
  return signedUrlForPath(chunk?.audio_path ?? null);
}
