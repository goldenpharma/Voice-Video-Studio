import { describe, expect, it } from "vitest";
import { advanceRun, type EngineDeps, type RunRow } from "@/lib/auto/engine-core";
import { STAGE_ORDER, type StageContext, type StageDef, type StageId } from "@/lib/auto/stages-core";
import { makeVoiceStage, type TakeState, type VoiceDeps, type VoiceFactsState } from "@/lib/auto/stages/voice";
import { makeVoiceCheckStage } from "@/lib/auto/stages/voice-check";
import { AUTO_PASSED, LENGTH_TOLERANCE, chunksFor, judgeVoice, lengthProblem, paragraphAt, verdictLine, type VoiceFacts } from "@/lib/auto/voice-check-core";
import type { JobState } from "@/lib/auto/stages/script";
import { LOW_MATCH, acceptSummary, statusLine } from "@/lib/voiceover-core";

// ---------------------------------------------------------------- the pure voice rules

/** 3 paragraphs × 2 sentences, 30 s a paragraph; 4 voice chunks (paragraph 1 was made in two chunks). */
const SENTENCES = [
  { i: 0, para: 0, t0: 0, t1: 15 },
  { i: 1, para: 0, t0: 15, t1: 30 },
  { i: 2, para: 1, t0: 30, t1: 45 },
  { i: 3, para: 1, t0: 45, t1: 60 },
  { i: 4, para: 2, t0: 60, t1: 75 },
  { i: 5, para: 2, t0: 75, t1: 90 },
];
const CHUNKS = [
  { idx: 0, paragraph: 0, status: "good" },
  { idx: 1, paragraph: 1, status: "good" },
  { idx: 2, paragraph: 1, status: "good" },
  { idx: 3, paragraph: 2, status: "good" },
];

function facts(over: Partial<VoiceFacts> = {}): VoiceFacts {
  return {
    duration: 120,
    minSeconds: 60,
    targetMinutes: 2,
    longSilences: [],
    clipPoints: [],
    report: { aligned: true, alignFailed: false, matchPercent: 92, heardPercent: 97, unmatchedRuns: [] },
    sentences: SENTENCES,
    chunks: CHUNKS,
    ...over,
  };
}

describe("automatic voice check rules", () => {
  it("passes a clean voice and says so in one line", () => {
    const v = judgeVoice(facts());
    expect(v).toEqual({ pass: true, summary: "Voice is 2:00 (target 2:00), no long silences, no distortion, 97% of the script heard" });
  });

  it("length: must be above the channel minimum (when it has one)", () => {
    expect(lengthProblem(60, 60, 1)).toBe("The voice is 1:00; this channel needs more than 1:00");
    expect(lengthProblem(61, 60, 1)).toBeNull();
    expect(lengthProblem(61, 0, 1)).toBeNull(); // no minimum
    const v = judgeVoice(facts({ duration: 100, minSeconds: 110, targetMinutes: 2 }));
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.redo).toEqual([]); // a length problem cannot be fixed by remaking paragraphs
  });

  it("length: within ±25% of the target", () => {
    expect(LENGTH_TOLERANCE).toBe(0.25);
    expect(lengthProblem(90, 0, 2)).toBeNull(); // 1:30 is exactly -25%
    expect(lengthProblem(89, 0, 2)).toMatch(/target is 2:00 \(1:30 to 2:30 is fine\)/);
    expect(lengthProblem(150, 0, 2)).toBeNull();
    expect(lengthProblem(151, 0, 2)).toMatch(/The voice is 2:31/);
  });

  it("no long silences: each one names the paragraph it sits in", () => {
    const v = judgeVoice(facts({ longSilences: [{ start: 40, end: 44, seconds: 4, where: "inside" }] }));
    expect(v).toEqual({ pass: false, problems: ["1 long silence (at 0:40)"], redo: [1, 2] });
  });

  it("no clipping: distortion names its paragraph", () => {
    const v = judgeVoice(facts({ clipPoints: [{ at: 80, runs: 3 }] }));
    expect(v).toEqual({ pass: false, problems: ["Distortion (clipping) at 1:20"], redo: [3] });
  });

  it("script match: a paragraph that failed the speech check (under the 70% pass level) is made again", () => {
    const chunks = CHUNKS.map((c) => (c.idx === 0 ? { ...c, status: "check" } : c));
    const v = judgeVoice(facts({ chunks }));
    expect(v).toEqual({ pass: false, problems: ["1 paragraph did not pass the speech check (paragraph 1)"], redo: [0] });
  });

  it("script match: a changed or missing line names its paragraph from its sentences", () => {
    const run = { script: "it sold two million", heard: "it sold too many", t0: 62, t1: 66, sentences: [4], words: 6 };
    const v = judgeVoice(facts({ report: { aligned: true, matchPercent: 88, heardPercent: 95, unmatchedRuns: [run] } }));
    expect(v).toEqual({ pass: false, problems: ["1 line changed or missing (at 1:02)"], redo: [3] });
  });

  it("script match: under the existing low-match level, or no match at all, fails with a plain reason", () => {
    const low = judgeVoice(facts({ report: { aligned: true, matchPercent: LOW_MATCH - 1, heardPercent: 30, unmatchedRuns: [] } }));
    expect(low).toEqual({ pass: false, problems: [`Only ${LOW_MATCH - 1}% of the words match the script`], redo: [] });
    const none = judgeVoice(facts({ report: { aligned: false, alignFailed: true } }));
    expect(none).toEqual({ pass: false, problems: ["The voice could not be matched to the script"], redo: [] });
  });

  it("redo picks only the failing paragraphs' chunks, each once", () => {
    const v = judgeVoice(
      facts({
        longSilences: [{ start: 3, end: 7, seconds: 4, where: "inside" }],
        clipPoints: [{ at: 4, runs: 2 }, { at: 70, runs: 2 }],
      }),
    );
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.redo).toEqual([0, 3]); // paragraph 0 and 2; paragraph 1 (chunks 1 and 2) is fine and is not touched
      expect(verdictLine(v)).toBe("1 long silence (at 0:03); Distortion (clipping) at 0:04, 1:10. Making 2 paragraphs again");
    }
    expect(paragraphAt(200, SENTENCES)).toBe(2);
    expect(chunksFor([1], CHUNKS)).toEqual([1, 2]);
  });
});

// ---------------------------------------------------------------- the stages, with fakes

type World = {
  take: TakeState | null;
  jobs: Record<string, JobState>;
  facts: VoiceFactsState;
  calls: { made: { script: string; voiceId: string }[]; redo: number[]; attached: string[]; accepted: { id: string; summary: string }[]; checkAgain: number };
};

function world(): World {
  return {
    take: null,
    jobs: {},
    facts: { state: "waiting" },
    calls: { made: [], redo: [], attached: [], accepted: [], checkAgain: 0 },
  };
}

function fullTake(over: Partial<TakeState> = {}): TakeState {
  return { id: "take-1", status: "review", jobId: "job-gen", hasFull: true, chunks: CHUNKS.map((c) => ({ ...c, hasAudio: true })), ...over };
}

let jobNo = 0;
function voiceDeps(w: World): VoiceDeps {
  return {
    async context() {
      return { script: "# One\n\nFirst paragraph.\n\n# Two\n\nSecond paragraph.", language: "en-US", channelVoiceId: null };
    },
    async pickVoice() {
      return { id: "voice-kokoro", name: "Heart" };
    },
    async makeTake(_ctx, req) {
      w.calls.made.push({ script: req.script, voiceId: req.voiceId });
      w.take = fullTake({ status: "making", hasFull: false, chunks: CHUNKS.map((c) => ({ ...c, status: "waiting", hasAudio: false })) });
      w.jobs["job-gen"] = { state: "running" };
      return { ok: true, takeId: "take-1", jobId: "job-gen" };
    },
    async takeState() {
      return w.take;
    },
    async jobState(id) {
      return w.jobs[id] ?? { state: "failed", message: "gone" };
    },
    async redoChunk(_ctx, _takeId, idx) {
      w.calls.redo.push(idx);
      const id = `job-redo-${++jobNo}`;
      w.jobs[id] = { state: "running" };
      w.take = { ...w.take!, status: "making", jobId: id };
      return { ok: true, jobId: id };
    },
    async attachTake(_ctx, takeId) {
      w.calls.attached.push(takeId);
      w.facts = { state: "waiting" };
      return { ok: true, voiceoverId: `vo-${w.calls.attached.length}` };
    },
    async voiceFacts() {
      return w.facts;
    },
    async checkAgain() {
      w.calls.checkAgain++;
      return { ok: true, jobId: "job-intake-again" };
    },
    async accept(_ctx, id, summary) {
      w.calls.accepted.push({ id, summary });
      return { ok: true };
    },
  };
}

/** Finishes whatever voice job is running, with every paragraph good (or as given). */
function finishJob(w: World, statuses: Record<number, string> = {}) {
  for (const k of Object.keys(w.jobs)) if (w.jobs[k]!.state === "running") w.jobs[k] = { state: "done", result: {} };
  w.take = fullTake({ status: "review", jobId: w.take?.jobId ?? null, chunks: CHUNKS.map((c) => ({ ...c, status: statuses[c.idx] ?? "good", hasAudio: true })) });
}

function engine(stages: Partial<Record<StageId, StageDef>>, startAt: StageId) {
  let row: RunRow = {
    id: "run-1",
    project_id: "proj-1",
    prompt: "Every failed LG phone explained",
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
  const all = Object.fromEntries(
    STAGE_ORDER.map((id) => [id, stages[id] ?? ({ id, label: id, tryInstead: "x", start: async () => ({}), poll: async () => "done" } satisfies StageDef)]),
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
    async notifyOwner() {},
    async cancelJob() {},
    async actorFor() {
      return { id: "owner-1", name: "Sidfiy" };
    },
    async projectTitle() {
      return "Every failed LG phone";
    },
    stages: all,
  };
  return { deps: d, run: () => row, events };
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

describe("voice stage", () => {
  it("makes the voice from the spoken script (no headings), waits, then attaches the take to the video", async () => {
    const w = world();
    const e = engine({ voice: makeVoiceStage(voiceDeps(w)), voice_check: { id: "voice_check", label: "c", tryInstead: "x", start: async () => ({}), poll: async () => "waiting" } }, "voice");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(w.calls.made).toEqual([{ script: "First paragraph.\n\nSecond paragraph.", voiceId: "voice-kokoro" }]);
    expect(e.run()).toMatchObject({ stage: "voice", stage_job_id: "job-gen", stage_detail: { take_id: "take-1", phase: "make" } });
    finishJob(w, { 2: "check" }); // a paragraph marked "Check this" is attached too; voice_check deals with it
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(w.calls.attached).toEqual(["take-1"]);
    expect(e.run().stage).toBe("voice_check");
  });

  it("paragraphs that could not be made are made again on the next try, not the whole voice", async () => {
    const w = world();
    const e = engine({ voice: makeVoiceStage(voiceDeps(w)), voice_check: { id: "voice_check", label: "c", tryInstead: "x", start: async () => ({}), poll: async () => "waiting" } }, "voice");
    await advanceRun(e.deps, "run-1");
    w.jobs["job-gen"] = { state: "done", result: {} };
    w.take = fullTake({ hasFull: false, chunks: CHUNKS.map((c) => ({ ...c, status: c.idx === 1 || c.idx === 3 ? "failed" : "good", hasAudio: !(c.idx === 1 || c.idx === 3) })) });
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run().stage_attempt).toBe(2);
    expect(w.calls.redo).toEqual([1]); // first of the two; the other waits its turn
    expect(w.calls.made).toHaveLength(1); // no new take
    finishJob(w);
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(w.calls.redo).toEqual([1, 3]);
    finishJob(w);
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(w.calls.attached).toEqual(["take-1"]);
    expect(e.run().stage).toBe("voice_check");
  });

  it("a failed voice job is a failed try that makes a new take", async () => {
    const w = world();
    const st = makeVoiceStage(voiceDeps(w));
    const started = await st.start(ctx());
    expect(started).toMatchObject({ jobId: "job-gen" });
    w.jobs["job-gen"] = { state: "failed", message: "The voice service did not answer." };
    expect(await st.poll(ctx({ jobId: "job-gen", detail: { phase: "make", take_id: "take-1" } }))).toEqual({ fail: "The voice service did not answer.", detail: { redo: [], take_id: null } });
  });

  it("no script or no free voice fails at start", async () => {
    const w = world();
    const d = voiceDeps(w);
    expect(await makeVoiceStage({ ...d, context: async () => ({ script: "# Only a heading", language: "en-US", channelVoiceId: null }) }).start(ctx())).toEqual({ fail: "The video has no script yet" });
    expect(await makeVoiceStage({ ...d, pickVoice: async () => null }).start(ctx())).toEqual({ fail: "No free voice is switched on for this language" });
  });
});

describe("voice check stage", () => {
  const CHECK_PASS: VoiceFactsState = { state: "ready", voiceoverId: "vo-1", takeId: "take-1", facts: facts() };

  it("waits for the voice check and timing, then accepts it as an automatic pass", async () => {
    const w = world();
    const e = engine({ voice_check: makeVoiceCheckStage(voiceDeps(w)) }, "voice_check");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    w.facts = CHECK_PASS;
    expect(await advanceRun(e.deps, "run-1")).toBe("ready");
    expect(w.calls.accepted).toEqual([{ id: "vo-1", summary: "Voice is 2:00 (target 2:00), no long silences, no distortion, 97% of the script heard" }]);
  });

  it("failing paragraphs are made again on the next try, then attached and checked again", async () => {
    const w = world();
    w.take = fullTake();
    const e = engine({ voice_check: makeVoiceCheckStage(voiceDeps(w)) }, "voice_check");
    w.facts = { state: "ready", voiceoverId: "vo-1", takeId: "take-1", facts: facts({ clipPoints: [{ at: 20, runs: 2 }] }) };
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(e.run().stage_attempt).toBe(2); // the remake counts as a retry
    expect(e.events.some((x) => x.startsWith("retry: Checking the voice did not work (try 1 of 3): Distortion (clipping) at 0:20. Making 1 paragraph again"))).toBe(true);
    expect(w.calls.redo).toEqual([0]); // only paragraph 1's chunk
    finishJob(w);
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(w.calls.attached).toEqual(["take-1"]);
    expect(e.run().stage_detail).toMatchObject({ phase: "check" });
    w.facts = { ...CHECK_PASS, voiceoverId: "vo-2" };
    expect(await advanceRun(e.deps, "run-1")).toBe("ready");
    expect(w.calls.accepted.map((a) => a.id)).toEqual(["vo-2"]);
  });

  it("a problem that is not in one paragraph fails with a plain reason; the next try measures again; 3 tries stop the run", async () => {
    const w = world();
    const e = engine({ voice_check: makeVoiceCheckStage(voiceDeps(w)) }, "voice_check");
    w.facts = { state: "ready", voiceoverId: "vo-1", takeId: "take-1", facts: facts({ duration: 40 }) };
    expect(await advanceRun(e.deps, "run-1")).toBe("failed");
    expect(w.calls.redo).toEqual([]);
    expect(w.calls.checkAgain).toBe(2);
    expect(e.run().fail_what).toBe("Checking the voice: The voice is 0:40; this channel needs more than 1:00");
    expect(w.calls.accepted).toEqual([]);
  });

  it("a voice check job that failed is a failed try", async () => {
    const w = world();
    w.facts = { state: "failed", message: "The voice check did not finish: no speech" };
    const st = makeVoiceCheckStage(voiceDeps(w));
    expect(await st.poll(ctx({ detail: { phase: "check" } }))).toEqual({ fail: "The voice check did not finish: no speech", detail: { redo: [] } });
  });
});

describe("accepting automatically", () => {
  it("is recorded as passed by the automatic check on the card and in step 2", () => {
    expect(AUTO_PASSED).toBe("Passed the automatic check");
    expect(statusLine("pass", "2026-12-15T10:00:00Z", AUTO_PASSED)).toBe("Accepted — passed the automatic check");
    expect(statusLine("pass", "2026-12-15T10:00:00Z")).toBe("Accepted");
    expect(acceptSummary(120, [])).toBe("Voiceover is 2:00, no problems"); // a person's accept keeps its own wording
  });
});
