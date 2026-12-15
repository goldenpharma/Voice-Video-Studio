import { describe, expect, it } from "vitest";
import { advanceRun, type EngineDeps, type RunRow } from "@/lib/auto/engine-core";
import { STAGE_ORDER, type StageContext, type StageDef, type StageId } from "@/lib/auto/stages-core";
import {
  MAX_PROBLEM_LINES,
  aiProductScenes,
  chapterProblem,
  judgeScenePlan,
  lengthProblems,
  problemLines,
  replanHint,
  sceneFailureText,
  sentenceProblem,
  type CheckScene,
  type SceneCheckFacts,
} from "@/lib/auto/scene-check-core";
import { makeScenesStage, type SceneDeps, type ScenePlanFacts } from "@/lib/auto/stages/scenes";
import { makeSceneCheckStage } from "@/lib/auto/stages/scene-check";
import type { JobState } from "@/lib/auto/stages/script";
import { sceneSeconds } from "@/lib/scenes/schema";
import { MAX_STILL_SECONDS } from "@/lib/scenes/validate";

// ---------------------------------------------------------------- a good plan

/** 6 sentences of 3.7 s, a 0.3 s pause after each; the cut point of pause k is 4k + 3.88 (CUT_LEAD 0.12). */
const SENTENCES = Array.from({ length: 6 }, (_, k) => ({ i: k, t0: 4 * k, t1: 4 * k + 3.7 }));
const PAUSES: [number, number][] = Array.from({ length: 5 }, (_, k) => [4 * k + 3.7, 4 * k + 4] as [number, number]);
const CUT = (k: number) => Math.round((4 * k + 3.88) * 1000) / 1000;
const DURATION = 24;
const CHAPTERS = [
  { no: 1, title: "The launch", t0: 0, t1: CUT(1) },
  { no: 2, title: "The fall", t0: CUT(1), t1: CUT(3) },
  { no: 3, title: "The end", t0: CUT(3), t1: DURATION },
];

const doodle = (text: string) => ({ layout: "single", items: [{ type: "sprite", name: "phone", slot: 0 }], text: [{ text, role: "big" }] });

function goodScenes(): CheckScene[] {
  return SENTENCES.map((s, k) => ({
    idx: k + 1,
    chapter_no: k < 2 ? 1 : k < 4 ? 2 : 3,
    t0: k === 0 ? 0 : CUT(k - 1),
    t1: k === 5 ? DURATION : CUT(k),
    sentence_from: s.i,
    sentence_to: s.i,
    kind: k === 1 ? "photo_full" : "doodle",
    description: k === 1 ? "Real Nextel photo" : "A phone",
    spec: k === 1 ? { photo_query: "Nextel phone 2003" } : doodle("phone"),
    prompt: null,
  }));
}

function facts(over: Partial<SceneCheckFacts> = {}): SceneCheckFacts {
  return {
    look: "doodle",
    duration: DURATION,
    pauses: PAUSES,
    aiClipCap: 1,
    products: ["Nextel", "iDEN"],
    script: "The phone.",
    brandTerms: [],
    scenes: goodScenes(),
    sentences: SENTENCES,
    chapters: CHAPTERS,
    ...over,
  };
}

function withScene(k: number, patch: Partial<CheckScene>): CheckScene[] {
  return goodScenes().map((s, j) => (j === k ? { ...s, ...patch } : s));
}

function problems(f: SceneCheckFacts): string[] {
  const v = judgeScenePlan(f);
  return v.pass ? [] : v.problems;
}

describe("automatic scene plan check — the rules", () => {
  it("passes a good plan and says so in one line", () => {
    expect(judgeScenePlan(facts())).toEqual({
      pass: true,
      summary: "6 scenes cover every sentence in order, every cut on a pause, longest scene 4.1 s, 3 chapters, content check clear",
    });
  });

  it("every script sentence is covered: a sentence left out fails", () => {
    // Scene 3 claims sentence 2 only, scene 4 jumps to sentence 4 (sentence 3 is in no scene).
    const sc = withScene(3, { sentence_from: 4, sentence_to: 4 }).map((s, j) => (j === 4 ? { ...s, sentence_from: 4 } : s));
    expect(sentenceProblem(sc, SENTENCES)).toBe("1 sentence is not in any scene (sentence 4)");
    expect(problems(facts({ scenes: sc }))).toContain("1 sentence is not in any scene (sentence 4)");
  });

  it("every script sentence is covered in order: going back fails, a sentence split at a pause across two scenes passes", () => {
    const back = withScene(4, { sentence_from: 1, sentence_to: 4 });
    expect(sentenceProblem(back, SENTENCES)).toBe("Scene 5 goes back to sentences already shown");
    // Scene 2 ends inside sentence 2 and scene 3 starts on that same sentence: fine.
    const split = withScene(1, { sentence_to: 2 });
    expect(sentenceProblem(split, SENTENCES)).toBeNull();
    // The last sentences not covered at all.
    const short = goodScenes().map((s) => ({ ...s, sentence_to: Math.min(s.sentence_to, 3), sentence_from: Math.min(s.sentence_from, 3) }));
    expect(sentenceProblem(short, SENTENCES)).toBe("2 sentences are not in any scene (sentence 5, 6)");
  });

  it("no gaps or overlaps in time", () => {
    const gap = withScene(2, { t0: CUT(1) + 0.3 });
    expect(problems(facts({ scenes: gap }))).toEqual(expect.arrayContaining([expect.stringMatching(/^Gap in time before scene 3 \(0:08\)/)]));
    const overlap = withScene(2, { t0: CUT(1) - 0.5 });
    expect(problems(facts({ scenes: overlap }))).toEqual(expect.arrayContaining(["Scene 3 (0:07) starts before the scene before ends"]));
  });

  it("scene lengths in the look's range: doodle 1.5–6 s, other looks 3–12 s (the existing constants)", () => {
    expect(sceneSeconds("doodle")).toEqual({ min: 1.5, max: 6 });
    expect(sceneSeconds("maps")).toEqual({ min: 3, max: 12 });
    // Too short: a 1-second doodle scene.
    const sc = goodScenes();
    const tiny: CheckScene[] = [{ ...sc[0]!, t1: 1 }, { ...sc[0]!, idx: 2, t0: 1, t1: CUT(0) }, ...sc.slice(1).map((s) => ({ ...s, idx: s.idx + 1 }))];
    const pauses: [number, number][] = [[0.9, 1.1], ...PAUSES];
    expect(lengthProblems({ look: "doodle", scenes: tiny, pauses }).short).toEqual([1]);
    expect(problems(facts({ scenes: tiny, pauses }))).toContain("Scene 1 (0:00) is shorter than 1.5 seconds (this look needs 1.5–6 s a scene)");
    // Too long: two sentences in one doodle scene (8 s) with a pause inside that would cut it into two fitting parts.
    const merged = [{ ...sc[0]!, t1: CUT(1), sentence_to: 1 }, ...sc.slice(2).map((s) => ({ ...s, idx: s.idx - 1 }))];
    expect(lengthProblems({ look: "doodle", scenes: merged, pauses: PAUSES }).long).toEqual([1]);
    expect(problems(facts({ scenes: merged }))).toContain("Scene 1 (0:00) is longer than 6 seconds and can be cut at a pause (this look needs 1.5–6 s a scene)");
    // The same 8 s scene is fine in a look whose range is 3–12 s.
    expect(lengthProblems({ look: "maps", scenes: merged, pauses: PAUSES })).toMatchObject({ short: [], long: [] });
    // Too long but no pause inside to cut at: not counted (a long sentence cannot be cut).
    expect(lengthProblems({ look: "doodle", scenes: merged, pauses: PAUSES.slice(1) }).long).toEqual([]);
    // Moving scenes (clips, recordings) have no upper limit.
    expect(lengthProblems({ look: "doodle", scenes: [{ ...merged[0]!, kind: "ai_clip" }], pauses: PAUSES }).long).toEqual([]);
  });

  it("no still picture on screen longer than 12 s", () => {
    expect(MAX_STILL_SECONDS).toBe(12);
    const sc = goodScenes();
    // One still from 0 to 15.88 (sentences 1–4), no pause inside → only the 12-second rule fires.
    const long = [{ ...sc[0]!, t1: CUT(3), sentence_to: 3 }, ...sc.slice(4).map((s, j) => ({ ...s, idx: j + 2 }))];
    const p = problems(facts({ scenes: long, pauses: PAUSES.slice(3), chapters: [CHAPTERS[0]!, { ...CHAPTERS[1]!, no: 2 }, CHAPTERS[2]!].map((c) => ({ ...c })) }));
    expect(p).toContain("Scene 1 (0:00) keeps one still picture on screen longer than 12 seconds");
  });

  it("every cut lands on a pause", () => {
    const sc = withScene(3, { t0: CUT(2) - 1 }).map((s, j) => (j === 2 ? { ...s, t1: CUT(2) - 1 } : s));
    expect(problems(facts({ scenes: sc }))).toContain("Scene 4 (0:10) does not start on a pause in the voice");
  });

  it("content check clean (people, faces and animals are never a problem)", () => {
    const bad = withScene(2, { spec: doodle("casino night") });
    expect(problems(facts({ scenes: bad }))).toContain("Scene 3 (0:07) mentions something the studio does not make content about");
    const fine = withScene(2, { spec: doodle("a man and his dog"), description: "A woman smiles at the camera" });
    expect(judgeScenePlan(facts({ scenes: fine })).pass).toBe(true);
  });

  it("rule 2: an AI scene that names a real product must use a real photo instead", () => {
    const inPrompt = withScene(2, { kind: "ai_picture", spec: { prompt: "A Nextel phone on a desk" }, prompt: "A Nextel phone on a desk" });
    expect(problems(facts({ scenes: inPrompt }))).toContain("Scene 3 (0:07) asks AI for a real product; use a real photo scene instead");
    // Named only in the description (the Phase 7 check reads only the prompt): still caught.
    const inDescription = withScene(2, { kind: "ai_picture", spec: { prompt: "An old phone on a desk" }, prompt: "An old phone on a desk", description: "The Nextel on a desk" });
    expect(aiProductScenes({ scenes: inDescription, products: ["Nextel"] })).toEqual([3]);
    expect(problems(facts({ scenes: inDescription }))).toContain("Scene 3 (0:07) asks AI for a real product; use a real photo scene instead");
    // A real photo scene of the product is exactly right.
    expect(judgeScenePlan(facts()).pass).toBe(true);
    // An AI scene with no product passes.
    const plainAi = withScene(2, { kind: "ai_picture", spec: { prompt: "A rainy street at night" }, prompt: "A rainy street at night", description: "Rain" });
    expect(judgeScenePlan(facts({ scenes: plainAi })).pass).toBe(true);
  });

  it("no blocking Phase 7 checks: a kind not filled in right, too many AI clips", () => {
    const schema = withScene(2, { spec: { nonsense: true } });
    expect(problems(facts({ scenes: schema }))).toContain("Scene 3 (0:07) is not filled in right for their kind");
    const clips = goodScenes().map((s, j) => (j === 2 || j === 3 ? { ...s, kind: "ai_clip", spec: { prompt: "Rain on a window" }, prompt: "Rain on a window", description: "Rain" } : s));
    expect(problems(facts({ scenes: clips }))).toContain("This plan has 2 AI clips; 1 is allowed per video");
    // Amber items (spelling) never block.
    const spelling = withScene(2, { spec: doodle("Teh phnoe") });
    expect(judgeScenePlan(facts({ scenes: spelling, script: "" })).pass).toBe(true);
  });

  it("chapters present: at least 3, each with scenes", () => {
    expect(chapterProblem({ chapters: CHAPTERS.slice(0, 2), scenes: goodScenes() })).toBe("The video has 2 chapters; it needs at least 3");
    const noCh3 = goodScenes().map((s) => ({ ...s, chapter_no: Math.min(s.chapter_no, 2) }));
    expect(problems(facts({ scenes: noCh3 }))).toContain("Chapter 3 has no scenes");
  });

  it("an empty plan fails", () => {
    expect(judgeScenePlan(facts({ scenes: [] }))).toEqual({ pass: false, problems: ["The plan has no scenes"] });
  });

  it("the failure is at most 5 plain lines; the same lines are the re-plan hint", () => {
    const many = ["a", "b", "c", "d", "e", "f", "g"];
    expect(MAX_PROBLEM_LINES).toBe(5);
    expect(problemLines(many)).toEqual(["a", "b", "c", "d", "and 3 more problems"]);
    expect(problemLines(["a", "b"])).toEqual(["a", "b"]);
    expect(sceneFailureText(["Scene 4 (0:10) does not start on a pause in the voice"])).toBe(
      "The scene plan did not pass the automatic check: Scene 4 (0:10) does not start on a pause in the voice",
    );
    const hint = replanHint(["Scene 4 (0:10) does not start on a pause in the voice", "Chapter 3 has no scenes"]);
    expect(hint).toMatch(/^The last scene plan did not pass the automatic check\. Fix these this time/);
    expect(hint).toContain("- Scene 4 (0:10) does not start on a pause in the voice.\n- Chapter 3 has no scenes.");
    // Many problems at once still make at most 5 lines.
    const bad = goodScenes().map((s) => ({ ...s, spec: { nonsense: true }, sentence_from: 0, sentence_to: 0 }));
    const p = problems(facts({ scenes: bad, chapters: CHAPTERS.slice(0, 1) }));
    expect(p.length).toBeGreaterThan(1);
    expect(problemLines([...p, ...p, ...p]).length).toBe(5);
  });
});

// ---------------------------------------------------------------- the stages, with fakes

type FakeScenes = {
  deps: SceneDeps;
  hints: (string | null)[];
  approvals: string[];
  jobs: Map<string, JobState>;
  setPlan(scenes: CheckScene[]): void;
  applied: string[];
};

/** Fake app: every planning job finishes at once with the next plan in `plans` (the last one repeats). */
function fakeScenes(plans: CheckScene[][], opts: { approveFails?: string; startFails?: string } = {}): FakeScenes {
  let current: CheckScene[] = [];
  let made = 0;
  const hints: (string | null)[] = [];
  const approvals: string[] = [];
  const applied: string[] = [];
  const jobs = new Map<string, JobState>();
  const deps: SceneDeps = {
    async startPlan(_ctx, hint) {
      if (opts.startFails) return { ok: false, error: opts.startFails };
      hints.push(hint);
      const id = `job-${++made}`;
      current = plans[Math.min(made - 1, plans.length - 1)]!;
      jobs.set(id, { state: "done", result: {} });
      return { ok: true, jobId: id };
    },
    async jobState(id) {
      return jobs.get(id) ?? { state: "failed", message: "The job is gone" };
    },
    async applyPlan(id) {
      applied.push(id);
    },
    async planFacts(): Promise<ScenePlanFacts> {
      return { state: "ready", facts: facts({ scenes: current }) };
    },
    async approve(_ctx, summary) {
      if (opts.approveFails) return { ok: false, error: opts.approveFails };
      approvals.push(summary);
      return { ok: true };
    },
  };
  return { deps, hints, approvals, jobs, setPlan: (s) => (current = s), applied };
}

function engine(stages: Partial<Record<StageId, StageDef>>, startAt: StageId) {
  let row: RunRow = {
    id: "run-1",
    project_id: "proj-1",
    prompt: "Every failed Nextel phone explained",
    options: { channel_id: "ch", target_minutes: 2, voice_id: null, look: "doodle", music_on: false },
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
  // Stages after scene_check stop the run here so the test sees where it got to.
  const all = Object.fromEntries(
    STAGE_ORDER.map((id) => [
      id,
      stages[id] ?? ({ id, label: id, tryInstead: "x", start: async () => ({}), poll: async () => (id === "photos" ? "waiting" : "done") } satisfies StageDef),
    ]),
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

function ctx(over: Partial<StageContext> = {}): StageContext {
  return {
    runId: "run-1",
    projectId: "proj-1",
    prompt: "x",
    options: { channel_id: "ch", target_minutes: 2, voice_id: null, look: "doodle", music_on: false },
    attempt: 1,
    jobId: null,
    detail: {},
    lastFailure: null,
    actor: { id: "owner-1", name: "Sidfiy" },
    ...over,
  };
}

const offPause = () => withScene(3, { t0: CUT(2) - 1 }).map((s, j) => (j === 2 ? { ...s, t1: CUT(2) - 1 } : s));

describe("stage scenes", () => {
  it("starts the plan with no hint on the first try and the last failure as the hint on a retry", async () => {
    const f = fakeScenes([goodScenes()]);
    const st = makeScenesStage(f.deps);
    expect(await st.start(ctx())).toEqual({ jobId: "job-1" });
    expect(await st.start(ctx({ attempt: 2, lastFailure: "Claude could not plan the scenes: no answer." }))).toEqual({ jobId: "job-2" });
    expect(f.hints).toEqual([null, "The last try to plan the scenes did not work: Claude could not plan the scenes: no answer."]);
  });

  it("waits for the job, saves its plan, then is done; a failed job or an empty plan is a failed try", async () => {
    const f = fakeScenes([goodScenes()]);
    const st = makeScenesStage(f.deps);
    f.jobs.set("j", { state: "running" });
    expect(await st.poll(ctx({ jobId: "j" }))).toBe("waiting");
    f.jobs.set("j", { state: "done", result: {} });
    f.setPlan(goodScenes());
    expect(await st.poll(ctx({ jobId: "j" }))).toBe("done");
    expect(f.applied).toEqual(["j"]);
    f.jobs.set("k", { state: "failed", message: "Claude's answer could not be read." });
    expect(await st.poll(ctx({ jobId: "k" }))).toEqual({ fail: "Claude could not plan the scenes: Claude's answer could not be read" });
    f.setPlan([]);
    expect(await st.poll(ctx({ jobId: "j" }))).toEqual({ fail: "Claude planned no scenes" });
    expect(await st.poll(ctx({ jobId: null }))).toEqual({ fail: "The scene plan was not started" });
  });

  it("a refused start (no Claude key, over the per-video cap) is a failed try with the app's reason", async () => {
    const f = fakeScenes([goodScenes()], { startFails: "This video would go over its ₹500 limit (spent ₹498)" });
    expect(await makeScenesStage(f.deps).start(ctx())).toEqual({ fail: "This video would go over its ₹500 limit (spent ₹498)" });
  });
});

describe("stage scene_check", () => {
  it("a good plan passes: STOP 1 approved as the automatic check, no re-plan", async () => {
    const f = fakeScenes([goodScenes()]);
    const e = engine({ scenes: makeScenesStage(f.deps), scene_check: makeSceneCheckStage(f.deps) }, "scenes");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run()).toMatchObject({ status: "running", stage: "photos" });
    expect(f.hints).toEqual([null]); // planned once
    expect(f.approvals).toEqual(["6 scenes cover every sentence in order, every cut on a pause, longest scene 4.1 s, 3 chapters, content check clear"]);
    expect(e.events).toContain("done: Scene plan checked");
  });

  it("a failed check re-plans once with the problems as the hint, then passes", async () => {
    const f = fakeScenes([offPause(), goodScenes()]);
    const e = engine({ scenes: makeScenesStage(f.deps), scene_check: makeSceneCheckStage(f.deps) }, "scenes");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run()).toMatchObject({ status: "running", stage: "photos" });
    expect(f.hints).toHaveLength(2);
    expect(f.hints[0]).toBeNull();
    expect(f.hints[1]).toContain("The last scene plan did not pass the automatic check");
    expect(f.hints[1]).toContain("- Scene 4 (0:10) does not start on a pause in the voice.");
    expect(f.approvals).toHaveLength(1);
    expect(e.events.some((x) => x.startsWith("retry: Checking the scene plan did not work (try 1 of 3): The scene plan did not pass the automatic check: Scene 4 (0:10)"))).toBe(true);
  });

  it("a plan that keeps failing: re-planned on each retry (3 tries, owner rule G4), then the run stops and the owner is told once", async () => {
    const f = fakeScenes([offPause()]);
    const e = engine({ scenes: makeScenesStage(f.deps), scene_check: makeSceneCheckStage(f.deps) }, "scenes");
    expect(await advanceRun(e.deps, "run-1")).toBe("failed");
    expect(e.run()).toMatchObject({ status: "failed", stage: "scene_check", stage_attempt: 3 });
    expect(e.run().fail_what).toBe("Checking the scene plan: The scene plan did not pass the automatic check: Scene 4 (0:10) does not start on a pause in the voice");
    expect(e.run().fail_try).toBe("Open the video, fix the scenes it names, then press Try again.");
    expect(f.hints).toHaveLength(3); // the first plan + one new plan for each of the 2 retries
    expect(f.approvals).toEqual([]);
    expect(e.notified).toHaveLength(1);
  });

  it("try 1 only checks; a retry plans again before checking", async () => {
    const f = fakeScenes([goodScenes()]);
    const st = makeSceneCheckStage(f.deps);
    expect(await st.start(ctx())).toEqual({ detail: { phase: "check" } });
    expect(f.hints).toEqual([]);
    expect(await st.start(ctx({ attempt: 2, detail: { problems: ["Chapter 3 has no scenes"] } }))).toEqual({ jobId: "job-1", detail: { phase: "plan" } });
    expect(f.hints[0]).toContain("- Chapter 3 has no scenes.");
    // No saved problems (the try before failed some other way): the last failure is the hint.
    await st.start(ctx({ attempt: 3, lastFailure: "Claude could not plan the scenes: timeout" }));
    expect(f.hints[1]).toContain("Claude could not plan the scenes: timeout");
  });

  it("while the new plan is being made it waits; a failed approval is a failed try", async () => {
    const f = fakeScenes([goodScenes()], { approveFails: "Only the owner can approve this. Waiting for the owner" });
    const st = makeSceneCheckStage(f.deps);
    f.jobs.set("j", { state: "running" });
    expect(await st.poll(ctx({ jobId: "j", detail: { phase: "plan" } }))).toBe("waiting");
    f.setPlan(goodScenes());
    expect(await st.poll(ctx({ detail: { phase: "check" } }))).toEqual({ fail: "Only the owner can approve this. Waiting for the owner" });
  });

  it("a failed check keeps the problem lines for the next try's hint", async () => {
    const f = fakeScenes([offPause()]);
    f.setPlan(offPause());
    const r = await makeSceneCheckStage(f.deps).poll(ctx({ detail: { phase: "check" } }));
    expect(r).toEqual({
      fail: "The scene plan did not pass the automatic check: Scene 4 (0:10) does not start on a pause in the voice",
      detail: { problems: ["Scene 4 (0:10) does not start on a pause in the voice"] },
    });
  });
});
