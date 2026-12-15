import { describe, expect, it } from "vitest";
import { advanceRun, type EngineDeps, type RunRow } from "@/lib/auto/engine-core";
import { STAGE_ORDER, type StageContext, type StageDef, type StageId } from "@/lib/auto/stages-core";
import { LUFS_RANGE, PEAK_MAX_DB, SYNC_MAX_SECONDS, judgeRender, placeholdersIn, renderFailureText, type RenderCheckFacts } from "@/lib/auto/render-check-core";
import { makeFullCheckStage, makeFullStage, makeSampleCheckStage, makeSampleStage, type BuildDeps, type BuildState } from "@/lib/auto/stages/build";
import type { AutoCheck, RenderKind } from "@/lib/render-core";
import { problemLines } from "@/lib/auto/scene-check-core";

// ---------------------------------------------------------------- recorded build results

const GREEN: AutoCheck[] = [
  { key: "av_sync", ok: true, line: "2:00.00 vs 2:00.02 — OK, within 0.05 s" },
  { key: "loudness", ok: true, line: "−14.1 LUFS, peak −1.7 dB — OK" },
  { key: "stills", ok: true, line: "No still longer than 12 s — OK", scenes: [] },
  { key: "pauses", ok: true, line: "Every cut on a pause — OK" },
  { key: "blank", ok: true, line: "No blank or single-colour scene — OK" },
  { key: "labels", ok: true, line: "No “AI illustration” labels in frames — OK" },
  { key: "chapters", ok: true, line: "Chapter label matches the voice — OK" },
  { key: "size", ok: true, line: "1920×1080 at 30 frames a second — OK" },
  { key: "spelling", ok: true, line: "No spelling problems in on-screen text — OK" },
];

function sample(over: Partial<RenderCheckFacts> = {}): RenderCheckFacts {
  return {
    kind: "sample",
    status: "ready",
    hasFile: true,
    lufs: -14.1,
    truePeakDb: -1.7,
    durationVideo: 120,
    durationAudio: 120.02,
    tEnd: 120,
    autoChecks: GREEN,
    missingMedia: [],
    minSeconds: 0,
    ...over,
  };
}

function full(over: Partial<RenderCheckFacts> = {}): RenderCheckFacts {
  return sample({
    kind: "full",
    tEnd: null,
    durationVideo: 552,
    durationAudio: 552.01,
    minSeconds: 480,
    autoChecks: [...GREEN, { key: "length", ok: true, line: "Length 9:12 — OK (needs at least 8:00)", seconds: 552, minimum: 480 }],
    ...over,
  });
}

function problems(f: RenderCheckFacts): string[] {
  const v = judgeRender(f);
  return v.pass ? [] : v.problems;
}

const red = (key: string, line: string, extra: Record<string, unknown> = {}): AutoCheck[] => GREEN.map((c) => (c.key === key ? { ...c, ok: false, line, ...extra } : c));

describe("automatic build check — the rules", () => {
  it("passes a good sample and a good full video, in one line each", () => {
    expect(judgeRender(sample())).toEqual({
      pass: true,
      summary: "Loudness −14.1 LUFS, peak −1.7 dB, picture and sound within 0.02 s, no “Photo missing” cards, no still over 12 s, every automatic check green",
    });
    expect(judgeRender(full())).toEqual({
      pass: true,
      summary:
        "Loudness −14.1 LUFS, peak −1.7 dB, picture and sound within 0.01 s, no “Photo missing” cards, no still over 12 s, length 9:12 (channel needs 8:00), chapter headings on time, every automatic check green",
    });
  });

  it("the build finished with a file", () => {
    expect(problems(sample({ status: "building" }))).toEqual(["The sample did not finish with a video file"]);
    expect(problems(sample({ status: "failed" }))).toEqual(["The sample did not finish with a video file"]);
    expect(problems(full({ hasFile: false }))).toEqual(["The full video did not finish with a video file"]);
    // An approved sample is still a finished sample.
    expect(judgeRender(sample({ status: "approved" })).pass).toBe(true);
  });

  it("loudness −15…−13 LUFS (edges pass)", () => {
    expect(LUFS_RANGE).toEqual({ min: -15, max: -13 });
    expect(judgeRender(sample({ lufs: -15 })).pass).toBe(true);
    expect(judgeRender(sample({ lufs: -13 })).pass).toBe(true);
    expect(problems(sample({ lufs: -16.2 }))).toEqual(["Loudness is −16.2 LUFS; it needs −15.0 to −13.0 LUFS (aim for −14)"]);
    expect(problems(sample({ lufs: -12.4 }))).toEqual(["Loudness is −12.4 LUFS; it needs −15.0 to −13.0 LUFS (aim for −14)"]);
    expect(problems(sample({ lufs: null }))).toEqual(["Loudness could not be measured"]);
  });

  it("true peak at or below −1.4 dB", () => {
    expect(PEAK_MAX_DB).toBe(-1.4);
    expect(judgeRender(sample({ truePeakDb: -1.4 })).pass).toBe(true);
    expect(problems(sample({ truePeakDb: -0.8 }))).toEqual(["The loudest peak is −0.8 dB; it needs to be at or below −1.4 dB"]);
  });

  it("picture and sound within 50 ms", () => {
    expect(SYNC_MAX_SECONDS).toBe(0.05);
    expect(judgeRender(sample({ durationVideo: 120, durationAudio: 120.05 })).pass).toBe(true);
    expect(problems(sample({ durationVideo: 120, durationAudio: 120.12 }))).toEqual(["Picture and sound lengths differ by 0.12 s (at most 0.05 s)"]);
    expect(problems(sample({ durationAudio: null }))).toEqual(["The picture and sound lengths could not be read"]);
  });

  it("no “Photo missing” placeholders (the sample only counts its own part)", () => {
    const missing = [
      { idx: 4, t0: 15, need: "photo" },
      { idx: 30, t0: 200, need: "photo" },
    ];
    expect(placeholdersIn({ kind: "sample", tEnd: 120, missingMedia: missing })).toEqual([missing[0]]);
    expect(problems(sample({ missingMedia: missing }))).toEqual(["Scene 4 (0:15) shows a “Photo missing” card"]);
    expect(problems(sample({ missingMedia: [missing[1]!] }))).toEqual([]);
    expect(problems(full({ missingMedia: missing }))).toEqual(["Scenes 4 (0:15), 30 (3:20) show a “Photo missing” card"]);
    expect(problems(sample({ missingMedia: [{ idx: 2, t0: 5, need: "ai_picture" }] }))).toEqual(["Scene 2 (0:05) shows a “AI picture missing” card"]);
  });

  it("no still longer than 12 s, when the build reports it", () => {
    expect(problems(sample({ autoChecks: red("stills", "Longer than 12 s: scene 3 (13.0 s)", { scenes: [3] }) }))).toEqual(["Scene 3 keeps one still picture on screen longer than 12 seconds"]);
    // A build that does not report stills is not failed for it.
    expect(judgeRender(sample({ autoChecks: GREEN.filter((c) => c.key !== "stills") })).pass).toBe(true);
  });

  it("any other red automatic check the build worked out fails, with its own words", () => {
    expect(problems(sample({ autoChecks: red("pauses", "Not on a pause: scene 5") }))).toEqual(["Cuts on pauses: Not on a pause: scene 5"]);
    expect(problems(sample({ autoChecks: red("spelling", "Check these words — scene 1: Nextle") }))).toEqual(["On-screen spelling: Check these words — scene 1: Nextle"]);
    expect(problems(sample({ autoChecks: red("blank", "Blank or single-colour: scene 2") }))).toEqual(["No blank scenes: Blank or single-colour: scene 2"]);
    // The worker's own loudness / sync lines are not repeated: the numbers are checked once, above.
    expect(problems(sample({ autoChecks: red("loudness", "−17.0 LUFS") }))).toEqual([]);
  });

  it("full video: at least the channel minimum length", () => {
    expect(problems(full({ durationVideo: 460, durationAudio: 460 }))).toEqual(["The video is 7:40; the channel needs at least 8:00"]);
    // No channel minimum: any length.
    expect(judgeRender(full({ durationVideo: 60, durationAudio: 60, minSeconds: 0, autoChecks: GREEN })).pass).toBe(true);
    // The sample is never held to the channel minimum.
    expect(judgeRender(sample({ minSeconds: 480 })).pass).toBe(true);
  });

  it("full video: chapter headings present and on time", () => {
    expect(problems(full({ autoChecks: GREEN.filter((c) => c.key !== "chapters") }))).toEqual(["The video has no chapter headings"]);
    expect(problems(full({ autoChecks: red("chapters", "1:20 shows 01, voice is on 02") }))).toEqual(["The chapter headings do not match the voice (1:20 shows 01, voice is on 02)"]);
  });

  it("the failure is at most 5 plain lines", () => {
    const bad = sample({
      lufs: -20,
      truePeakDb: 0,
      durationAudio: 125,
      missingMedia: [{ idx: 1, t0: 0, need: "photo" }],
      autoChecks: GREEN.map((c) => ({ ...c, ok: false, scenes: [1] })),
    });
    const p = problems(bad);
    expect(p.length).toBeGreaterThan(5);
    const text = renderFailureText("sample", p);
    expect(text.startsWith("The sample did not pass the automatic check: Loudness is −20.0 LUFS")).toBe(true);
    expect(problemLines(p)).toHaveLength(5);
    expect(text).toBe(`The sample did not pass the automatic check: ${problemLines(p).join("; ")}`);
    expect(text).toMatch(/and \d+ more problems$/);
    expect(renderFailureText("full", ["x"])).toBe("The full video did not pass the automatic check: x");
  });
});

// ---------------------------------------------------------------- the stages, with fakes

type Built = { id: string; kind: RenderKind; facts: RenderCheckFacts; state: "building" | "ready" | "failed" };

type Fake = {
  deps: BuildDeps;
  builds: Built[];
  approvals: { renderId: string; summary: string }[];
  qc: { renderId: string; summary: string }[];
  fills: number;
  /** What the next build of each kind will look like (the last one repeats). */
  next: Record<RenderKind, RenderCheckFacts[]>;
};

function fakeBuild(opts: { sample?: RenderCheckFacts[]; full?: RenderCheckFacts[]; startFails?: string; buildFails?: string; approveFails?: string; fillFails?: string; slow?: boolean } = {}): Fake {
  const f: Fake = {
    builds: [],
    approvals: [],
    qc: [],
    fills: 0,
    next: { sample: opts.sample ?? [sample()], full: opts.full ?? [full()] },
    deps: {} as BuildDeps,
  };
  const made: Record<RenderKind, number> = { sample: 0, full: 0 };
  f.deps = {
    async fillMissingPhotos() {
      f.fills++;
      return opts.fillFails ? { ok: false, error: opts.fillFails } : { ok: true };
    },
    async startBuild(_ctx, kind) {
      if (opts.startFails) return { ok: false, error: opts.startFails };
      const list = f.next[kind];
      const facts = list[Math.min(made[kind], list.length - 1)]!;
      made[kind]++;
      const id = `${kind}-${f.builds.filter((b) => b.kind === kind).length + 1}`;
      f.builds.push({ id, kind, facts, state: opts.buildFails ? "failed" : opts.slow ? "building" : "ready" });
      return { ok: true, renderId: id, jobId: `job-${id}` };
    },
    async buildState(_ctx, kind, renderId): Promise<BuildState> {
      const b = renderId ? f.builds.find((x) => x.id === renderId) : [...f.builds].reverse().find((x) => x.kind === kind);
      if (!b) return { state: "failed", message: "The sample is gone" };
      if (b.state === "building") return { state: "building" };
      if (b.state === "failed") return { state: "failed", message: opts.buildFails ?? "x" };
      return { state: "ready", renderId: b.id, facts: b.facts };
    },
    async approveSample(_ctx, renderId, summary) {
      if (opts.approveFails) return { ok: false, error: opts.approveFails };
      f.approvals.push({ renderId, summary });
      return { ok: true };
    },
    async passQualityCheck(_ctx, renderId, summary) {
      f.qc.push({ renderId, summary });
      return { ok: true };
    },
  };
  return f;
}

function ctx(over: Partial<StageContext> = {}): StageContext {
  return {
    runId: "run-1",
    projectId: "proj-1",
    prompt: "x",
    options: { channel_id: "ch", target_minutes: 9, voice_id: null, look: "doodle", music_on: false },
    attempt: 1,
    jobId: null,
    detail: {},
    lastFailure: null,
    actor: { id: "owner-1", name: "Sidfiy" },
    ...over,
  };
}

function engine(stages: Partial<Record<StageId, StageDef>>, startAt: StageId) {
  let row: RunRow = {
    id: "run-1",
    project_id: "proj-1",
    prompt: "Every failed Nextel phone explained",
    options: { channel_id: "ch", target_minutes: 9, voice_id: null, look: "doodle", music_on: false },
    status: "running",
    stage: startAt,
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
  };
  const events: string[] = [];
  const notified: string[] = [];
  // `package` waits so the test sees the run got there.
  const all = Object.fromEntries(
    STAGE_ORDER.map((id) => [id, stages[id] ?? ({ id, label: id, tryInstead: "x", start: async () => ({}), poll: async () => (id === "package" ? "waiting" : "done") } satisfies StageDef)]),
  ) as Record<StageId, StageDef>;
  const d: EngineDeps = {
    now: () => new Date("2026-12-15T10:00:00.000Z"),
    async takeLease(_id, _n, until) {
      if (row.status !== "running") return null;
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
      if (!(Array.isArray(only) ? only : [only]).includes(row.status)) return false;
      row = { ...row, ...patch };
      return true;
    },
    async addEvent(_r, _s, kind, message) {
      events.push(`${kind}: ${message}`);
    },
    async notifyOwner(n) {
      notified.push(n.body);
    },
    async cancelJob() {},
    async actorFor() {
      return { id: "owner-1", name: "Sidfiy" };
    },
    async projectTitle() {
      return "Every failed Nextel phone";
    },
    stages: all,
  };
  return { deps: d, run: () => row, events, notified };
}

const buildStages = (deps: BuildDeps) => ({
  sample: makeSampleStage(deps),
  sample_check: makeSampleCheckStage(deps),
  full: makeFullStage(deps),
  full_check: makeFullCheckStage(deps),
});

const LOUD = sample({ lufs: -11.2 });

describe("stage sample / full", () => {
  it("sample: switches photo-less scenes to drawn scenes first, then builds for the owner and keeps the build's id", async () => {
    const f = fakeBuild();
    const st = makeSampleStage(f.deps);
    expect(await st.start(ctx())).toEqual({ jobId: "job-sample-1", detail: { renderId: "sample-1" } });
    expect(f.fills).toBe(1);
    expect(await st.poll(ctx({ detail: { renderId: "sample-1" } }))).toBe("done");
  });

  it("full: builds without touching the scenes (the approved sample's plan stays as it is)", async () => {
    const f = fakeBuild();
    expect(await makeFullStage(f.deps).start(ctx())).toEqual({ jobId: "job-full-1", detail: { renderId: "full-1" } });
    expect(f.fills).toBe(0);
  });

  it("waits while building; a build that stopped or could not start is a failed try with the app's reason", async () => {
    const slow = fakeBuild({ slow: true });
    const st = makeSampleStage(slow.deps);
    await st.start(ctx());
    expect(await st.poll(ctx({ detail: { renderId: "sample-1" } }))).toBe("waiting");
    const broke = fakeBuild({ buildFails: "The video could not be built at scene 2 ('Nextel store photo')." });
    await makeFullStage(broke.deps).start(ctx());
    expect(await makeFullStage(broke.deps).poll(ctx({ detail: { renderId: "full-1" } }))).toEqual({ fail: "The full video could not be built: The video could not be built at scene 2 ('Nextel store photo')" });
    const refused = fakeBuild({ startFails: "Scene 2 still needs a photo. Add it on the Photos tab — the full video cannot use a “Photo missing” placeholder." });
    expect(await makeFullStage(refused.deps).start(ctx())).toEqual({
      fail: "The full video could not start: Scene 2 still needs a photo. Add it on the Photos tab — the full video cannot use a “Photo missing” placeholder",
    });
    const noSwitch = fakeBuild({ fillFails: "Scene 4 (0:15) has no photo and could not be switched to a drawn scene: x" });
    expect(await makeSampleStage(noSwitch.deps).start(ctx())).toEqual({ fail: "Scene 4 (0:15) has no photo and could not be switched to a drawn scene: x" });
    expect(noSwitch.builds).toEqual([]);
  });
});

describe("stage sample_check (stands in for STOP 2)", () => {
  it("a good sample: STOP 2 approved as the automatic check for the sample that was checked; no rebuild", async () => {
    const f = fakeBuild();
    const e = engine(buildStages(f.deps), "sample");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run()).toMatchObject({ status: "running", stage: "package" });
    expect(f.builds.map((b) => b.id)).toEqual(["sample-1", "full-1"]);
    expect(f.approvals).toEqual([{ renderId: "sample-1", summary: expect.stringMatching(/^Loudness −14\.1 LUFS, peak −1\.7 dB/) }]);
    expect(f.qc).toEqual([{ renderId: "full-1", summary: expect.stringContaining("length 9:12 (channel needs 8:00), chapter headings on time") }]);
    expect(e.events).toEqual(expect.arrayContaining(["done: Sample made", "done: Sample checked", "done: Full video made", "done: Full video checked"]));
  });

  it("a failed check rebuilds the sample on the next try, then checks the new one", async () => {
    const f = fakeBuild({ sample: [LOUD, sample()] });
    const e = engine(buildStages(f.deps), "sample");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run().stage).toBe("package");
    expect(f.builds.filter((b) => b.kind === "sample").map((b) => b.id)).toEqual(["sample-1", "sample-2"]);
    expect(f.approvals.map((a) => a.renderId)).toEqual(["sample-2"]);
    expect(e.events.some((x) => x.startsWith("retry: Checking the sample did not work (try 1 of 3): The sample did not pass the automatic check: Loudness is −11.2 LUFS"))).toBe(true);
    // The rebuild switched photo-less scenes again before building.
    expect(f.fills).toBe(2);
  });

  it("a sample that keeps failing: rebuilt on each retry (3 tries, owner rule G4), then the run stops and the owner is told once", async () => {
    const f = fakeBuild({ sample: [LOUD] });
    const e = engine(buildStages(f.deps), "sample");
    expect(await advanceRun(e.deps, "run-1")).toBe("failed");
    expect(e.run()).toMatchObject({ status: "failed", stage: "sample_check", stage_attempt: 3 });
    expect(e.run().fail_what).toBe("Checking the sample: The sample did not pass the automatic check: Loudness is −11.2 LUFS; it needs −15.0 to −13.0 LUFS (aim for −14)");
    expect(e.run().fail_try).toBe("Watch the sample in the video, then press Try again.");
    expect(f.builds.filter((b) => b.kind === "sample")).toHaveLength(3); // the first build + one rebuild per retry
    expect(f.approvals).toEqual([]);
    expect(e.notified).toHaveLength(1);
  });

  it("try 1 only checks; a retry builds again first and waits for it", async () => {
    const f = fakeBuild({ slow: true });
    const st = makeSampleCheckStage(f.deps);
    expect(await st.start(ctx())).toEqual({ detail: { phase: "check", renderId: null } });
    expect(f.builds).toEqual([]);
    expect(await st.start(ctx({ attempt: 2 }))).toEqual({ jobId: "job-sample-1", detail: { renderId: "sample-1", phase: "build" } });
    expect(await st.poll(ctx({ attempt: 2, detail: { phase: "build", renderId: "sample-1" } }))).toBe("waiting");
  });

  it("the problems are kept on the run (at most 5 lines); a refused approval is a failed try", async () => {
    const f = fakeBuild({ sample: [sample({ lufs: -20, truePeakDb: 0, durationAudio: 130, autoChecks: GREEN.map((c) => ({ ...c, ok: false })) })] });
    await makeSampleStage(f.deps).start(ctx());
    const r = await makeSampleCheckStage(f.deps).poll(ctx({ detail: { phase: "check" } }));
    expect(typeof r === "object" && "fail" in r && (r.detail?.problems as string[]).length).toBe(5);
    const g = fakeBuild({ approveFails: "Only the owner can approve this. Waiting for the owner." });
    await makeSampleStage(g.deps).start(ctx());
    expect(await makeSampleCheckStage(g.deps).poll(ctx({ detail: { phase: "check" } }))).toEqual({ fail: "Only the owner can approve this. Waiting for the owner" });
  });
});

describe("stage full_check (the automatic quality check, step 7)", () => {
  it("a video below the channel minimum is rebuilt, then the run stops after 3 tries; step 7 is never passed", async () => {
    const short = full({ durationVideo: 400, durationAudio: 400 });
    const f = fakeBuild({ full: [short] });
    const e = engine(buildStages(f.deps), "full");
    expect(await advanceRun(e.deps, "run-1")).toBe("failed");
    expect(e.run()).toMatchObject({ stage: "full_check", stage_attempt: 3 });
    expect(e.run().fail_what).toContain("The video is 6:40; the channel needs at least 8:00");
    expect(f.builds.filter((b) => b.kind === "full")).toHaveLength(3);
    expect(f.qc).toEqual([]);
    expect(f.fills).toBe(0);
  });

  it("a red check passes on a rebuild that comes out green", async () => {
    const f = fakeBuild({ full: [full({ autoChecks: red("blank", "Blank or single-colour: scene 7") }), full()] });
    const e = engine(buildStages(f.deps), "full");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run().stage).toBe("package");
    expect(f.qc.map((q) => q.renderId)).toEqual(["full-2"]);
  });
});
