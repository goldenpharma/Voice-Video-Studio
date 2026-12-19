import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

// Phase A6 wiring against the in-memory database: the end of an automatic run marks the video Ready (from its steps,
// never Scheduled), splits the spend from the ledger, sends ONE message — and never touches scheduling or uploading
// (owner rule G2; STOP 3 stays the owner's own button).

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const startJob = vi.fn();
vi.mock("@/lib/jobs", () => ({ startJob: (...a: unknown[]) => startJob(...a), loadJob: async () => null, cancelJob: vi.fn(), NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings" }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ usd_inr_rate: 95, working_files_keep_hours: 24, per_video_cap_inr: 500 })) }));
const notify = vi.fn(async () => ({ saved: true, sent: true }));
vi.mock("@/lib/notify", () => ({ notify: (...a: unknown[]) => notify(...(a as [])) }));
const schedule = {
  proposeTime: vi.fn(),
  sendScheduleToOwner: vi.fn(),
  approveSchedule: vi.fn(),
  markScheduled: vi.fn(),
  retryDirectUpload: vi.fn(),
  startPackZip: vi.fn(),
  switchToHandoff: vi.fn(),
};
vi.mock("@/lib/uploads", () => schedule);

const { readyDeps } = await import("@/lib/auto/stages/wiring");
const { makeReadyStage } = await import("@/lib/auto/stages/ready");

const P = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const ctx = { runId: RUN, projectId: P, prompt: "Why LG quit phones", options: { channel_id: "c1", target_minutes: 9, voice_id: null, look: "doodle", music_on: false }, attempt: 1, jobId: null, detail: {}, lastFailure: null, actor: { id: "o1", name: "Sidfiy" } };

beforeEach(() => {
  db = new FakeDb();
  startJob.mockReset();
  notify.mockClear();
  for (const f of Object.values(schedule)) f.mockReset();
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Why LG quit phones", status: "working", current_step: 8, planned_publish_at: null, archived_at: null });
  // Steps 1–10 finished (1 skipped by the automatic run), 11–13 still to do.
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: s.step_no === 1 ? "skipped" : s.step_no <= 10 ? "done" : "todo" });
  db.rows("project_titles").push({ project_id: P, slot: "A", title: "Why LG Quit Phones", preferred: true, why: "" });
  db.rows("auto_runs").push({ id: RUN, project_id: P, cap_inr: 500, status: "running" });
  db.rows("cost_ledger").push(
    { project_id: P, meter: "claude", provider: "anthropic", action: "llm.auto_script", amount_inr: 18.4, status: "final" },
    { project_id: P, meter: "claude", provider: "anthropic", action: "llm.titles", amount_inr: 2.1, status: "reserved" },
    { project_id: P, meter: "paid", provider: "gemini", action: "gemini.photo_check", amount_inr: 4.5, status: "final" },
    { project_id: P, meter: "paid", provider: "elevenlabs", action: "voice.generate", amount_inr: 40, status: "released" },
    { project_id: P, meter: "modal", provider: "modal", action: "render.full", amount_inr: 7, status: "final" },
    { project_id: "other", meter: "paid", provider: "elevenlabs", action: "voice.generate", amount_inr: 99, status: "final" },
  );
});

describe("stage ready, wired", () => {
  it("video status Ready (never Scheduled), one notification with the spend split, nothing scheduled or uploaded", async () => {
    const stage = makeReadyStage(readyDeps);
    const r = await stage.start(ctx);
    expect(r).not.toHaveProperty("fail");
    expect(db.rows("projects")[0]!.status).toBe("ready");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({
      kind: "run_ready",
      title: "Ready to schedule: Why LG Quit Phones",
      body: "Ready to schedule: Why LG Quit Phones. Spent ₹25 of ₹500 (voice ₹0, Claude ₹20.50, photos ₹4.50, other ₹0). Open the Upload tab to schedule — nothing is scheduled until you say yes.",
      runId: RUN,
      projectId: P,
      memberId: null,
    });
    for (const f of Object.values(schedule)) expect(f).not.toHaveBeenCalled();
    expect(startJob).not.toHaveBeenCalled();
    expect(db.rows("project_steps").find((s) => s.step_no === 11)!.state).toBe("todo");
  });

  it("the message is not sent again when the run already has its Ready notification", async () => {
    db.rows("notifications").push({ id: "n1", run_id: RUN, kind: "run_ready" });
    await makeReadyStage(readyDeps).start(ctx);
    expect(notify).not.toHaveBeenCalled();
  });

  it("a step that failed keeps the video from being called ready", async () => {
    db.rows("project_steps").find((s) => s.step_no === 9)!.state = "failed";
    expect(await makeReadyStage(readyDeps).start(ctx)).toEqual({ fail: "The video is not ready yet: a step failed" });
    expect(notify).not.toHaveBeenCalled();
  });

  it("title A, else the video's title; the run's own cap", async () => {
    db.rows("project_titles").length = 0;
    expect(await readyDeps.titleA(ctx)).toBe("Why LG quit phones");
    expect(await readyDeps.capInr(ctx)).toBe(500);
  });
});
