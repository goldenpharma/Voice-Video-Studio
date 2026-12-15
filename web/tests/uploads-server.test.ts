import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { fromIst } from "@/lib/schedule/slots";

// Phase 16 — STOP 3 on the server: owner only; time, pack, file and the 6-hour rule checked again at approval;
// hand-off by default and the direct upload only with "Audit approved"; mark as scheduled; step 12 and step 13 rules.

let db: FakeDb;
let audit = false;
let connected = false;
let videoGone = false;
let thumbGone = false;
let packDone = true;
let ytScheduled: { video_id: string; title: string; publish_at: string }[] = [];
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string>; stepNo?: number | null }[] = [];
const stepCalls: { no: number; state: string; summary: string | null }[] = [];

const P = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const ist = (day: number, h: number, m = 0) => fromIst({ year: 2026, month: 12, day, hour24: h, minute: m })!;
const NOW = ist(10, 9);

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, audit_approved: audit })) }));
vi.mock("@/lib/worker-config", () => ({ workerConnected: vi.fn(async () => true) }));
vi.mock("@/lib/projects", () => ({
  getProject: vi.fn(async (id: string) => (id === P || id === P2 ? { id, title: "Dead Phone Carriers", channel_id: "c1", archived_at: null, planned_publish_at: null } : null)),
}));
vi.mock("@/lib/channels", () => ({
  getChannelById: vi.fn(async () => ({ id: "c1", name: "Handset Graveyard", slug: "handset-graveyard", language: "en-US", made_for_kids: false, category_id: 28, schedule_time_ist: "00:00", youtube_channel_id: null })),
}));
vi.mock("@/lib/steps", () => ({
  getSteps: vi.fn(async (pid: string) => db.rows("project_steps").filter((s) => s.project_id === pid)),
  setStep: vi.fn(async (pid: string, no: number, state: string, summary: string | null) => {
    stepCalls.push({ no, state, summary });
    const s = db.rows("project_steps").find((x) => x.project_id === pid && x.step_no === no);
    if (s) Object.assign(s, { state, summary });
  }),
  addActivity: vi.fn(async () => undefined),
  refreshStatus: vi.fn(async () => "live"),
}));
vi.mock("@/lib/voiceovers", () => ({
  fileState: vi.fn(async (path: string) => ({ path, expires_at: new Date(NOW.getTime() + 19 * 3600_000).toISOString(), deleted_at: null })),
  fileGone: vi.fn((f: { path?: string } | null) => (f?.path?.includes("/thumbnail/") ? thumbGone : videoGone)),
  signedUrlFor: vi.fn(async (p: string | null) => (p ? `https://signed/${p}` : null)),
}));
vi.mock("@/lib/upload-pack", () => ({
  packView: vi.fn(async () => ({
    projectId: P,
    channel: { name: "Handset Graveyard", slug: "handset-graveyard", language: "en-US" },
    thumbs: (["A", "B", "C"] as const).map((slot) => ({ slot, ok: true, gone: false })),
    titles: [
      { slot: "A", title: "Why Dead Phone Carriers Failed" },
      { slot: "B", title: "The Carriers Nobody Remembers" },
      { slot: "C", title: "Gone in a Decade" },
    ],
    preferred: "A",
    chapters: [
      { t0: 0, title: "Intro" },
      { t0: 60, title: "Rise" },
      { t0: 200, title: "Fall" },
    ],
    tags: ["dead phones", "carriers", "nokia", "phone history", "mobile", "telecom", "failed", "tech"],
    pinned: "Which carrier did you use?",
    transcript: "One. Two. Three.",
    transcriptParts: ["One.", "Two.", "Three."],
    credits: { line: "Photo — CC BY 2.0" },
    claude: { connected: false },
    settings: { language: "English (United States)", madeForKids: false, altered: { value: true, text: "Yes" }, comments: "On", category: "Science & Technology" },
    sections: Object.fromEntries(["thumbnails", "titles", "description", "tags", "pinned", "transcript", "settings"].map((k) => [k, { done: packDone || k === "settings", problems: packDone ? [] : ["Write the hook."] }])),
  })),
}));
vi.mock("@/lib/youtube-oauth", () => ({
  isConnected: vi.fn(async () => connected),
  scheduledOnYouTube: vi.fn(async () => ytScheduled),
  checkVideoOnYouTube: vi.fn(async () => ({
    ok: true,
    check: { found: true, isPublic: true, privacy: "public", chapters: { count: 3, ok: true }, captions: false, language: "en-GB" },
  })),
}));
vi.mock("@/lib/youtube", () => ({ countUnits: vi.fn(async () => undefined) }));
vi.mock("@/lib/research", () => ({
  searchNextTopic: vi.fn(async (_m: unknown, pid: string, _c: string, topic: string) => {
    const id = "33333333-3333-4333-8333-333333333333";
    db.rows("research_runs").push({ id, project_id: pid, kind: "search", status: "done", created_at: NOW.toISOString(), input: { topic_key: topic.toLowerCase() } });
    return { ok: true, data: { runId: id, topic, coverage: "2 videos cover this closely.", results: [] } };
  }),
  wrapUpSearchRun: vi.fn(async (pid: string, runId: string, topic: string) => {
    const r = db.rows("research_runs").find((x) => x.id === runId && x.project_id === pid);
    return r && (r.input as { topic_key: string }).topic_key === topic.toLowerCase() ? { id: runId, output: {} } : null;
  }),
  startNextTopicIdeas: vi.fn(async () => ({ ok: true, data: { jobId: "j" } })),
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  AUDIT_OFF_MESSAGE: "Direct upload is switched off until the YouTube audit is approved. Use the hand-off pack.",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; stepNo?: number | null }) => {
    started.push(req);
    return { ok: true, jobId: `00000000-0000-4000-8000-00000000000${started.length}`, sent: true };
  }),
  loadJob: vi.fn(async () => null),
}));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Ravi" } as const;
const up = await import("@/lib/uploads");
const { summaryLines, youtubeIdFromLink, handoffChecklist, step12Problem, afterLiveReport, tagString } = await import("@/lib/schedule/summary");

/** The database function's rule in JS: advisory-locked check of the channel's other uploads, then the upsert. */
function claimSlot(a: Record<string, unknown>) {
  const at = Date.parse(String(a.p_publish_at));
  const holds = ["approved_handoff", "uploading", "scheduled", "live", "done"];
  const clash = db
    .rows("uploads")
    .find((u) => u.channel_id === a.p_channel && u.project_id !== a.p_project && u.publish_at && holds.includes(String(u.status)) && Math.abs(Date.parse(String(u.publish_at)) - at) < 6 * 3600_000);
  const busy = ((a.p_busy as string[]) ?? []).find((b) => Math.abs(Date.parse(b) - at) < 6 * 3600_000);
  if (clash || busy) throw new Error("slot_clash");
  const row = { project_id: a.p_project, channel_id: a.p_channel, mode: a.p_mode, publish_at: new Date(at).toISOString(), status: a.p_status, summary_lines: a.p_summary, approved_by: a.p_user, fail_count: 0 };
  const existing = db.rows("uploads").find((u) => u.project_id === a.p_project);
  if (existing) Object.assign(existing, row);
  else db.rows("uploads").push({ id: `u-${String(a.p_project).slice(0, 4)}`, step12_report: [], ...row });
  return existing?.id ?? `u-${String(a.p_project).slice(0, 4)}`;
}

beforeEach(() => {
  db = new FakeDb();
  db.rpcHandlers.claim_publish_slot = claimSlot;
  audit = false;
  connected = false;
  videoGone = false;
  thumbGone = false;
  packDone = true;
  ytScheduled = [];
  started.length = 0;
  stepCalls.length = 0;
  for (const pid of [P, P2]) {
    for (let no = 1; no <= 13; no++) db.rows("project_steps").push({ project_id: pid, step_no: no, state: no <= 10 ? "done" : no === 11 ? "needs_owner" : "todo", summary: "", fail_count: 0 });
    db.rows("projects").push({ id: pid, title: "Dead Phone Carriers", planned_publish_at: null });
    db.rows("renders").push({ project_id: pid, kind: "full", status: "ready", video_path: `projects/${pid}/render_full/v.mp4`, duration_video: 561, bytes: 142 * 1024 * 1024, created_at: "2026-12-10T01:00:00Z" });
    db.rows("thumbnails").push({ project_id: pid, slot: "A", path: `projects/${pid}/thumbnail/a.png`, ok: true });
  }
  db.rows("upload_packs").push({ project_id: P, description_final: "Hook.\n\n0:00 Intro\n1:00 Rise\n3:20 Fall" });
});

describe("the 10-line summary", () => {
  it("is exactly 10 lines in the plan's words", () => {
    const lines = summaryLines(
      {
        channelName: "Handset Graveyard",
        titleA: "Why Dead Phone Carriers Failed",
        languageLabel: "English (United States)",
        madeForKids: false,
        alteredText: "Yes",
        thumbs: { A: true, B: true, C: true },
        chapters: 9,
        firstAtZero: true,
        tags: 10,
        comments: "On",
        category: "Science & Technology",
        transcript: true,
        video: { seconds: 561, bytes: 142 * 1024 * 1024, countdown: "Deleted in 19 h 0 min" },
      },
      ist(12, 0),
    );
    expect(lines).toEqual([
      "Channel: Handset Graveyard",
      "Title A: Why Dead Phone Carriers Failed",
      "Publish: 12/12/2026 at 12:00 AM IST",
      "Language: English (United States) · Not made for kids",
      "Altered or synthetic content: Yes",
      "Thumbnail A ready · B and C kept for the A/B test",
      "Chapters: 9, first at 0:00",
      "Tags: 10 · Comments on · Category: Science & Technology",
      "Subtitles: Auto-sync with the saved transcript (after upload)",
      "Video: 9:21 · 142 MB · deleted from the studio in 19 h 0 min",
    ]);
  });
});

describe("STOP 3 approval (owner only, checked on the server)", () => {
  it("refuses an editor, whatever they send", async () => {
    expect(await up.approveSchedule(EDITOR, P, ist(12, 0).toISOString(), fetch, NOW)).toMatchObject({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    expect(db.rpcCalls).toHaveLength(0);
  });

  it("refuses a past time, a time under 30 minutes away, an unfinished pack and a deleted video", async () => {
    expect((await up.approveSchedule(OWNER, P, ist(10, 8).toISOString(), fetch, NOW)) as { error: string }).toMatchObject({ error: "That time has passed. Pick a time in the future." });
    expect(await up.approveSchedule(OWNER, P, ist(10, 9, 20).toISOString(), fetch, NOW)).toMatchObject({ error: "Pick a time at least 30 minutes from now." });
    packDone = false;
    expect(await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW)).toMatchObject({ ok: false, error: "The pack is not finished: Thumbnails: Write the hook." });
    packDone = true;
    videoGone = true;
    expect(await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW)).toMatchObject({ ok: false, error: expect.stringContaining("deleted by the 10-day cleanup") });
  });

  it("hand-off by default: claims the slot, saves the 10 lines, step 11 waits for the Studio upload, the zip is packed", async () => {
    const r = await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    expect(r).toMatchObject({ ok: true, data: { mode: "handoff" } });
    const call = db.rpcCalls.find((c) => c.fn === "claim_publish_slot")!;
    expect(call.args).toMatchObject({ p_project: P, p_mode: "handoff", p_status: "approved_handoff", p_publish_at: "2026-12-11T18:30:00.000Z" });
    expect((call.args!.p_summary as string[]).length).toBe(10);
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 3, decision: "approved", decided_by: "m1" });
    expect(stepCalls.at(-1)).toMatchObject({ no: 11, state: "running" });
    expect(started.map((s) => s.type)).toEqual(["upload.pack_zip"]);
    expect(Object.keys(started[0]!.input.texts as object).sort()).toEqual(["credits.txt", "description.txt", "pinned-comment.txt", "settings.txt", "tags.txt", "titles.txt", "transcript.txt"]);
    expect(db.rows("projects").find((p) => p.id === P)!.planned_publish_at).toBe("2026-12-11T18:30:00.000Z");
  });

  it("refuses a time within 6 hours of another video on the channel and names the next free slot", async () => {
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    const r = await up.approveSchedule(OWNER, P2, ist(12, 3).toISOString(), fetch, NOW);
    expect(r).toMatchObject({ ok: false, reason: "clash" });
    expect((r as { error: string }).error).toContain("Next free slot: 12/12/2026 at 6:00 AM IST.");
    // Videos already scheduled on YouTube count too.
    ytScheduled = [{ video_id: "abcdefghijk", title: "On YouTube", publish_at: ist(14, 1).toISOString() }];
    expect(await up.approveSchedule(OWNER, P2, ist(14, 0).toISOString(), fetch, NOW)).toMatchObject({ ok: false, reason: "clash" });
  });

  it("is race-safe: if the database refuses the slot, nothing is approved", async () => {
    db.rpcHandlers.claim_publish_slot = () => {
      throw new Error("slot_clash");
    };
    const r = await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    expect(r).toMatchObject({ ok: false, reason: "clash" });
    expect(db.rows("approvals")).toHaveLength(0);
    expect(stepCalls).toHaveLength(0);
  });

  it("direct upload only with Audit approved, and only for a connected channel; sends title A and thumbnail A, no captions", async () => {
    audit = true;
    expect(await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW)).toMatchObject({ ok: false, error: "This channel is not connected to YouTube yet — connect it in Channels." });
    connected = true;
    const r = await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    expect(r).toMatchObject({ ok: true, data: { mode: "api" } });
    const job = started.find((s) => s.type === "youtube.upload")!;
    expect(job.stepNo).toBe(11);
    expect(job.input).toMatchObject({ title: "Why Dead Phone Carriers Failed", language: "en-US", publish_at: "2026-12-11T18:30:00.000Z", contains_synthetic_media: true, made_for_kids: false });
    expect(Object.keys(job.files!).sort()).toEqual(["thumb", "video"]);
    expect(JSON.stringify(job.input)).not.toMatch(/srt|caption|token/i);
  });

  it("the owner can send it back with a comment; editors send it to the owner with a proposed time", async () => {
    expect((await up.askScheduleChanges(EDITOR, P, "x")).ok).toBe(false);
    expect(await up.askScheduleChanges(OWNER, P, "Move it to Saturday")).toMatchObject({ ok: true });
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 3, decision: "changes", comment: "Move it to Saturday" });
    expect(await up.sendScheduleToOwner(EDITOR, P, ist(13, 0).toISOString(), NOW)).toMatchObject({ ok: true });
    expect(db.rows("uploads")[0]).toMatchObject({ status: "awaiting_owner", publish_at: ist(13, 0).toISOString() });
    expect(stepCalls.at(-1)).toMatchObject({ no: 11, state: "needs_owner" });
  });
});

describe("after approval", () => {
  it("anyone marks it scheduled in Studio with the youtu.be link; a bad link is refused", async () => {
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    expect(await up.markScheduled(EDITOR, P, "https://example.com/x")).toMatchObject({ ok: false });
    expect(await up.markScheduled(EDITOR, P, "https://youtu.be/dQw4w9WgXcQ")).toMatchObject({ ok: true });
    expect(db.rows("uploads")[0]).toMatchObject({ status: "scheduled", youtube_video_id: "dQw4w9WgXcQ", youtube_url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(stepCalls.at(-1)).toMatchObject({ no: 11, state: "done" });
  });

  it("step 12 waits for the publish time, needs every tick or a note, then writes a 5-line report", async () => {
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    await up.markScheduled(OWNER, P, "dQw4w9WgXcQ");
    Object.assign(db.rows("project_steps").find((s) => s.project_id === P && s.step_no === 11)!, { state: "done" });
    expect(await up.tickAfterLive(EDITOR, P, "ab_test", true, "", NOW)).toMatchObject({ ok: false, error: expect.stringContaining("Goes live in") });
    const later = ist(12, 1);
    for (const k of ["ab_test", "subtitles", "chapters"] as const) await up.tickAfterLive(EDITOR, P, k, true, "", later);
    expect(await up.markStep12Done(EDITOR, P, later)).toMatchObject({ ok: false });
    await up.tickAfterLive(EDITOR, P, "language", false, "Shows English (United Kingdom); fixed it.", later);
    const r = await up.markStep12Done(EDITOR, P, later);
    expect(r.ok && r.data.report).toHaveLength(5);
    expect(db.rows("uploads")[0]!.status).toBe("live");
    expect(stepCalls.at(-1)).toMatchObject({ no: 12, state: "done" });
  });

  it("Check on YouTube pre-fills what the API can see and leaves the A/B test to Studio", async () => {
    audit = true;
    connected = true;
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    await up.onYoutubeUploadComplete({ id: db.rows("uploads")[0]!.job_id, input: { upload_id: db.rows("uploads")[0]!.id } } as never, { video_id: "dQw4w9WgXcQ" });
    expect(db.rows("uploads")[0]).toMatchObject({ status: "scheduled", youtube_video_id: "dQw4w9WgXcQ" });
    const r = await up.checkOnYouTube(OWNER, P, fetch, ist(12, 2));
    expect(r.ok).toBe(true);
    const checks = Object.fromEntries(db.rows("after_live_checks").map((c) => [c.key, c]));
    expect(checks.chapters).toMatchObject({ ok: true, auto: true });
    expect(checks.subtitles).toMatchObject({ ok: false });
    expect(checks.language).toMatchObject({ ok: false, note: "YouTube says en-GB." });
    expect(checks.ab_test).toMatchObject({ ok: false, note: "Must be checked in Studio." });
  });

  it("a failed direct upload is recorded; the owner can switch to the hand-off pack", async () => {
    audit = true;
    connected = true;
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    const jobId = db.rows("uploads")[0]!.job_id;
    await up.onYoutubeUploadFailed({ id: jobId, input: { upload_id: db.rows("uploads")[0]!.id } } as never, "yt_quota");
    expect(db.rows("uploads")[0]).toMatchObject({ status: "failed", error_code: "yt_quota", fail_count: 1 });
    expect((await up.switchToHandoff(EDITOR, P)).ok).toBe(false);
    expect(await up.switchToHandoff(OWNER, P, fetch, NOW)).toMatchObject({ ok: true }); // the test clock: real "now" passed the 12/12 slot
    expect(db.rows("uploads")[0]).toMatchObject({ status: "approved_handoff", mode: "handoff" });
  });
});

describe("rule 11 when a failed upload is switched back on (tidy-up)", () => {
  async function failDirect(pid: string, at: Date) {
    audit = true;
    connected = true;
    expect(await up.approveSchedule(OWNER, pid, at.toISOString(), fetch, NOW)).toMatchObject({ ok: true });
    const u = db.rows("uploads").find((x) => x.project_id === pid)!;
    await up.onYoutubeUploadFailed({ id: u.job_id, input: { upload_id: u.id } } as never, "yt_quota");
    expect(u).toMatchObject({ status: "failed" });
    return u;
  }
  /** P failed (no slot held); P2 then takes a time 2 hours away. */
  async function slotTaken() {
    const u = await failDirect(P, ist(12, 0));
    audit = false;
    expect(await up.approveSchedule(OWNER, P2, ist(12, 2).toISOString(), fetch, NOW)).toMatchObject({ ok: true });
    return u;
  }

  it("hand-off switch: a slot taken by another video sends it back to the owner to re-pick", async () => {
    const u = await slotTaken();
    const r = await up.switchToHandoff(OWNER, P, fetch, NOW);
    expect(r).toMatchObject({ ok: false, reason: "clash" });
    expect((r as { error: string }).error).toContain("Next free slot");
    expect(u).toMatchObject({ status: "awaiting_owner" });
    expect(stepCalls.at(-1)).toMatchObject({ no: 11, state: "needs_owner" });
    expect(started.filter((s) => s.type === "upload.pack_zip")).toHaveLength(1); // only P2's
  });

  it("direct retry: a slot taken by another video sends it back to the owner; nothing is uploaded", async () => {
    const u = await slotTaken();
    audit = true;
    const before = started.filter((s) => s.type === "youtube.upload").length;
    expect(await up.retryDirectUpload(OWNER, P, fetch, NOW)).toMatchObject({ ok: false, reason: "clash" });
    expect(u).toMatchObject({ status: "awaiting_owner" });
    expect(started.filter((s) => s.type === "youtube.upload")).toHaveLength(before);
  });

  it("a time that has passed is never re-activated, for either way back", async () => {
    const u = await failDirect(P, ist(10, 12));
    const later = ist(10, 13);
    expect(await up.retryDirectUpload(OWNER, P, fetch, later)).toMatchObject({ ok: false, error: expect.stringContaining("That time has passed") });
    expect(u).toMatchObject({ status: "awaiting_owner" });
    Object.assign(u, { status: "failed" });
    expect(await up.switchToHandoff(OWNER, P, fetch, later)).toMatchObject({ ok: false, error: expect.stringContaining("That time has passed") });
    expect(u).toMatchObject({ status: "awaiting_owner" });
    expect(db.rpcCalls.filter((c) => c.fn === "claim_publish_slot")).toHaveLength(1);
  });

  it("a free slot is claimed again through the database and keeps the failure count", async () => {
    const u = await failDirect(P, ist(12, 0));
    expect(await up.retryDirectUpload(OWNER, P, fetch, NOW)).toMatchObject({ ok: true });
    const claims = db.rpcCalls.filter((c) => c.fn === "claim_publish_slot");
    expect(claims).toHaveLength(2);
    expect(claims[1]!.args).toMatchObject({ p_project: P, p_status: "uploading", p_mode: "api" });
    expect(u).toMatchObject({ status: "uploading", fail_count: 1 });
    await up.onYoutubeUploadFailed({ id: u.job_id, input: { upload_id: u.id } } as never, "yt_quota");
    expect(await up.retryDirectUpload(OWNER, P, fetch, NOW)).toMatchObject({ ok: false, error: expect.stringContaining("twice") });
    expect(await up.switchToHandoff(OWNER, P, fetch, NOW)).toMatchObject({ ok: true });
    expect(db.rpcCalls.filter((c) => c.fn === "claim_publish_slot").at(-1)!.args).toMatchObject({ p_status: "approved_handoff", p_mode: "handoff" });
  });
});

describe("thumbnail A deleted by the 24-hour cleanup (tidy-up item 14)", () => {
  it("the direct upload is refused in plain words and nothing is sent to the worker", async () => {
    audit = true;
    connected = true;
    thumbGone = true;
    const r = await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    expect(r).toMatchObject({ ok: false, error: "Thumbnail A is not there any more (files are deleted by the 10-day cleanup). Upload thumbnail A again on the Upload tab, then try again." });
    expect(started.filter((s) => s.type === "youtube.upload")).toHaveLength(0);
    expect(db.rows("uploads")[0]).toMatchObject({ status: "failed", error_code: "thumb_gone" });
    thumbGone = false;
    expect(await up.retryDirectUpload(OWNER, P, fetch, NOW)).toMatchObject({ ok: true });
    expect(started.filter((s) => s.type === "youtube.upload")).toHaveLength(1);
  });
});

describe("a failed, owner-approved upload (tidy-up item 13)", () => {
  it("an editor cannot send it back to waiting-for-owner with a new time; the owner can", async () => {
    audit = true;
    connected = true;
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    const u = db.rows("uploads")[0]!;
    await up.onYoutubeUploadFailed({ id: u.job_id, input: { upload_id: u.id } } as never, "yt_quota");
    expect(await up.proposeTime(EDITOR, P, ist(13, 0).toISOString(), NOW)).toMatchObject({ ok: false, error: expect.stringContaining("Only the owner") });
    expect(await up.sendScheduleToOwner(EDITOR, P, ist(13, 0).toISOString(), NOW)).toMatchObject({ ok: false });
    expect(u).toMatchObject({ status: "failed", publish_at: ist(12, 0).toISOString() });
    expect(await up.proposeTime(OWNER, P, ist(13, 0).toISOString(), NOW)).toMatchObject({ ok: true });
    expect(u).toMatchObject({ status: "awaiting_owner", publish_at: ist(13, 0).toISOString() });
  });
});

describe("Home reminder (A16.5)", () => {
  it("shows from 30 minutes after the publish time until step 12 is done", async () => {
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    await up.markScheduled(OWNER, P, "dQw4w9WgXcQ");
    expect(await up.afterLiveReminders(ist(12, 0, 20))).toEqual([]);
    expect(await up.afterLiveReminders(ist(12, 0, 40))).toEqual([{ projectId: P, title: "Dead Phone Carriers", publishAt: ist(12, 0).toISOString() }]);
    Object.assign(db.rows("project_steps").find((s) => s.project_id === P && s.step_no === 12)!, { state: "done" });
    expect(await up.afterLiveReminders(ist(12, 1))).toEqual([]);
  });
});

describe("step 13: wrap up", () => {
  it("cannot save a next-topic idea without a YouTube search for it first", async () => {
    await up.approveSchedule(OWNER, P, ist(12, 0).toISOString(), fetch, NOW);
    await up.markScheduled(OWNER, P, "dQw4w9WgXcQ");
    const form = { topic: "Dead carriers", finalTitle: "Why Dead Phone Carriers Failed", worked: "Hook", broke: "Nothing", nextTopic: "dead pagers", searchRunId: null };
    expect(await up.saveWrapUp(OWNER, P, form, NOW)).toMatchObject({ ok: false, error: expect.stringContaining("Search YouTube") });
    const s = await up.searchNextTopic(OWNER, P, "dead pagers");
    expect(s.ok).toBe(true);
    // A search for a different topic does not count.
    expect(await up.saveWrapUp(OWNER, P, { ...form, nextTopic: "dead fax machines", searchRunId: s.ok ? s.data.runId : null }, NOW)).toMatchObject({ ok: false });
    expect(await up.saveWrapUp(OWNER, P, { ...form, searchRunId: s.ok ? s.data.runId : null }, NOW)).toMatchObject({ ok: true });
    expect(db.rows("channel_notes")[0]).toMatchObject({ channel_id: "c1", next_topic: "dead pagers", final_title: "Why Dead Phone Carriers Failed" });
    expect(stepCalls.at(-1)).toMatchObject({ no: 13, state: "done" });
    // Notes without a next topic need no search.
    expect(await up.saveWrapUp(OWNER, P, { ...form, nextTopic: "" }, NOW)).toMatchObject({ ok: true });
  });
});

describe("hand-off texts", () => {
  it("lists Studio's order with copy buttons, the Studio date, and tags ending with a comma", () => {
    const items = handoffChecklist({
      channelName: "Handset Graveyard",
      videoFileName: "dead-phone-carriers.mp4",
      titles: { A: "A1", B: "B1", C: "C1" },
      description: "D",
      tags: ["a", "b"],
      languageLabel: "English (United States)",
      madeForKids: false,
      altered: true,
      transcriptParts: ["p1", "p2", "p3"],
      pinned: "Q?",
      publishAt: ist(12, 0),
      thumbsKept: ["B", "C"],
    });
    expect(items.map((i) => i.title.split(":")[0]!.split(" ")[0])).toEqual(["Upload", "Title", "Description", "Thumbnail", "Made", "Show", "Tags", "Video", "Subtitles", "A/B", "Visibility", "Stop", "When"]);
    expect(items.find((i) => i.title === "Visibility: Schedule")!.copies).toEqual([
      { label: "Date", text: "Dec 12, 2026" },
      { label: "Time", text: "12:00 AM" },
    ]);
    expect(items[8]!.copies).toHaveLength(3);
    expect(tagString(["a", "b"])).toBe("a, b,");
  });

  it("reads YouTube links", () => {
    expect(youtubeIdFromLink("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeIdFromLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3")).toBe("dQw4w9WgXcQ");
    expect(youtubeIdFromLink("https://studio.youtube.com/video/dQw4w9WgXcQ/edit")).toBe("dQw4w9WgXcQ");
    expect(youtubeIdFromLink("https://evil.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("step 12 report and rule", () => {
    expect(step12Problem([{ key: "ab_test", ok: true, note: "" }])).not.toBeNull();
    const r = afterLiveReport(
      [
        { key: "ab_test", ok: false, note: "Ineligible, set again" },
        { key: "subtitles", ok: true, note: "" },
        { key: "chapters", ok: true, note: "" },
        { key: "language", ok: true, note: "" },
      ],
      "Ravi",
      ist(12, 3),
    );
    expect(r).toEqual(["A/B test: not running yet — Ineligible, set again", "Subtitles: auto-synced, timings correct.", "Chapters: showing on the video.", "Language: correct.", "Checked by Ravi on 12/12/2026."]);
  });
});
