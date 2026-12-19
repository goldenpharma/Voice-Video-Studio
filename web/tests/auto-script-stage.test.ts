import { describe, expect, it } from "vitest";
import { advanceRun, type EngineDeps, type RunRow } from "@/lib/auto/engine-core";
import { STAGE_ORDER, type StageContext, type StageDef, type StageId } from "@/lib/auto/stages-core";
import { makeScriptStage, type JobState, type ScriptDeps } from "@/lib/auto/stages/script";
import { FACT_CHECK_SKIPPED, chapterCount, scriptProblem, spokenScript, spokenWords, targetWords } from "@/lib/auto/voice-check-core";

/** A script with `chapters` headings and about `words` spoken words. */
function script(words: number, chapters = 4): string {
  const per = Math.ceil(words / chapters);
  return Array.from({ length: chapters }, (_, k) => `# Chapter ${k + 1}\n\n${Array.from({ length: per }, () => "word").join(" ")}.`).join("\n\n");
}

type Calls = { started: { hint: string | null; targetWords: number; topic: string }[]; saved: string[]; facts: { claim: string; line: string }[][]; skipped: string[]; checked: string[] };

function deps(answers: JobState[], blocked: string | null = null): { deps: ScriptDeps; calls: Calls } {
  const calls: Calls = { started: [], saved: [], facts: [], skipped: [], checked: [] };
  let n = 0;
  return {
    calls,
    deps: {
      async context() {
        return { channel: { name: "Handset Graveyard", wordsPerMinute: 179 }, title: "Every failed LG phone" };
      },
      async startScriptJob(_ctx, brief) {
        calls.started.push({ hint: brief.hint, targetWords: brief.targetWords, topic: brief.topic });
        n++;
        return { ok: true, jobId: `job-${n}` };
      },
      async jobState() {
        return answers.shift() ?? { state: "running" };
      },
      async contentCheck(_p, _a, text) {
        calls.checked.push(text);
        return blocked ? { ok: false, error: `The script: ${blocked}` } : { ok: true };
      },
      async saveScript(_p, text) {
        calls.saved.push(text);
      },
      async saveFacts(_p, facts) {
        calls.facts.push(facts);
      },
      async skipFactCheck(_p, _a, reason) {
        calls.skipped.push(reason);
      },
    },
  };
}

function ctx(over: Partial<StageContext> = {}): StageContext {
  return {
    runId: "run-1",
    projectId: "proj-1",
    prompt: "Every failed LG phone explained",
    options: { channel_id: "ch", target_minutes: 2, voice_id: null, look: "doodle", music_on: false },
    attempt: 1,
    jobId: null,
    detail: {},
    lastFailure: null,
    actor: { id: "owner-1", name: "Sidfiy" },
    ...over,
  };
}

/** Engine fakes (as in auto-engine.test.ts) with every later stage finishing at once. */
function engine(stages: Partial<Record<StageId, StageDef>>) {
  let row: RunRow = {
    id: "run-1",
    project_id: "proj-1",
    prompt: "Every failed LG phone explained",
    options: { channel_id: "ch", target_minutes: 2, voice_id: null, look: "doodle", music_on: false },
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
  };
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
    async addEvent() {},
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
  return { deps: d, run: () => row };
}

describe("script rules", () => {
  it("drops headings from what the voice says and counts chapters", () => {
    const s = "# How it started\n\nFirst line.\nSecond line.\n\n# What went wrong\nThird line.\n\nChapter 3: The end\n\nLast line.";
    expect(spokenScript(s)).toBe("First line. Second line.\n\nThird line.\n\nLast line.");
    expect(chapterCount(s)).toBe(2);
    expect(spokenWords(s)).toBe(8);
  });

  it("aims for the channel's words a minute × the target minutes", () => {
    expect(targetWords(9, 179)).toBe(1611);
    expect(targetWords(2, 0)).toBe(358);
  });

  it("refuses a script without 3 chapters, or far too short or long", () => {
    expect(scriptProblem("", 358)).toMatch(/empty/);
    expect(scriptProblem(script(358, 2), 358)).toMatch(/2 chapter headings; it needs at least 3/);
    expect(scriptProblem(script(120), 358)).toMatch(/was 120 words; it needs about 358/);
    expect(scriptProblem(script(600), 358)).toMatch(/keep it to about 358/);
    expect(scriptProblem(script(360), 358)).toBeNull();
  });
});

describe("script stage", () => {
  it("starts the Claude job with the idea and the target words", async () => {
    const { deps: d, calls } = deps([]);
    const st = makeScriptStage(d);
    expect(await st.start(ctx())).toEqual({ jobId: "job-1", detail: { target_words: 358 } });
    expect(calls.started[0]).toEqual({ hint: null, targetWords: 358, topic: "Every failed LG phone explained" });
  });

  it("saves the finished script, keeps Claude's facts and skips the fact check with the reason", async () => {
    const good = script(360);
    const { deps: d, calls } = deps([{ state: "done", result: { script: good, facts: [{ claim: "LG left phones in 2021", line: "word" }, { claim: "x" }] } }]);
    const st = makeScriptStage(d);
    expect(await st.poll(ctx({ jobId: "job-1", detail: { target_words: 358 } }))).toBe("done");
    expect(calls.saved).toEqual([good]);
    expect(calls.checked).toEqual([good]);
    expect(calls.facts).toEqual([[{ claim: "LG left phones in 2021", line: "word" }]]);
    expect(calls.skipped).toEqual([FACT_CHECK_SKIPPED]);
    expect(FACT_CHECK_SKIPPED).toBe("Automatic video: fact check not run");
  });

  it("waits while Claude writes, and a failed job is a failed try", async () => {
    const { deps: d } = deps([{ state: "running" }, { state: "failed", message: "Claude did not answer." }]);
    const st = makeScriptStage(d);
    expect(await st.poll(ctx({ jobId: "job-1" }))).toBe("waiting");
    expect(await st.poll(ctx({ jobId: "job-1" }))).toEqual({ fail: "Claude did not answer." });
  });

  it("a script blocked by the content check is not saved; the reason is the next try's hint, and 3 refusals stop the run", async () => {
    const answers: JobState[] = [1, 2, 3].map(() => ({ state: "done", result: { script: script(360) } }));
    const { deps: d, calls } = deps(answers, "This mentions alcohol.");
    const e = engine({ script: makeScriptStage(d) });
    expect(await advanceRun(e.deps, "run-1")).toBe("failed");
    expect(calls.saved).toEqual([]);
    expect(calls.skipped).toEqual([]);
    expect(calls.started.map((x) => x.hint === null)).toEqual([true, false, false]);
    expect(calls.started[1]!.hint).toMatch(/refused by the content check.*alcohol.*Leave that out/);
    expect(e.run()).toMatchObject({ status: "failed", stage: "script" });
    expect(e.run().fail_what).toMatch(/^Writing the script: The script was refused by the content check/);
  });

  it("a short script fails the try and Claude is told the word count next time, then the run carries on", async () => {
    const answers: JobState[] = [
      { state: "done", result: { script: script(100) } },
      { state: "done", result: { script: script(360) } },
    ];
    const { deps: d, calls } = deps(answers);
    const e = engine({ script: makeScriptStage(d) });
    expect(await advanceRun(e.deps, "run-1")).toBe("ready");
    expect(calls.started[1]!.hint).toMatch(/was 100 words; it needs about 358/);
    expect(calls.saved).toHaveLength(1);
  });

  it("the video gone or Claude not connected fails at start", async () => {
    const { deps: d } = deps([]);
    const st = makeScriptStage({ ...d, context: async () => null });
    expect(await st.start(ctx())).toEqual({ fail: "The video for this run is gone" });
    const st2 = makeScriptStage({ ...d, startScriptJob: async () => ({ ok: false, error: "Not connected yet — add your key in Settings" }) });
    expect(await st2.start(ctx())).toEqual({ fail: "Not connected yet — add your key in Settings" });
  });
});
