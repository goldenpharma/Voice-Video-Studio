import "server-only";
import { claudeMeter } from "@/lib/claude-money";
import { CLAUDE_MAX_TOKENS, estimateClaudeInr } from "@/lib/claude-core";
import { studioDb } from "@/lib/supabase/service";
import { loadJob, startJob, NOT_CONNECTED_MESSAGE, AUDIT_OFF_MESSAGE } from "@/lib/jobs";
import { getChannelById } from "@/lib/channels";
import { getProject } from "@/lib/projects";
import { getSteps, setStep, addActivity, refreshStatus, type Actor } from "@/lib/steps";
import { getSettings } from "@/lib/settings";
import { workerConnected } from "@/lib/worker-config";
import { fileGone, fileState, signedUrlFor } from "@/lib/voiceovers";
import { packView, type PackView } from "@/lib/upload-pack";
import { deleteCountdown } from "@/lib/render-core";
import { fileStem } from "@/lib/transcript-core";
import { checkAction, stepInfo, type Step } from "@/lib/steps-core";
import { isActive, toView, type JobRow, type JobView } from "@/lib/jobs-core";
import { checkVideoOnYouTube, isConnected, scheduledOnYouTube } from "@/lib/youtube-oauth";
import { languageMatches } from "@/lib/youtube-oauth-core";
import { searchNextTopic as runNextTopicSearch, startNextTopicIdeas, wrapUpSearchRun, type NextTopicResult } from "@/lib/research";
import { countUnits } from "@/lib/youtube";
import { LANGUAGE_LABELS, type Channel } from "@/lib/channels-core";
import type { Member } from "@/lib/members";
import { PACK_SECTIONS } from "@/lib/upload/pack-core";
import { clashInfo, defaultPublishAt, fromIst, goesLiveIn, istLine, timeProblem, toIst, type Busy, type ClashInfo } from "@/lib/schedule/slots";
import {
  AFTER_LIVE_KEYS,
  UPLOAD_ERRORS,
  afterLiveItems,
  afterLiveReport,
  claudeBrief,
  handoffChecklist,
  settingsText,
  step12Problem,
  summaryLines,
  tagString,
  youtubeIdFromLink,
  youtubeUrl,
  type AfterLiveKey,
  type AfterLiveTick,
  type ChecklistItem,
  type HandoffInput,
  type SummaryParts,
} from "@/lib/schedule/summary";

/**
 * Steps 11, 12 and 13 (Phase 16). Callers check login and that the video is open; owner-only rules are checked here
 * again on the server.
 * - STOP 3: only the owner approves the schedule. The 6-hour rule (rule 11) is checked again at approval inside one
 *   database call per channel (studio.claim_publish_slot), so two approvals at once cannot both take close slots.
 * - Rule 15: Studio hand-off unless "Audit approved" is on; the direct upload job is refused by lib/jobs otherwise.
 * - Rules 13 and 14: the direct upload sends title A and thumbnail A only (B and C stay for the Studio A/B test) and no
 *   captions (Auto-sync in Studio). Rule 6: the pack must be used before the video is deleted by the 10-day cleanup.
 */

type Fail = { ok: false; error: string; reason?: "not_connected" | "clash" };
type Ok<T = undefined> = { ok: true; data: T; message?: string };
type Fetch = typeof fetch;

export type UploadStatus = "draft" | "awaiting_owner" | "approved_handoff" | "uploading" | "scheduled" | "live" | "done" | "failed" | "cancelled";

export type UploadRow = {
  id: string;
  project_id: string;
  channel_id: string;
  mode: "handoff" | "api";
  publish_at: string | null;
  status: UploadStatus;
  summary_lines: string[];
  approved_by: string | null;
  approved_at: string | null;
  handoff_zip_path: string | null;
  zip_job_id: string | null;
  youtube_video_id: string | null;
  youtube_url: string | null;
  marked_scheduled_by: string | null;
  job_id: string | null;
  fail_count: number;
  error_code: string | null;
  checked_on_youtube_at: string | null;
  step12_report: string[];
  created_at: string;
  updated_at: string;
};

const UPLOAD_COLUMNS =
  "id, project_id, channel_id, mode, publish_at, status, summary_lines, approved_by, approved_at, handoff_zip_path, zip_job_id, youtube_video_id, youtube_url, marked_scheduled_by, job_id, fail_count, error_code, checked_on_youtube_at, step12_report, created_at, updated_at";

/** Uploads that hold a slot on the channel's calendar. */
const HOLDS_SLOT: UploadStatus[] = ["approved_handoff", "uploading", "scheduled", "live", "done"];

function actorOf(m: Pick<Member, "id" | "display_name" | "email">): NonNullable<Actor> {
  return { id: m.id, name: m.display_name || m.email };
}

async function names(ids: (string | null)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter(Boolean))] as string[];
  if (!list.length) return new Map();
  const { data } = await studioDb().from("members").select("id, display_name, email").in("id", list);
  return new Map(((data ?? []) as { id: string; display_name: string; email: string }[]).map((m) => [m.id, m.display_name || m.email]));
}

export async function readUpload(projectId: string): Promise<UploadRow | null> {
  const { data, error } = await studioDb().from("uploads").select(UPLOAD_COLUMNS).eq("project_id", projectId).maybeSingle();
  if (error) throw new Error("Could not read the upload");
  if (!data) return null;
  const r = data as UploadRow;
  return { ...r, summary_lines: r.summary_lines ?? [], step12_report: r.step12_report ?? [], fail_count: Number(r.fail_count) || 0 };
}

async function patchUpload(id: string, patch: Partial<UploadRow>): Promise<void> {
  const { error } = await studioDb().from("uploads").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error("Could not save the upload");
}

/** Scheduled → Live once the publish time passes (written lazily when the video is next looked at). */
async function liveNow(u: UploadRow, now: Date): Promise<UploadRow> {
  if (u.status === "scheduled" && u.publish_at && Date.parse(u.publish_at) <= now.getTime()) {
    await patchUpload(u.id, { status: "live" }).catch(() => undefined);
    await refreshStatus(u.project_id).catch(() => undefined);
    return { ...u, status: "live" };
  }
  return u;
}

// ---------------------------------------------------------------- the video file

export type FinalVideo = { path: string; seconds: number; bytes: number | null; expiresAt: string | null; gone: boolean; from: "build" | "edit" };

/** The finished film to upload: the newest full build, or a newer Edit-by-text export of it. */
export async function finalVideo(projectId: string): Promise<FinalVideo | null> {
  const db = studioDb();
  const { data: full } = await db
    .from("renders")
    .select("video_path, duration_video, bytes, created_at")
    .eq("project_id", projectId)
    .eq("kind", "full")
    .in("status", ["ready", "approved"])
    .order("created_at", { ascending: false })
    .limit(1);
  const r = ((full ?? []) as { video_path: string | null; duration_video: number | null; bytes: number | null; created_at: string }[])[0];
  let pick: { path: string; seconds: number; bytes: number | null; from: "build" | "edit" } | null = r?.video_path
    ? { path: r.video_path, seconds: Number(r.duration_video) || 0, bytes: r.bytes === null ? null : Number(r.bytes), from: "build" }
    : null;
  const { data: edits } = await db.from("text_edits").select("id").eq("project_id", projectId).eq("source_kind", "render");
  const editIds = ((edits ?? []) as { id: string }[]).map((e) => e.id);
  if (editIds.length) {
    const { data: exps } = await db
      .from("text_edit_exports")
      .select("video_path, duration_seconds, created_at")
      .in("edit_id", editIds)
      .eq("status", "ready")
      .order("created_at", { ascending: false })
      .limit(1);
    const e = ((exps ?? []) as { video_path: string | null; duration_seconds: number | null; created_at: string }[])[0];
    if (e?.video_path && (!r || e.created_at > r.created_at)) pick = { path: e.video_path, seconds: Number(e.duration_seconds) || 0, bytes: null, from: "edit" };
  }
  if (!pick) return null;
  const f = await fileState(pick.path);
  const { data: mf } = await db.from("media_files").select("bytes").eq("path", pick.path).maybeSingle();
  const bytes = pick.bytes ?? (Number((mf as { bytes?: number } | null)?.bytes) || null);
  return { ...pick, bytes, expiresAt: f?.expires_at ?? null, gone: fileGone(f) };
}

// ---------------------------------------------------------------- busy times on the channel (rule 11)

export async function busyTimes(channelId: string, projectId: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<Busy[]> {
  const db = studioDb();
  const { data } = await db.from("uploads").select("project_id, publish_at, status, youtube_video_id").eq("channel_id", channelId).in("status", HOLDS_SLOT).not("publish_at", "is", null);
  const rows = ((data ?? []) as { project_id: string; publish_at: string; status: string; youtube_video_id: string | null }[]).filter((r) => r.project_id !== projectId);
  const pids = rows.map((r) => r.project_id);
  const titles = new Map<string, string>();
  if (pids.length) {
    const { data: ps } = await db.from("projects").select("id, title").in("id", pids);
    for (const p of (ps ?? []) as { id: string; title: string }[]) titles.set(p.id, p.title);
    const { data: tt } = await db.from("project_titles").select("project_id, slot, title, preferred").in("project_id", pids);
    for (const t of (tt ?? []) as { project_id: string; slot: string; title: string }[]) if (t.slot === "A" && t.title) titles.set(t.project_id, t.title);
  }
  const busy: Busy[] = rows.map((r) => ({ at: new Date(r.publish_at), title: titles.get(r.project_id) ?? "Another video", projectId: r.project_id, source: "studio" }));
  const known = new Set(rows.map((r) => r.youtube_video_id).filter(Boolean));
  const own = await readUpload(projectId).catch(() => null);
  const yt = await scheduledOnYouTube(channelId, fetchImpl, now).catch(() => []);
  for (const v of yt) {
    if (known.has(v.video_id) || v.video_id === own?.youtube_video_id) continue;
    busy.push({ at: new Date(v.publish_at), title: v.title || "A video on YouTube", source: "youtube" });
  }
  return busy;
}

// ---------------------------------------------------------------- what is missing before STOP 3

export type Missing = { text: string; tab: string };

export function packMissing(pack: PackView, steps: Step[]): Missing[] {
  const out: Missing[] = [];
  for (const s of PACK_SECTIONS) {
    if (s.id === "settings") continue;
    const r = pack.sections[s.id];
    if (!r.done) out.push({ text: `${s.label}: ${r.problems[0] ?? "not finished"}`, tab: "upload" });
  }
  const map = new Map(steps.map((s) => [s.step_no, s.state]));
  for (const no of [7, 8, 9, 10]) {
    const st = map.get(no);
    if (st !== "done" && st !== "skipped") out.push({ text: `Step ${no} (${stepInfo(no).name}) is not finished.`, tab: stepInfo(no).tab });
  }
  return out;
}

function summaryPartsOf(pack: PackView, video: FinalVideo | null, now = Date.now()): SummaryParts {
  const thumbOk = (slot: "A" | "B" | "C") => Boolean(pack.thumbs.find((t) => t.slot === slot && t.ok && !t.gone));
  const titleA = pack.titles.find((t) => t.slot === (pack.preferred ?? "A"))?.title ?? pack.titles.find((t) => t.slot === "A")?.title ?? "";
  return {
    channelName: pack.channel.name,
    titleA,
    languageLabel: pack.settings.language,
    madeForKids: pack.settings.madeForKids,
    alteredText: pack.settings.altered.text,
    thumbs: { A: thumbOk("A"), B: thumbOk("B"), C: thumbOk("C") },
    chapters: pack.chapters?.length ?? 0,
    firstAtZero: (pack.chapters?.[0]?.t0 ?? 1) === 0,
    tags: pack.tags.length,
    comments: pack.settings.comments,
    category: pack.settings.category,
    transcript: Boolean(pack.transcript),
    video: video && !video.gone ? { seconds: video.seconds, bytes: video.bytes, countdown: deleteCountdown(video.expiresAt, now) } : null,
  };
}

/** Titles in A/B/C order with the preferred title as A (the one YouTube shows first). */
function orderedTitles(pack: PackView): { A: string; B: string; C: string } {
  const pref = pack.preferred ?? "A";
  const rest = pack.titles.filter((t) => t.slot !== pref).map((t) => t.title);
  return { A: pack.titles.find((t) => t.slot === pref)?.title ?? "", B: rest[0] ?? "", C: rest[1] ?? "" };
}

function handoffInput(pack: PackView, projectTitle: string, publishAt: Date, desc: string): HandoffInput {
  return {
    channelName: pack.channel.name,
    videoFileName: `${fileStem(projectTitle)}.mp4`,
    titles: orderedTitles(pack),
    description: desc,
    tags: pack.tags,
    languageLabel: pack.settings.language,
    madeForKids: pack.settings.madeForKids,
    altered: pack.settings.altered.value,
    transcriptParts: pack.transcriptParts,
    pinned: pack.pinned,
    publishAt,
    thumbsKept: (["B", "C"] as const).filter((s) => pack.thumbs.some((t) => t.slot === s && t.ok && !t.gone)),
  };
}

/** The stored description (assembled by the pack after every change). */
async function loadDescription(projectId: string): Promise<string> {
  const { data } = await studioDb().from("upload_packs").select("description_final").eq("project_id", projectId).maybeSingle();
  return String((data as { description_final?: string } | null)?.description_final ?? "");
}

// ---------------------------------------------------------------- the view

export type ScheduleView = {
  projectId: string;
  now: string;
  mode: "handoff" | "api";
  auditApproved: boolean;
  workerOn: boolean;
  channel: { id: string; name: string; slug: string; language: "en-US" | "ta"; languageLabel: string; connected: boolean; defaultTime: string };
  step11: string | undefined;
  step12: string | undefined;
  step13: string | undefined;
  missing: Missing[];
  video: { seconds: number; bytes: number | null; countdown: string | null; gone: boolean; url: string | null; downloadUrl: string | null } | null;
  busy: { at: string; title: string; source: "studio" | "youtube" }[];
  suggestedAt: string;
  summaryParts: SummaryParts;
  upload: {
    status: UploadStatus;
    mode: "handoff" | "api";
    publishAt: string | null;
    summary: string[];
    approvedBy: string | null;
    approvedAt: string | null;
    youtubeUrl: string | null;
    youtubeVideoId: string | null;
    markedBy: string | null;
    failCount: number;
    error: { what: string; try: string } | null;
    job: JobView | null;
    zip: { url: string | null; countdown: string | null; job: JobView | null };
  } | null;
  handoff: {
    checklist: ChecklistItem[];
    brief: string;
    thumbs: { slot: "A" | "B" | "C"; url: string | null }[];
    description: string;
    titles: { A: string; B: string; C: string };
  } | null;
  lastComment: string | null;
  afterLive: AfterLiveView | null;
  wrapUp: WrapUpView | null;
};

export type AfterLiveView = {
  live: boolean;
  goesLive: string | null;
  items: { key: AfterLiveKey; label: string; help: string; ok: boolean; note: string; auto: boolean }[];
  canCheckOnYouTube: boolean;
  checkedOnYouTubeAt: string | null;
  report: string[];
  done: boolean;
};

export type WrapUpView = {
  topic: string;
  titles: { slot: "A" | "B" | "C"; title: string }[];
  publishAt: string | null;
  done: boolean;
  saved: { finalTitle: string; worked: string; broke: string; nextTopic: string; at: string } | null;
  claude: { connected: boolean; ideasInr: number };
};

/** Cost tag for "Suggest next topic with Claude" (an llm.angles call over the search results). */
async function ideasEstimateInr(): Promise<number> {
  const meter = await claudeMeter().catch(() => null);
  return meter ? estimateClaudeInr({ promptChars: 9000, maxTokens: CLAUDE_MAX_TOKENS["llm.angles"] }, meter.prices) : 0;
}

async function jobView(id: string | null): Promise<JobView | null> {
  if (!id) return null;
  const j = await loadJob(id).catch(() => null);
  return j ? toView(j) : null;
}

export async function scheduleView(projectId: string, fetchImpl: Fetch = fetch, nowIn = new Date()): Promise<ScheduleView | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const channel = await getChannelById(project.channel_id);
  if (!channel) return null;
  const [pack, steps, settings, workerOn, connected, video] = await Promise.all([
    packView(projectId),
    getSteps(projectId),
    getSettings(),
    workerConnected(),
    isConnected(channel.id),
    finalVideo(projectId).catch(() => null),
  ]);
  if (!pack) return null;
  const desc = await loadDescription(projectId);
  let upload = await readUpload(projectId);
  if (upload) upload = await liveNow(upload, nowIn);
  const now = nowIn.getTime();
  const state = (n: number) => steps.find((s) => s.step_no === n)?.state;
  const mode: "handoff" | "api" = settings.audit_approved ? "api" : "handoff";
  const busy = upload && HOLDS_SLOT.includes(upload.status) && upload.status !== "approved_handoff" && upload.status !== "uploading" ? [] : await busyTimes(channel.id, projectId, fetchImpl, nowIn).catch(() => []);

  const [hh, mm] = String(channel.schedule_time_ist || "00:00").split(":").map(Number);
  let suggested = defaultPublishAt(nowIn);
  if (Number.isFinite(hh) && (hh !== 0 || mm)) {
    const p = toIst(suggested);
    const t = fromIst({ ...p, hour24: hh!, minute: mm || 0 });
    if (t && !timeProblem(t, nowIn)) suggested = t;
  }
  if (upload?.publish_at && !timeProblem(new Date(upload.publish_at), nowIn)) suggested = new Date(upload.publish_at);

  const who = await names([upload?.approved_by ?? null, upload?.marked_scheduled_by ?? null]);
  const videoView = video
    ? {
        seconds: video.seconds,
        bytes: video.bytes,
        countdown: video.gone ? null : deleteCountdown(video.expiresAt, now),
        gone: video.gone,
        url: video.gone ? null : await signedUrlFor(video.path),
        downloadUrl: video.gone ? null : await signedUrlFor(video.path, `${fileStem(project.title)}.mp4`),
      }
    : null;

  const { data: lastChange } = await studioDb()
    .from("approvals")
    .select("decision, comment, decided_at")
    .eq("project_id", projectId)
    .eq("stop_no", 3)
    .order("decided_at", { ascending: false })
    .limit(1);
  const lc = ((lastChange ?? []) as { decision: string; comment: string | null }[])[0];

  let handoff: ScheduleView["handoff"] = null;
  if (upload && upload.publish_at && upload.mode === "handoff" && ["approved_handoff", "scheduled", "live", "done"].includes(upload.status)) {
    const h = handoffInput(pack, project.title, new Date(upload.publish_at), desc);
    handoff = {
      checklist: handoffChecklist(h),
      brief: claudeBrief(h, upload.summary_lines),
      thumbs: await Promise.all(
        (["A", "B", "C"] as const).map(async (slot) => {
          const t = pack.thumbs.find((x) => x.slot === slot);
          const { data } = await studioDb().from("thumbnails").select("path").eq("project_id", projectId).eq("slot", slot).maybeSingle();
          const path = (data as { path?: string | null } | null)?.path ?? null;
          return { slot, url: t && t.ok && !t.gone && path ? await signedUrlFor(path, `${fileStem(project.title)}-thumbnail-${slot}.${path.endsWith(".png") ? "png" : "jpg"}`) : null };
        }),
      ),
      description: h.description,
      titles: h.titles,
    };
  }

  const uploadJob = upload ? await jobView(upload.job_id) : null;
  let errorText: { what: string; try: string } | null = null;
  if (upload?.status === "failed") {
    const code = upload.error_code ?? "yt_rejected";
    errorText = upload.fail_count >= 2 ? UPLOAD_ERRORS.yt_rejected! : (UPLOAD_ERRORS[code] ?? (uploadJob?.errorWhat ? { what: uploadJob.errorWhat, try: uploadJob.errorTry ?? "" } : UPLOAD_ERRORS.yt_rejected!));
  }

  // Step 12 — after it goes live.
  let afterLive: AfterLiveView | null = null;
  if (upload && upload.publish_at && ["scheduled", "live", "done"].includes(upload.status)) {
    const at = new Date(upload.publish_at);
    const live = at.getTime() <= now;
    const { data: checks } = await studioDb().from("after_live_checks").select("key, ok, note, auto").eq("upload_id", upload.id);
    const rows = (checks ?? []) as { key: AfterLiveKey; ok: boolean; note: string; auto: boolean }[];
    afterLive = {
      live,
      goesLive: live ? null : goesLiveIn(at, nowIn),
      items: afterLiveItems(LANGUAGE_LABELS[channel.language]).map((i) => {
        const r = rows.find((x) => x.key === i.key);
        return { ...i, ok: Boolean(r?.ok), note: r?.note ?? "", auto: Boolean(r?.auto) };
      }),
      canCheckOnYouTube: upload.mode === "api" && connected && Boolean(upload.youtube_video_id),
      checkedOnYouTubeAt: upload.checked_on_youtube_at,
      report: upload.step12_report,
      done: state(12) === "done" || state(12) === "skipped",
    };
  }

  // Step 13 — wrap up.
  let wrapUp: WrapUpView | null = null;
  if (upload && ["scheduled", "live", "done"].includes(upload.status)) {
    const { data: note } = await studioDb().from("channel_notes").select("final_title, worked, broke, next_topic, created_at").eq("project_id", projectId).order("created_at", { ascending: false }).limit(1);
    const n = ((note ?? []) as { final_title: string; worked: string; broke: string; next_topic: string; created_at: string }[])[0];
    wrapUp = {
      topic: project.title,
      titles: pack.titles,
      publishAt: upload.publish_at,
      done: state(13) === "done" || state(13) === "skipped",
      saved: n ? { finalTitle: n.final_title, worked: n.worked, broke: n.broke, nextTopic: n.next_topic, at: n.created_at } : null,
      claude: { connected: pack.claude.connected, ideasInr: pack.claude.connected ? await ideasEstimateInr() : 0 },
    };
  }

  return {
    projectId,
    now: nowIn.toISOString(),
    mode: upload && upload.status !== "draft" && upload.status !== "awaiting_owner" && upload.status !== "cancelled" ? upload.mode : mode,
    auditApproved: settings.audit_approved,
    workerOn,
    channel: { id: channel.id, name: channel.name, slug: channel.slug, language: channel.language, languageLabel: LANGUAGE_LABELS[channel.language], connected, defaultTime: String(channel.schedule_time_ist || "00:00").slice(0, 5) },
    step11: state(11),
    step12: state(12),
    step13: state(13),
    missing: packMissing(pack, steps),
    video: videoView,
    busy: busy.map((b) => ({ at: b.at.toISOString(), title: b.title, source: b.source })),
    suggestedAt: suggested.toISOString(),
    summaryParts: summaryPartsOf(pack, video, now),
    upload: upload
      ? {
          status: upload.status,
          mode: upload.mode,
          publishAt: upload.publish_at,
          summary: upload.summary_lines,
          approvedBy: upload.approved_by ? (who.get(upload.approved_by) ?? null) : null,
          approvedAt: upload.approved_at,
          youtubeUrl: upload.youtube_url,
          youtubeVideoId: upload.youtube_video_id,
          markedBy: upload.marked_scheduled_by ? (who.get(upload.marked_scheduled_by) ?? null) : null,
          failCount: upload.fail_count,
          error: errorText,
          job: uploadJob && (isActive(uploadJob.status) || uploadJob.status === "failed") ? uploadJob : null,
          zip: {
            url: upload.handoff_zip_path ? await signedUrlFor(upload.handoff_zip_path, `${fileStem(project.title)}-upload-pack.zip`) : null,
            countdown: upload.handoff_zip_path ? deleteCountdown((await fileState(upload.handoff_zip_path))?.expires_at, now) : null,
            job: await jobView(upload.zip_job_id).then((j) => (j && (isActive(j.status) || j.status === "failed") ? j : null)),
          },
        }
      : null,
    handoff,
    lastComment: lc?.decision === "changes" ? (lc.comment ?? null) : null,
    afterLive,
    wrapUp,
  };
}

// ---------------------------------------------------------------- STOP 3: approve (owner only)

async function context(projectId: string) {
  const project = await getProject(projectId);
  if (!project || project.archived_at) return null;
  const channel = await getChannelById(project.channel_id);
  if (!channel) return null;
  return { project, channel };
}

function parseAt(iso: string): Date | null {
  const d = new Date(String(iso ?? ""));
  return Number.isFinite(d.getTime()) ? d : null;
}

/** Editors (and the owner) can save the time they propose; the owner sees it filled in. */
export async function proposeTime(member: Member, projectId: string, atIso: string, now = new Date()): Promise<Ok | Fail> {
  const ctx = await context(projectId);
  if (!ctx) return { ok: false, error: "That video is not here, or it is archived." };
  const at = parseAt(atIso);
  if (!at) return { ok: false, error: "Pick a date and time." };
  const problem = timeProblem(at, now);
  if (problem) return { ok: false, error: problem };
  const u = await readUpload(projectId);
  if (u && !["draft", "awaiting_owner", "cancelled", "failed"].includes(u.status)) return { ok: false, error: "This video is already approved." };
  // A failed upload was approved by the owner: only the owner may take it back to "waiting for the owner".
  if (u?.status === "failed" && member.role !== "owner") return { ok: false, error: "The owner approved this upload. Only the owner can change its time." };
  const row = { project_id: projectId, channel_id: ctx.channel.id, mode: "handoff", publish_at: at.toISOString(), status: "awaiting_owner", updated_at: new Date().toISOString() };
  const { error } = await studioDb().from("uploads").upsert(row, { onConflict: "project_id" });
  if (error) throw new Error("Could not save the time");
  return { ok: true, data: undefined, message: "Time saved." };
}

/** "Send to owner": proposes the time and puts step 11 in front of the owner. */
export async function sendScheduleToOwner(member: Member, projectId: string, atIso: string, now = new Date()): Promise<Ok | Fail> {
  const saved = await proposeTime(member, projectId, atIso, now);
  if (!saved.ok) return saved;
  const steps = await getSteps(projectId);
  const s11 = steps.find((s) => s.step_no === 11);
  if (s11?.state === "needs_owner") {
    await addActivity(projectId, member.id, `${actorOf(member).name} proposed ${istLine(parseAt(atIso)!)} for the upload.`);
    return { ok: true, data: undefined, message: "Sent. It is waiting for the owner." };
  }
  const check = checkAction(steps, 11, "send", member.role);
  if (!check.ok) return { ok: false, error: check.error };
  await setStep(projectId, 11, "needs_owner", null, { actor: actorOf(member), activity: `${actorOf(member).name} sent the upload and schedule to the owner (${istLine(parseAt(atIso)!)}).` });
  return { ok: true, data: undefined, message: "Sent to the owner." };
}

export async function approveSchedule(member: Member, projectId: string, atIso: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<Ok<{ mode: "handoff" | "api" }> | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can approve this. Waiting for the owner." };
  const ctx = await context(projectId);
  if (!ctx) return { ok: false, error: "That video is not here, or it is archived." };
  const { channel } = ctx;
  // Test videos are never scheduled or uploaded (Phase 17): they stop at the hand-off pack.
  if (ctx.project.is_test) return { ok: false, error: TEST_NEVER_UPLOADED };
  const at = parseAt(atIso);
  if (!at) return { ok: false, error: "Pick a date and time." };
  const problem = timeProblem(at, now);
  if (problem) return { ok: false, error: problem };

  const steps = await getSteps(projectId);
  const check = checkAction(steps, 11, "approve", member.role);
  if (!check.ok) return { ok: false, error: check.error };

  // The pack and the file are checked again at the moment of approval.
  const pack = await packView(projectId);
  if (!pack) return { ok: false, error: "Could not read the upload pack. Try again." };
  const missing = packMissing(pack, steps);
  if (missing.length) return { ok: false, error: `The pack is not finished: ${missing[0]!.text}` };
  const video = await finalVideo(projectId);
  if (!video) return { ok: false, error: "There is no finished video yet. Build it on the Build tab first." };
  if (video.gone) return { ok: false, error: "The video was deleted by the 10-day cleanup. Rebuild it (only takes a few minutes) and come back." };
  if (video.expiresAt && Date.parse(video.expiresAt) <= now.getTime() + 10 * 60_000) {
    return { ok: false, error: "The video file is deleted in less than 10 minutes. Rebuild it first so there is time to upload." };
  }

  const settings = await getSettings();
  const mode: "handoff" | "api" = settings.audit_approved ? "api" : "handoff";
  const connected = await isConnected(channel.id);
  if (mode === "api" && !connected) return { ok: false, error: "This channel is not connected to YouTube yet — connect it in Channels.", reason: "not_connected" };
  if (mode === "api" && !(await workerConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE, reason: "not_connected" };

  const busy = await busyTimes(channel.id, projectId, fetchImpl, now);
  const clash = clashInfo(at, busy, now, channel.name, projectId);
  if (clash) return { ok: false, error: clash.text, reason: "clash" };

  const desc = await loadDescription(projectId);
  const lines = summaryLines(summaryPartsOf(pack, video, now.getTime()), at);
  const ytBusy = busy.filter((b) => b.source === "youtube").map((b) => b.at.toISOString());
  const { error: claimError } = await studioDb().rpc("claim_publish_slot", {
    p_project: projectId,
    p_channel: channel.id,
    p_publish_at: at.toISOString(),
    p_mode: mode,
    p_status: mode === "api" ? "uploading" : "approved_handoff",
    p_summary: lines,
    p_user: member.id,
    p_busy: ytBusy,
  });
  if (claimError) {
    if (/slot_clash/.test(String(claimError.message ?? ""))) {
      const fresh = await busyTimes(channel.id, projectId, fetchImpl, now);
      const c = clashInfo(at, fresh, now, channel.name, projectId);
      return { ok: false, error: c?.text ?? "Another video on this channel is less than 6 hours away. Pick another time.", reason: "clash" };
    }
    throw new Error("Could not save the approval");
  }
  const upload = (await readUpload(projectId))!;

  const ins = await studioDb().from("approvals").insert({ project_id: projectId, stop_no: 3, decision: "approved", summary_lines: lines, comment: null, decided_by: member.id });
  if (ins.error) throw new Error("approval not saved");
  await studioDb().from("projects").update({ planned_publish_at: at.toISOString(), updated_at: new Date().toISOString() }).eq("id", projectId);
  const actor = actorOf(member);

  if (mode === "handoff") {
    await setStep(projectId, 11, "running", `Approved for ${istLine(at)} — upload it in YouTube Studio.`, {
      actor,
      activity: `${actor.name} approved the upload for ${istLine(at)} (Studio hand-off).`,
    });
    await startPackZip(member, projectId).catch(() => null);
    return { ok: true, data: { mode }, message: "Approved. Use the hand-off pack to upload in YouTube Studio." };
  }

  const started = await startYoutubeUpload(member, projectId, upload, pack, video, channel, desc);
  if (!started.ok) {
    await patchUpload(upload.id, { status: "failed", error_code: started.code, fail_count: upload.fail_count + 1 });
    return { ok: false, error: started.error };
  }
  await addActivity(projectId, member.id, `${actor.name} approved the upload for ${istLine(at)} (direct upload).`);
  return { ok: true, data: { mode }, message: "Approved. Uploading to YouTube." };
}

export async function askScheduleChanges(member: Member, projectId: string, comment: string): Promise<Ok | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can approve this. Waiting for the owner." };
  const note = comment.trim().slice(0, 1000);
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 11, "changes", member.role, note);
  if (!check.ok) return { ok: false, error: check.error };
  await studioDb().from("approvals").insert({ project_id: projectId, stop_no: 3, decision: "changes", summary_lines: [], comment: note, decided_by: member.id });
  const u = await readUpload(projectId);
  if (u && u.status === "awaiting_owner") await patchUpload(u.id, { status: "draft" });
  const actor = actorOf(member);
  await setStep(projectId, 11, "todo", `Changes asked: ${note}`, { actor, activity: `${actor.name} asked for changes to the upload and schedule: ${note}` });
  return { ok: true, data: undefined, message: "Sent back with your comment." };
}

/** Owner: take the approval back before it is scheduled in Studio (to change the time). Hand-off only. */
export async function undoApproval(member: Member, projectId: string): Promise<Ok | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can change the approval." };
  const u = await readUpload(projectId);
  if (!u || u.status !== "approved_handoff") return { ok: false, error: "Only an approval that is not scheduled yet can be taken back." };
  await patchUpload(u.id, { status: "awaiting_owner" });
  await studioDb().from("projects").update({ planned_publish_at: null }).eq("id", projectId);
  const actor = actorOf(member);
  await setStep(projectId, 11, "needs_owner", "Approval taken back to change the time.", { actor, activity: `${actor.name} took back the upload approval to change the time.` });
  return { ok: true, data: undefined, message: "Approval taken back. Pick the time again." };
}

/** Hand-off: "Mark as scheduled in Studio" with the YouTube link (owner or editor, A16.3). */
export async function markScheduled(member: Member, projectId: string, link: string): Promise<Ok | Fail> {
  if ((await getProject(projectId))?.is_test) return { ok: false, error: TEST_NEVER_UPLOADED };
  const u = await readUpload(projectId);
  if (!u || u.status !== "approved_handoff" || u.mode !== "handoff") return { ok: false, error: "The owner has not approved this upload yet." };
  const id = youtubeIdFromLink(link);
  if (!id) return { ok: false, error: "Paste the youtu.be link Studio showed after scheduling." };
  await patchUpload(u.id, { status: "scheduled", youtube_video_id: id, youtube_url: youtubeUrl(id), marked_scheduled_by: member.id });
  const actor = actorOf(member);
  await setStep(projectId, 11, "done", `Scheduled in YouTube Studio for ${istLine(new Date(u.publish_at!))}.`, {
    actor,
    activity: `${actor.name} scheduled the video in YouTube Studio for ${istLine(new Date(u.publish_at!))}.`,
  });
  return { ok: true, data: undefined, message: "Marked as scheduled." };
}

/**
 * A `failed` upload does not hold its slot on the channel (rule 11), so another video may have taken it since.
 * Before a failed upload is switched back on (hand-off or a direct retry) its time is checked again: a time that has
 * passed (or is under 30 minutes away) sends it back to the owner to pick a new time; otherwise the slot is claimed
 * again in the database (race-safe, 6-hour rule), and a clash also sends it back to the owner.
 */
async function reclaimFailedSlot(
  member: Member,
  u: UploadRow,
  channel: Channel,
  mode: "handoff" | "api",
  fetchImpl: Fetch,
  now: Date,
): Promise<Ok | Fail> {
  const at = u.publish_at ? new Date(u.publish_at) : null;
  const actor = actorOf(member);
  const backToOwner = async (why: string): Promise<Fail> => {
    await patchUpload(u.id, { status: "awaiting_owner", error_code: null });
    await studioDb().from("projects").update({ planned_publish_at: null, updated_at: new Date().toISOString() }).eq("id", u.project_id);
    await setStep(u.project_id, 11, "needs_owner", why, { actor, activity: `Upload sent back to the owner to pick a new time: ${why}` }).catch(() => null);
    return { ok: false, error: `${why} Pick a new time and approve it again.`, reason: "clash" };
  };
  const problem = at ? timeProblem(at, now) : "Pick a date and time.";
  if (problem || !at) return backToOwner(problem ?? "Pick a date and time.");
  const busy = await busyTimes(channel.id, u.project_id, fetchImpl, now);
  const clash = clashInfo(at, busy, now, channel.name, u.project_id);
  if (clash) return backToOwner(clash.text);
  const { error } = await studioDb().rpc("claim_publish_slot", {
    p_project: u.project_id,
    p_channel: channel.id,
    p_publish_at: at.toISOString(),
    p_mode: mode,
    p_status: mode === "api" ? "uploading" : "approved_handoff",
    p_summary: u.summary_lines ?? [],
    p_user: member.id,
    p_busy: busy.filter((b) => b.source === "youtube").map((b) => b.at.toISOString()),
  });
  if (error) {
    if (/slot_clash/.test(String(error.message ?? ""))) {
      const fresh = await busyTimes(channel.id, u.project_id, fetchImpl, now);
      const c = clashInfo(at, fresh, now, channel.name, u.project_id);
      return backToOwner(c?.text ?? "Another video on this channel is less than 6 hours away.");
    }
    throw new Error("Could not save the upload");
  }
  // The claim resets the failure count; keep the real one so "twice failed → hand-off" still holds.
  if (u.fail_count) await patchUpload(u.id, { fail_count: u.fail_count });
  return { ok: true, data: undefined };
}

/** Owner, after a direct upload failed: switch this video to the hand-off pack (its time is checked again first). */
export async function switchToHandoff(member: Member, projectId: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<Ok | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can change this." };
  const ctx = await context(projectId);
  const u = await readUpload(projectId);
  if (!ctx || !u || u.status !== "failed") return { ok: false, error: "This upload has not failed." };
  const claimed = await reclaimFailedSlot(member, u, ctx.channel, "handoff", fetchImpl, now);
  if (!claimed.ok) return claimed;
  const actor = actorOf(member);
  await setStep(projectId, 11, "running", `Approved for ${istLine(new Date(u.publish_at!))} — upload it in YouTube Studio.`, {
    actor,
    activity: `${actor.name} switched the upload to the YouTube Studio hand-off.`,
  });
  await startPackZip(member, projectId).catch(() => null);
  return { ok: true, data: undefined, message: "Switched to the hand-off pack." };
}

/** Owner: try the direct upload again after a failure (refused when "Audit approved" is off — lib/jobs). */
export async function retryDirectUpload(member: Member, projectId: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<Ok | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can do this." };
  const ctx = await context(projectId);
  const u = await readUpload(projectId);
  if (!ctx || !u || u.status !== "failed" || u.mode !== "api") return { ok: false, error: "There is no failed upload to try again." };
  if (u.fail_count >= 2) return { ok: false, error: "YouTube did not accept the upload twice. Use the hand-off pack and upload in YouTube Studio." };
  const pack = await packView(projectId);
  const video = await finalVideo(projectId);
  if (!pack || !video || video.gone) return { ok: false, error: "The video was deleted by the 10-day cleanup. Rebuild it (only takes a few minutes) and come back." };
  const desc = await loadDescription(projectId);
  const claimed = await reclaimFailedSlot(member, u, ctx.channel, "api", fetchImpl, now);
  if (!claimed.ok) return claimed;
  await setStep(projectId, 11, "todo", null, { actor: actorOf(member), activity: null }).catch(() => null);
  const r = await startYoutubeUpload(member, projectId, u, pack, video, ctx.channel, desc);
  if (!r.ok) {
    await patchUpload(u.id, { status: "failed", error_code: r.code, fail_count: u.fail_count + 1 });
    return { ok: false, error: r.error };
  }
  return { ok: true, data: undefined, message: "Uploading to YouTube again." };
}

// ---------------------------------------------------------------- the hand-off zip (worker, free)

export const TEST_NEVER_UPLOADED = "Test videos are never scheduled or uploaded. They stop at the hand-off pack.";

/**
 * STOP 3 for a test video (Phase 17, owner only): checks the pack and the file like the real approval, then makes the
 * hand-off pack. Nothing is scheduled, no slot on the channel is taken (the row stays a draft), and step 11 ends at
 * "Hand-off pack ready" — never "Scheduled".
 */
export async function approveTestHandoff(member: Member, projectId: string): Promise<Ok<{ jobId: string }> | Fail> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can approve this. Waiting for the owner." };
  const ctx = await context(projectId);
  if (!ctx || !ctx.project.is_test) return { ok: false, error: "That test video is not here." };
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 11, "approve", member.role);
  if (!check.ok) return { ok: false, error: check.error };
  const pack = await packView(projectId);
  if (!pack) return { ok: false, error: "Could not read the upload pack. Try again." };
  const missing = packMissing(pack, steps);
  if (missing.length) return { ok: false, error: `The pack is not finished: ${missing[0]!.text}` };
  const video = await finalVideo(projectId);
  if (!video || video.gone) return { ok: false, error: "There is no finished video yet. Build it on the Build tab first." };
  const now = new Date();
  const at = new Date(now.getTime() + 24 * 3600_000); // shown in the pack's settings only; never used to schedule
  const lines = ["TEST video — not scheduled, never uploaded.", "Hand-off pack only."];
  const db = studioDb();
  const existing = await readUpload(projectId);
  const row = { project_id: projectId, channel_id: ctx.channel.id, mode: "handoff", publish_at: at.toISOString(), status: "draft", summary_lines: lines, approved_by: member.id, approved_at: now.toISOString(), updated_at: now.toISOString() };
  const saved = existing ? await db.from("uploads").update(row).eq("id", existing.id) : await db.from("uploads").insert(row);
  if (saved.error) throw new Error("Could not save the approval");
  const ins = await db.from("approvals").insert({ project_id: projectId, stop_no: 3, decision: "approved", summary_lines: lines, comment: null, decided_by: member.id });
  if (ins.error) throw new Error("approval not saved");
  const actor = actorOf(member);
  await setStep(projectId, 11, "running", "TEST video — making the hand-off pack (never scheduled).", { actor, activity: `${actor.name} approved the test video's hand-off pack.` });
  return startPackZip(member, projectId);
}

export async function startPackZip(member: Member, projectId: string): Promise<Ok<{ jobId: string }> | Fail> {
  const ctx = await context(projectId);
  const u = await readUpload(projectId);
  if (!ctx || !u || !u.publish_at) return { ok: false, error: "Approve the upload first." };
  const pack = await packView(projectId);
  const video = await finalVideo(projectId);
  if (!pack || !video || video.gone) return { ok: false, error: "The video was deleted by the 10-day cleanup. Rebuild it (only takes a few minutes) and come back." };
  if (!(await workerConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE, reason: "not_connected" };
  const desc = await loadDescription(projectId);
  const h = handoffInput(pack, ctx.project.title, new Date(u.publish_at), desc);
  const files: Record<string, string> = { video: video.path };
  const db = studioDb();
  for (const slot of ["A", "B", "C"] as const) {
    const t = pack.thumbs.find((x) => x.slot === slot);
    if (!t || !t.ok || t.gone) continue;
    const { data } = await db.from("thumbnails").select("path").eq("project_id", projectId).eq("slot", slot).maybeSingle();
    const p = (data as { path?: string | null } | null)?.path;
    if (p) files[`thumb_${slot}`] = p;
  }
  const stem = fileStem(ctx.project.title);
  const texts: Record<string, string> = {
    "description.txt": desc,
    "tags.txt": tagString(pack.tags),
    "titles.txt": `A: ${h.titles.A}\nB: ${h.titles.B}\nC: ${h.titles.C}\n`,
    "transcript.txt": pack.transcript ?? "",
    "pinned-comment.txt": pack.pinned,
    "settings.txt": settingsText(h, pack.settings.category),
    "credits.txt": pack.credits.line,
  };
  const r = await startJob({
    type: "upload.pack_zip",
    projectId,
    title: `Packing the hand-off zip — ${ctx.project.title}`.slice(0, 200),
    input: { upload_id: u.id, stem, texts, video_name: `${stem}.mp4` },
    files,
    actor: actorOf(member),
  });
  if (!r.ok) return { ok: false, error: r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message };
  await patchUpload(u.id, { zip_job_id: r.jobId });
  return { ok: true, data: { jobId: r.jobId } };
}

export async function onPackZipComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const uploadId = String(job.input?.upload_id ?? "");
  const { data } = await studioDb().from("uploads").select("id, project_id, zip_job_id").eq("id", uploadId).maybeSingle();
  const u = data as { id: string; project_id: string; zip_job_id: string | null } | null;
  if (!u || u.zip_job_id !== job.id) return;
  const path = typeof result.zip_path === "string" && result.zip_path.startsWith(`projects/${u.project_id}/upload_zip/`) ? result.zip_path : null;
  if (path) await patchUpload(u.id, { handoff_zip_path: path });
  if (path && (await getProject(u.project_id))?.is_test) {
    await setStep(u.project_id, 11, "done", "Hand-off pack ready (TEST video — never scheduled).", { actor: null }).catch(() => null);
  }
}

// ---------------------------------------------------------------- direct upload (only after "Audit approved")

async function startYoutubeUpload(
  member: Member,
  projectId: string,
  upload: UploadRow,
  pack: PackView,
  video: FinalVideo,
  channel: Channel,
  desc: string,
): Promise<{ ok: true; jobId: string } | { ok: false; code: string; error: string }> {
  const settings = await getSettings();
  if (!settings.audit_approved) return { ok: false, code: "audit_off", error: AUDIT_OFF_MESSAGE };
  if ((await getProject(projectId))?.is_test) return { ok: false, code: "bad_input", error: TEST_NEVER_UPLOADED };
  const titles = orderedTitles(pack);
  const files: Record<string, string> = { video: video.path };
  const { data } = await studioDb().from("thumbnails").select("path, ok").eq("project_id", projectId).eq("slot", pack.preferred ?? "A").maybeSingle();
  const thumb = data as { path: string | null; ok: boolean } | null;
  // Thumbnail A must still be in storage (24-hour cleanup) — say so in plain words instead of a worker failure.
  if (!thumb?.path || !thumb.ok || fileGone(await fileState(thumb.path))) {
    const t = UPLOAD_ERRORS.thumb_gone!;
    return { ok: false, code: "thumb_gone", error: `${t.what} ${t.try}` };
  }
  files.thumb = thumb.path;
  const r = await startJob({
    type: "youtube.upload",
    projectId,
    stepNo: 11,
    title: "Uploading to YouTube",
    input: {
      upload_id: upload.id,
      channel_slug: channel.slug,
      title: titles.A,
      description: desc,
      tags: pack.tags,
      category_id: String(channel.category_id),
      language: channel.language,
      publish_at: upload.publish_at,
      made_for_kids: Boolean(channel.made_for_kids),
      contains_synthetic_media: pack.settings.altered.value,
      thumb_ext: thumb?.path?.endsWith(".png") ? "png" : "jpg",
    },
    files,
    actor: actorOf(member),
  });
  if (!r.ok) return { ok: false, code: r.reason === "not_connected" ? "not_connected" : "yt_rejected", error: r.reason === "not_connected" ? NOT_CONNECTED_MESSAGE : r.message };
  await patchUpload(upload.id, { job_id: r.jobId, status: "uploading" });
  await countUnits(1650);
  return { ok: true, jobId: r.jobId };
}

export async function onYoutubeUploadComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  const uploadId = String(job.input?.upload_id ?? "");
  const { data } = await studioDb().from("uploads").select(UPLOAD_COLUMNS).eq("id", uploadId).maybeSingle();
  const u = data as UploadRow | null;
  if (!u || u.job_id !== job.id) return;
  const id = typeof result.video_id === "string" && /^[A-Za-z0-9_-]{6,20}$/.test(result.video_id) ? result.video_id : null;
  if (!id) {
    await patchUpload(u.id, { status: "failed", error_code: "yt_rejected", fail_count: u.fail_count + 1 });
    return;
  }
  await patchUpload(u.id, { status: "scheduled", youtube_video_id: id, youtube_url: youtubeUrl(id), error_code: null });
  await setStep(u.project_id, 11, "done", `Scheduled on YouTube for ${istLine(new Date(u.publish_at!))}.`, { actor: null, activity: null }).catch(() => null);
  await addActivity(u.project_id, null, `Scheduled on YouTube for ${istLine(new Date(u.publish_at!))}.`).catch(() => undefined);
}

export async function onYoutubeUploadFailed(job: JobRow, code: string): Promise<void> {
  const uploadId = String(job.input?.upload_id ?? "");
  const { data } = await studioDb().from("uploads").select(UPLOAD_COLUMNS).eq("id", uploadId).maybeSingle();
  const u = data as UploadRow | null;
  if (!u || u.job_id !== job.id) return;
  await patchUpload(u.id, { status: "failed", error_code: /^[a-z_]{2,40}$/.test(code) ? code : "yt_rejected", fail_count: u.fail_count + 1 });
}

// ---------------------------------------------------------------- step 12: after it goes live

async function liveUpload(projectId: string, now: Date): Promise<UploadRow | Fail> {
  const u0 = await readUpload(projectId);
  if (!u0 || !u0.publish_at || !["scheduled", "live", "done"].includes(u0.status)) return { ok: false, error: "Schedule the video first." };
  const u = await liveNow(u0, now);
  if (Date.parse(u.publish_at!) > now.getTime()) return { ok: false, error: goesLiveIn(new Date(u.publish_at!), now).replace(/\.$/, "") + ". Check it after that." };
  return u;
}

export async function tickAfterLive(member: Member, projectId: string, key: AfterLiveKey, ok: boolean, noteIn: string, now = new Date()): Promise<Ok | Fail> {
  if (!(AFTER_LIVE_KEYS as readonly string[]).includes(key)) return { ok: false, error: "That check is not here." };
  const u = await liveUpload(projectId, now);
  if ("ok" in u) return u;
  const note = noteIn.replace(/\s+/g, " ").trim().slice(0, 500);
  const { error } = await studioDb()
    .from("after_live_checks")
    .upsert({ upload_id: u.id, key, ok, note, auto: false, checked_by: member.id, checked_at: new Date().toISOString() }, { onConflict: "upload_id,key" });
  if (error) throw new Error("Could not save the check");
  return { ok: true, data: undefined };
}

/** "Check on YouTube" (direct mode, channel connected): pre-fills what the API can see. A/B must be checked in Studio. */
export async function checkOnYouTube(member: Member, projectId: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<Ok<{ lines: string[] }> | Fail> {
  const u = await liveUpload(projectId, now);
  if ("ok" in u) return u;
  if (!u.youtube_video_id) return { ok: false, error: "Paste the YouTube link first." };
  const ctx = await context(projectId);
  if (!ctx) return { ok: false, error: "That video is not here." };
  const r = await checkVideoOnYouTube(ctx.channel.slug, u.youtube_video_id, fetchImpl);
  if (!r.ok) {
    const t = r.code === "not_connected" ? UPLOAD_ERRORS.not_connected! : UPLOAD_ERRORS[r.code] ?? { what: "YouTube did not answer.", try: "Try again in a minute." };
    return { ok: false, error: `${t.what} ${t.try}` };
  }
  const c = r.check;
  if (!c.found) return { ok: false, error: "YouTube cannot find this video. Check the link." };
  const db = studioDb();
  const auto = async (key: AfterLiveKey, ok: boolean, note: string) => {
    const { data } = await db.from("after_live_checks").select("auto, ok").eq("upload_id", u.id).eq("key", key).maybeSingle();
    const prev = data as { auto: boolean; ok: boolean } | null;
    if (prev && !prev.auto) return; // a member's own tick wins
    await db.from("after_live_checks").upsert({ upload_id: u.id, key, ok, note, auto: true, checked_by: member.id, checked_at: new Date().toISOString() }, { onConflict: "upload_id,key" });
  };
  await auto("chapters", c.chapters.ok, c.chapters.ok ? "" : `YouTube reads ${c.chapters.count} chapter times from the description.`);
  await auto("subtitles", c.captions, c.captions ? "" : "No subtitle track yet — run Auto-sync in Studio.");
  await auto("language", languageMatches(ctx.channel.language, c.language), languageMatches(ctx.channel.language, c.language) ? "" : `YouTube says ${c.language ?? "no language"}.`);
  await auto("ab_test", false, c.isPublic ? "Must be checked in Studio." : `The video is ${c.privacy || "not public"} — the A/B test starts once it is public. Must be checked in Studio.`);
  await patchUpload(u.id, { checked_on_youtube_at: new Date().toISOString() });
  return { ok: true, data: { lines: [`Public: ${c.isPublic ? "yes" : "no"}`, `Chapters: ${c.chapters.count}`, `Subtitles: ${c.captions ? "yes" : "no"}`] }, message: "Filled in from YouTube. Check the A/B test in Studio." };
}

export async function markStep12Done(member: Member, projectId: string, now = new Date()): Promise<Ok<{ report: string[] }> | Fail> {
  const u = await liveUpload(projectId, now);
  if ("ok" in u) return u;
  const steps = await getSteps(projectId);
  const check = checkAction(steps, 12, "done", member.role);
  if (!check.ok) return { ok: false, error: check.error };
  const { data } = await studioDb().from("after_live_checks").select("key, ok, note").eq("upload_id", u.id);
  const ticks = ((data ?? []) as AfterLiveTick[]).map((t) => ({ key: t.key, ok: Boolean(t.ok), note: t.note ?? "" }));
  const problem = step12Problem(ticks);
  if (problem) return { ok: false, error: problem };
  const report = afterLiveReport(ticks, actorOf(member).name, now);
  await patchUpload(u.id, { step12_report: report });
  const actor = actorOf(member);
  await setStep(projectId, 12, "done", report.slice(0, 4).join(" "), { actor, activity: `${actor.name} checked the video after it went live.` });
  return { ok: true, data: { report }, message: "Step 12 done." };
}

// ---------------------------------------------------------------- step 13: wrap up

export async function searchNextTopic(member: Member, projectId: string, topic: string, fetchImpl: Fetch = fetch): Promise<Ok<{ runId: string; coverage: string; results: NextTopicResult[] }> | Fail> {
  const ctx = await context(projectId);
  if (!ctx) return { ok: false, error: "That video is not here, or it is archived." };
  const r = await runNextTopicSearch(member, projectId, ctx.channel.id, topic, fetchImpl);
  if (!r.ok) return r;
  return { ok: true, data: { runId: r.data.runId, coverage: r.data.coverage, results: r.data.results }, message: r.message };
}

export async function suggestNextTopic(member: Member, projectId: string, runId: string, topic: string): Promise<Ok<{ jobId: string }> | Fail> {
  const ctx = await context(projectId);
  if (!ctx) return { ok: false, error: "That video is not here, or it is archived." };
  const r = await startNextTopicIdeas(member, projectId, ctx.channel.id, runId, topic);
  return r.ok ? { ok: true, data: r.data, message: r.message } : { ok: false, error: r.error };
}

/** Claude's ideas from a finished "Suggest next topic" job (angles), for the wrap-up form. */
export async function nextTopicIdeas(projectId: string, jobId: string): Promise<{ angle: string; why: string }[] | null> {
  const job = await loadJob(jobId).catch(() => null);
  if (!job || job.project_id !== projectId || job.type !== "llm.angles" || job.status !== "done") return null;
  const angles = Array.isArray(job.result?.angles) ? (job.result!.angles as { angle?: string; why_not_covered?: string }[]) : [];
  return angles.slice(0, 5).map((a) => ({ angle: String(a.angle ?? "").slice(0, 200), why: String(a.why_not_covered ?? "").slice(0, 300) }));
}

export type WrapUpInput = { topic: string; finalTitle: string; worked: string; broke: string; nextTopic: string; searchRunId: string | null };

export async function saveWrapUp(member: Member, projectId: string, f: WrapUpInput, now = new Date()): Promise<Ok | Fail> {
  const ctx = await context(projectId);
  if (!ctx) return { ok: false, error: "That video is not here, or it is archived." };
  const u = await readUpload(projectId);
  if (!u || !["scheduled", "live", "done"].includes(u.status)) return { ok: false, error: "Schedule the video first." };
  const clean = (s: string, n: number) => String(s ?? "").replace(/\r\n/g, "\n").trim().slice(0, n);
  const next = clean(f.nextTopic, 300).replace(/\s+/g, " ");
  let runId: string | null = null;
  if (next) {
    // Build decisions: never suggest a topic without searching YouTube first (enforced here, and by the table).
    const run = f.searchRunId ? await wrapUpSearchRun(projectId, f.searchRunId, next, now) : null;
    if (!run) return { ok: false, error: "Search YouTube for this next topic first (press Search YouTube first)." };
    runId = run.id;
  }
  const { error } = await studioDb()
    .from("channel_notes")
    .insert({
      channel_id: ctx.channel.id,
      project_id: projectId,
      topic: clean(f.topic, 300) || ctx.project.title,
      final_title: clean(f.finalTitle, 100),
      publish_at: u.publish_at,
      worked: clean(f.worked, 2000),
      broke: clean(f.broke, 2000),
      next_topic: next,
      next_topic_search_run_id: runId,
      created_by: member.id,
    });
  if (error) throw new Error("Could not save the notes");
  const steps = await getSteps(projectId);
  const s13 = steps.find((s) => s.step_no === 13)?.state;
  const actor = actorOf(member);
  if (s13 !== "done") {
    const check = checkAction(steps, 13, "done", member.role);
    if (check.ok) await setStep(projectId, 13, "done", "Wrap-up notes saved for the channel.", { actor, activity: `${actor.name} saved the wrap-up notes for ${ctx.channel.name}.` });
  }
  const after = await getSteps(projectId);
  if (after.every((s) => s.state === "done" || s.state === "skipped")) await patchUpload(u.id, { status: "done" });
  return { ok: true, data: undefined, message: "Notes saved on the channel's page." };
}

export type ChannelNote = { id: string; projectId: string | null; date: string; title: string; topic: string; worked: string; broke: string; nextTopic: string };

export async function channelNotes(channelId: string): Promise<ChannelNote[]> {
  const { data, error } = await studioDb()
    .from("channel_notes")
    .select("id, project_id, topic, final_title, publish_at, worked, broke, next_topic, created_at")
    .eq("channel_id", channelId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Could not read the notes");
  return ((data ?? []) as { id: string; project_id: string | null; topic: string; final_title: string; publish_at: string | null; worked: string; broke: string; next_topic: string; created_at: string }[]).map((n) => ({
    id: n.id,
    projectId: n.project_id,
    date: n.publish_at ?? n.created_at,
    title: n.final_title || n.topic,
    topic: n.topic,
    worked: n.worked,
    broke: n.broke,
    nextTopic: n.next_topic,
  }));
}

// ---------------------------------------------------------------- the Schedule board and Home reminders

export type BoardState = "Waiting for owner" | "Approved — upload in Studio" | "Uploading" | "Scheduled" | "Live" | "Done" | "Failed";
export type BoardItem = { projectId: string; title: string; at: string | null; state: BoardState; tooClose: boolean };
export type BoardChannel = { id: string; name: string; slug: string; items: BoardItem[] };

const BOARD_STATE: Partial<Record<UploadStatus, BoardState>> = {
  awaiting_owner: "Waiting for owner",
  approved_handoff: "Approved — upload in Studio",
  uploading: "Uploading",
  scheduled: "Scheduled",
  live: "Live",
  done: "Done",
  failed: "Failed",
};

/** Upcoming and recent items (the last 14 days) per channel. */
export async function scheduleBoard(now = new Date()): Promise<{ channels: BoardChannel[] }> {
  const { tooClose } = await import("@/lib/schedule/slots");
  const db = studioDb();
  const [{ data: ch }, { data: ups }] = await Promise.all([
    db.from("channels").select("id, name, slug, sort").order("sort", { ascending: true }),
    db.from("uploads").select("id, project_id, channel_id, publish_at, status").in("status", Object.keys(BOARD_STATE)),
  ]);
  const since = now.getTime() - 14 * 86400_000;
  let rows = ((ups ?? []) as { id: string; project_id: string; channel_id: string; publish_at: string | null; status: UploadStatus }[]).filter((u) => !u.publish_at || Date.parse(u.publish_at) >= since);
  // Scheduled → Live when the time has passed.
  rows = rows.map((u) => (u.status === "scheduled" && u.publish_at && Date.parse(u.publish_at) <= now.getTime() ? { ...u, status: "live" as const } : u));
  const pids = rows.map((r) => r.project_id);
  const titles = new Map<string, string>();
  if (pids.length) {
    const { data: ps } = await db.from("projects").select("id, title, archived_at").in("id", pids);
    for (const p of (ps ?? []) as { id: string; title: string; archived_at: string | null }[]) if (!p.archived_at) titles.set(p.id, p.title);
  }
  const channels = ((ch ?? []) as { id: string; name: string; slug: string }[]).map((c) => {
    const mine = rows.filter((r) => r.channel_id === c.id && titles.has(r.project_id));
    const close = tooClose(mine.filter((r) => HOLDS_SLOT.includes(r.status) || r.status === "awaiting_owner").map((r) => ({ id: r.id, at: r.publish_at ? new Date(r.publish_at) : null })));
    const items: BoardItem[] = mine
      .sort((a, b) => (a.publish_at ?? "9").localeCompare(b.publish_at ?? "9"))
      .map((r) => ({ projectId: r.project_id, title: titles.get(r.project_id) ?? "", at: r.publish_at, state: BOARD_STATE[r.status]!, tooClose: close.has(r.id) }));
    return { id: c.id, name: c.name, slug: c.slug, items };
  });
  return { channels };
}

export type Reminder = { projectId: string; title: string; publishAt: string };

/** Home "Needs you": videos that went live at least 30 minutes ago whose step 12 is not done (A16.5). */
export async function afterLiveReminders(now = new Date()): Promise<Reminder[]> {
  const db = studioDb();
  const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
  const { data } = await db.from("uploads").select("project_id, publish_at, status").in("status", ["scheduled", "live"]).lte("publish_at", cutoff);
  const rows = (data ?? []) as { project_id: string; publish_at: string }[];
  if (!rows.length) return [];
  const pids = rows.map((r) => r.project_id);
  const [{ data: ps }, { data: st }] = await Promise.all([
    db.from("projects").select("id, title, archived_at").in("id", pids),
    db.from("project_steps").select("project_id, step_no, state").in("project_id", pids).eq("step_no", 12),
  ]);
  const open = new Set(((st ?? []) as { project_id: string; state: string }[]).filter((s) => s.state !== "done" && s.state !== "skipped").map((s) => s.project_id));
  const projects = new Map(((ps ?? []) as { id: string; title: string; archived_at: string | null }[]).filter((p) => !p.archived_at).map((p) => [p.id, p.title]));
  return rows.filter((r) => open.has(r.project_id) && projects.has(r.project_id)).map((r) => ({ projectId: r.project_id, title: projects.get(r.project_id)!, publishAt: r.publish_at }));
}

export type { ClashInfo };
