import { describe, expect, it, vi } from "vitest";
import {
  LEASE_SECONDS,
  MissingTableError,
  advanceRun,
  cancelRun,
  defaultTargetMinutes,
  isMissingTable,
  pauseRun,
  resumeRun,
  titleFromPrompt,
  type EngineDeps,
  type EventKind,
  type RunRow,
} from "@/lib/auto/engine-core";
import { NOT_BUILT_YET, STAGE_ORDER, nextStage, runPercent, stageStates, type StageDef, type StageId, type StagePoll, type StageStart } from "@/lib/auto/stages-core";
import { STAGES } from "@/lib/auto/stages";

type Fake = {
  deps: EngineDeps;
  run: () => RunRow;
  events: { stage: string | null; kind: EventKind; message: string }[];
  notified: { kind: string; title: string; body: string }[];
  cancelled: string[];
  setNow(ms: number): void;
};

function baseRun(over: Partial<RunRow> = {}): RunRow {
  return {
    id: "run-1",
    project_id: "proj-1",
    prompt: "Every failed LG phone explained",
    options: { channel_id: "ch", target_minutes: 9, voice_id: null, look: "doodle", music_on: false },
    status: "running",
    stage: "script",
    stage_attempt: 1,
    stage_job_id: null,
    stage_started_at: null,
    stage_detail: {},
    cap_inr: 500,
    fail_what: null,
    fail_try: null,
    lease_until: null,
    created_by: "owner-1",
    created_at: "2026-12-15T00:00:00.000Z",
    updated_at: "2026-12-15T00:00:00.000Z",
    finished_at: null,
    ...over,
  };
}

/** Stage that finishes at once. */
function instant(id: StageId): StageDef {
  return { id, label: id, tryInstead: "Try again", start: async () => ({}), poll: async () => "done" };
}

function allInstant(): Record<StageId, StageDef> {
  return Object.fromEntries(STAGE_ORDER.map((id) => [id, instant(id)])) as Record<StageId, StageDef>;
}

function fake(stages: Record<StageId, StageDef>, start: Partial<RunRow> = {}): Fake {
  let row = baseRun(start);
  let now = Date.parse("2026-12-15T10:00:00.000Z");
  const events: Fake["events"] = [];
  const notified: Fake["notified"] = [];
  const cancelled: string[] = [];
  const deps: EngineDeps = {
    now: () => new Date(now),
    async takeLease(_id, n, until) {
      if (row.status !== "running") return null;
      if (row.lease_until && Date.parse(row.lease_until) >= n.getTime()) return null;
      row = { ...row, lease_until: until.toISOString() };
      return { ...row };
    },
    async releaseLease() {
      row = { ...row, lease_until: null };
    },
    async loadRun() {
      return { ...row };
    },
    async updateRun(_id, patch, only) {
      const list = Array.isArray(only) ? only : [only];
      if (!list.includes(row.status)) return false;
      row = { ...row, ...patch };
      return true;
    },
    async addEvent(_id, stage, kind, message) {
      events.push({ stage, kind, message });
    },
    async notifyOwner(n) {
      notified.push(n);
    },
    async cancelJob(jobId) {
      cancelled.push(jobId);
    },
    async actorFor() {
      return { id: "owner-1", name: "Sidfiy" };
    },
    async projectTitle() {
      return "Every failed LG phone";
    },
    stages,
  };
  return { deps, run: () => row, events, notified, cancelled, setNow: (ms) => (now = ms) };
}

describe("stages", () => {
  it("are in the planned order and end at ready", () => {
    expect(STAGE_ORDER).toEqual(["script", "voice", "voice_check", "scenes", "scene_check", "photos", "sample", "sample_check", "full", "full_check", "package", "ready"]);
    expect(nextStage("script")).toBe("voice");
    expect(nextStage("ready")).toBeNull();
  });

  it("every stage is in the registry; A2 built script, voice and voice check, A3 scenes and scene check, A4 photos, A5 the builds and their checks, the rest still fail as not built yet", async () => {
    const built: StageId[] = ["script", "voice", "voice_check", "scenes", "scene_check", "photos", "sample", "sample_check", "full", "full_check"];
    for (const id of STAGE_ORDER) {
      expect(STAGES[id].id).toBe(id);
      expect(STAGES[id].label).toMatch(/^[A-Z]/);
      if (built.includes(id)) continue;
      expect(await STAGES[id].start({} as never)).toEqual({ fail: NOT_BUILT_YET });
    }
  });

  it("shows ticks up to the current stage", () => {
    const s = stageStates({ stage: "voice_check", status: "running" });
    expect(s.slice(0, 3).map((x) => x.state)).toEqual(["done", "done", "current"]);
    expect(s[3]!.state).toBe("todo");
    expect(stageStates({ stage: "voice", status: "failed" })[1]!.state).toBe("failed");
    expect(stageStates({ stage: "ready", status: "ready" }).every((x) => x.state === "done")).toBe(true);
    expect(runPercent({ stage: "ready", status: "ready" })).toBe(100);
  });
});

describe("advanceRun", () => {
  it("moves through every stage to Ready", async () => {
    const f = fake(allInstant());
    expect(await advanceRun(f.deps, "run-1")).toBe("ready");
    expect(f.run().status).toBe("ready");
    expect(f.run().finished_at).not.toBeNull();
    expect(f.events.filter((e) => e.kind === "done")).toHaveLength(STAGE_ORDER.length);
    expect(f.run().lease_until).toBeNull();
    expect(f.notified).toHaveLength(0);
  });

  it("waits on a stage whose job is still going, then carries on when it finishes", async () => {
    const stages = allInstant();
    let jobDone = false;
    stages.voice = { ...instant("voice"), start: async () => ({ jobId: "job-v" }), poll: async () => (jobDone ? "done" : "waiting") };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("waiting");
    expect(f.run()).toMatchObject({ stage: "voice", stage_job_id: "job-v" });
    // A second call while still waiting starts nothing new.
    expect(await advanceRun(f.deps, "run-1")).toBe("waiting");
    expect(f.events.filter((e) => e.kind === "start" && e.stage === "voice")).toHaveLength(1);
    jobDone = true;
    expect(await advanceRun(f.deps, "run-1")).toBe("ready");
  });

  it("retries a failing stage twice, then stops the run and tells the owner exactly once", async () => {
    const stages = allInstant();
    const starts: number[] = [];
    stages.scenes = {
      ...instant("scenes"),
      tryInstead: "Plan the scenes by hand.",
      start: async (ctx): Promise<StageStart> => {
        starts.push(ctx.attempt);
        return { jobId: `job-${ctx.attempt}` };
      },
      poll: async (): Promise<StagePoll> => ({ fail: "Claude did not answer." }),
    };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("failed");
    expect(starts).toEqual([1, 2, 3]);
    expect(f.run()).toMatchObject({ status: "failed", stage: "scenes", stage_attempt: 3, fail_try: "Plan the scenes by hand." });
    expect(f.run().fail_what).toBe("Planning the scenes: Claude did not answer");
    expect(f.events.filter((e) => e.kind === "retry")).toHaveLength(2);
    expect(f.events.filter((e) => e.kind === "fail")).toHaveLength(1);
    expect(f.notified).toHaveLength(1);
    expect(f.notified[0]).toMatchObject({ kind: "run_failed" });
    expect(f.notified[0]!.body).toContain("Try this instead: Plan the scenes by hand.");
    // Further advances do nothing and never notify again.
    expect(await advanceRun(f.deps, "run-1")).toBe("busy");
    expect(f.notified).toHaveLength(1);
  });

  it("passes the last failure to the next try as a hint", async () => {
    const stages = allInstant();
    const hints: (string | null)[] = [];
    stages.script = {
      ...instant("script"),
      start: async (ctx): Promise<StageStart> => {
        hints.push(ctx.lastFailure);
        return ctx.attempt < 2 ? { fail: "The script was too short" } : {};
      },
    };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("ready");
    expect(hints).toEqual([null, "The script was too short"]);
  });

  it("with the real registry, a run that gets past A2's–A5's stages stops at the first stage not built yet", async () => {
    const stages = {
      ...STAGES,
      ...Object.fromEntries((["script", "voice", "voice_check", "scenes", "scene_check", "photos", "sample", "sample_check", "full", "full_check"] as const).map((id) => [id, instant(id)])),
    };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("failed");
    expect(f.run()).toMatchObject({ status: "failed", stage: "package" });
    expect(f.run().fail_what).toContain(NOT_BUILT_YET);
    expect(f.notified).toHaveLength(1);
  });

  it("a stage that moves on to new work while waiting keeps its notes and its new job (A2)", async () => {
    const stages = allInstant();
    let step = 0;
    stages.voice = {
      ...instant("voice"),
      start: async () => ({ jobId: "job-1", detail: { queue: [2, 5] } }),
      poll: async (ctx): Promise<StagePoll> => {
        step++;
        if (step === 1) return { waiting: true, jobId: "job-2", detail: { queue: [5] } };
        if (step === 2) {
          expect(ctx.jobId).toBe("job-2");
          expect(ctx.detail.queue).toEqual([5]);
          return "waiting";
        }
        return "done";
      },
    };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("waiting");
    expect(f.run()).toMatchObject({ stage: "voice", stage_job_id: "job-2", stage_detail: { queue: [5] } });
    expect(await advanceRun(f.deps, "run-1")).toBe("waiting");
    expect(await advanceRun(f.deps, "run-1")).toBe("ready");
  });

  it("a stage that throws counts as a failed try, never as a crash", async () => {
    const stages = allInstant();
    stages.photos = { ...instant("photos"), poll: async () => Promise.reject(new Error("boom")) };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("failed");
    expect(f.run().fail_what).toContain("Something went wrong while checking it");
  });

  it("a stage that waits too long fails that try and stops its job", async () => {
    const stages = allInstant();
    stages.full = { ...instant("full"), maxMinutes: 30, start: async () => ({ jobId: "job-full" }), poll: async () => "waiting" };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("waiting");
    f.setNow(Date.parse("2026-12-15T10:31:00.000Z"));
    expect(await advanceRun(f.deps, "run-1")).toBe("waiting"); // try 2 started
    expect(f.cancelled).toEqual(["job-full"]);
    expect(f.run().stage_attempt).toBe(2);
  });

  it("the lease stops a second driver from moving the same run", async () => {
    const stages = allInstant();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const startSpy = vi.fn(async () => {
      await gate;
      return { jobId: "job-s" };
    });
    stages.script = { ...instant("script"), start: startSpy, poll: async () => "waiting" };
    const f = fake(stages);
    const first = advanceRun(f.deps, "run-1");
    await Promise.resolve();
    expect(await advanceRun(f.deps, "run-1")).toBe("busy");
    release();
    expect(await first).toBe("waiting");
    expect(startSpy).toHaveBeenCalledTimes(1);
    // An expired lease (a driver that died) is taken over.
    const g = fake(allInstant(), { lease_until: "2026-12-15T09:59:00.000Z" });
    expect(await advanceRun(g.deps, "run-1")).toBe("ready");
    const h = fake(allInstant(), { lease_until: new Date(Date.parse("2026-12-15T10:00:00.000Z") + LEASE_SECONDS * 500).toISOString() });
    expect(await advanceRun(h.deps, "run-1")).toBe("busy");
  });

  it("tolerates the run tables not being there yet", async () => {
    const f = fake(allInstant());
    f.deps.takeLease = async () => {
      throw new MissingTableError();
    };
    expect(await advanceRun(f.deps, "run-1")).toBe("missing");
    f.deps.takeLease = async () => {
      throw { code: "42P01", message: 'relation "studio.auto_runs" does not exist' };
    };
    expect(await advanceRun(f.deps, "run-1")).toBe("missing");
    expect(isMissingTable({ code: "PGRST205", message: "Could not find the table 'studio.auto_runs' in the schema cache" })).toBe(true);
    expect(isMissingTable(new Error("timeout"))).toBe(false);
    f.deps.takeLease = async () => {
      throw new Error("network");
    };
    expect(await advanceRun(f.deps, "run-1")).toBe("error");
  });
});

describe("pause, resume, stop", () => {
  const owner = { id: "owner-1", name: "Sidfiy" };

  it("pause stops new work; resume carries on with the same job", async () => {
    const stages = allInstant();
    let done = false;
    stages.voice = { ...instant("voice"), start: vi.fn(async () => ({ jobId: "job-v" })), poll: async () => (done ? "done" : "waiting") };
    const f = fake(stages);
    await advanceRun(f.deps, "run-1");
    expect(await pauseRun(f.deps, "run-1", owner)).toMatchObject({ ok: true });
    expect(f.run().status).toBe("paused");
    done = true;
    expect(await advanceRun(f.deps, "run-1")).toBe("busy"); // a job ending while paused moves nothing
    expect(f.run().stage).toBe("voice");
    expect(await resumeRun(f.deps, "run-1", owner)).toMatchObject({ ok: true });
    expect(stages.voice.start).toHaveBeenCalledTimes(1);
    expect(f.run().status).toBe("ready");
    expect(f.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["pause", "resume"]));
  });

  it("Try again after a failure restarts the stage from try 1", async () => {
    const stages = allInstant();
    let fails = true;
    const tries: number[] = [];
    stages.sample = {
      ...instant("sample"),
      start: async (ctx): Promise<StageStart> => {
        tries.push(ctx.attempt);
        return fails ? { fail: "Render failed" } : {};
      },
    };
    const f = fake(stages);
    expect(await advanceRun(f.deps, "run-1")).toBe("failed");
    fails = false;
    expect(await resumeRun(f.deps, "run-1", owner)).toMatchObject({ ok: true, message: "Trying again." });
    expect(tries).toEqual([1, 2, 3, 1]);
    expect(f.run()).toMatchObject({ status: "ready", fail_what: null });
    expect(f.notified).toHaveLength(1);
  });

  it("stop cancels the stage's job and ends the run", async () => {
    const stages = allInstant();
    stages.script = { ...instant("script"), start: async () => ({ jobId: "job-s" }), poll: async () => "waiting" };
    const f = fake(stages);
    await advanceRun(f.deps, "run-1");
    expect(await cancelRun(f.deps, "run-1", owner)).toMatchObject({ ok: true });
    expect(f.run().status).toBe("cancelled");
    expect(f.cancelled).toEqual(["job-s"]);
    expect(await advanceRun(f.deps, "run-1")).toBe("busy");
    expect(await resumeRun(f.deps, "run-1", owner)).toMatchObject({ ok: false });
    expect(await cancelRun(f.deps, "run-1", owner)).toMatchObject({ ok: false });
  });

  it("controls say plainly when the tables are missing", async () => {
    const f = fake(allInstant());
    f.deps.loadRun = async () => {
      throw new MissingTableError();
    };
    const r = await pauseRun(f.deps, "run-1", owner);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/not set up yet/);
  });
});

describe("starting a run", () => {
  it("makes a working title from the idea", () => {
    expect(titleFromPrompt("Every failed LG phone explained.")).toBe("Every failed LG phone explained");
    expect(titleFromPrompt('  "Why Nokia lost"  \nmore detail here')).toBe("Why Nokia lost");
    const long = titleFromPrompt("The complete story of every smartphone that promised to change the world and then quietly disappeared from shops");
    expect(long.length).toBeLessThanOrEqual(91);
    expect(long.endsWith("…")).toBe(true);
  });

  it("defaults the length to the middle of the channel's target range", () => {
    expect(defaultTargetMinutes({ target_min_seconds: 480, target_max_seconds: 720, min_length_seconds: 480 })).toBe(10);
    expect(defaultTargetMinutes({ target_min_seconds: 0, target_max_seconds: 0, min_length_seconds: 0 })).toBe(1);
  });
});
