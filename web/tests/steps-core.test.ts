import { describe, expect, it } from "vitest";
import {
  STEPS,
  applyStepChange,
  checkAction,
  computeStatus,
  currentStep,
  displayStatus,
  freshSteps,
  isStop,
  stepLine,
  type Step,
  type StepState,
} from "@/lib/steps-core";

function withStates(states: Partial<Record<number, StepState>>): Step[] {
  return freshSteps().map((s) => ({ ...s, state: states[s.step_no] ?? s.state }));
}
const all = (state: StepState, nos: number[]) => Object.fromEntries(nos.map((n) => [n, state])) as Partial<Record<number, StepState>>;

describe("step list", () => {
  it("has the 13 fixed names with STOP on 4, 5 and 11", () => {
    expect(STEPS.map((s) => s.name)).toEqual([
      "Fact check",
      "Voiceover check",
      "Transcript for subtitles",
      "Scene plan",
      "2-minute sample",
      "Full video",
      "Quality check",
      "Thumbnails",
      "Titles",
      "Description",
      "Upload and schedule",
      "After it goes live",
      "Wrap up",
    ]);
    expect(STEPS.filter((s) => isStop(s.no)).map((s) => [s.no, s.stop])).toEqual([
      [4, 1],
      [5, 2],
      [11, 3],
    ]);
    expect(stepLine(4)).toBe("Step 4 of 13 — Scene plan");
  });
});

describe("checkAction — step buttons", () => {
  it("lets any member mark a normal step done or skip it with a reason", () => {
    const s = freshSteps();
    expect(checkAction(s, 1, "done", "editor")).toEqual({ ok: true });
    expect(checkAction(s, 2, "skip", "editor", "Voiceover made elsewhere")).toEqual({ ok: true });
    expect(checkAction(s, 2, "skip", "editor", "  ")).toEqual({ ok: false, error: "Type a short reason for skipping." });
  });

  it("refuses to mark done or skip a STOP step", () => {
    const s = freshSteps();
    expect(checkAction(s, 4, "skip", "owner", "x")).toMatchObject({ ok: false, error: "A STOP step cannot be skipped." });
    expect(checkAction(s, 11, "done", "owner")).toMatchObject({ ok: false });
  });

  it("only the owner can approve or ask for changes", () => {
    const s = withStates({ ...all("done", [1, 2, 3]), 4: "needs_owner" });
    expect(checkAction(s, 4, "approve", "editor")).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    expect(checkAction(s, 4, "changes", "editor", "x")).toMatchObject({ ok: false });
    expect(checkAction(s, 4, "approve", "owner")).toEqual({ ok: true });
    expect(checkAction(s, 4, "changes", "owner", "Fewer photos")).toEqual({ ok: true });
    expect(checkAction(s, 4, "changes", "owner", "")).toEqual({ ok: false, error: "Type what should change." });
  });

  it("refuses approving the scene plan before steps 1–3 are finished", () => {
    const s = withStates({ 1: "done" });
    expect(checkAction(s, 4, "approve", "owner")).toEqual({
      ok: false,
      error: "Finish or skip Voiceover check and Transcript for subtitles first.",
    });
  });

  it("refuses approving step 5 before step 4 is approved", () => {
    const s = withStates({ ...all("done", [1, 2, 3]), 4: "needs_owner" });
    expect(checkAction(s, 5, "approve", "owner")).toEqual({ ok: false, error: "Approve the scene plan (step 4) first." });
  });

  it("refuses starting step 6 before step 5 is approved", () => {
    const s = withStates({ ...all("done", [1, 2, 3, 4]), 5: "needs_owner" });
    expect(checkAction(s, 6, "done", "owner")).toEqual({ ok: false, error: "The 2-minute sample (step 5) must be approved first." });
    expect(checkAction(s, 6, "skip", "owner", "x")).toMatchObject({ ok: false });
    expect(checkAction(withStates(all("done", [1, 2, 3, 4, 5])), 6, "done", "editor")).toEqual({ ok: true });
  });

  it("step 11 needs steps 7–10 finished", () => {
    const s = withStates({ ...all("done", [1, 2, 3, 4, 5, 6, 7]), 8: "skipped" });
    expect(checkAction(s, 11, "approve", "owner")).toEqual({ ok: false, error: "Finish Titles and Description first." });
    const ready = withStates({ ...all("done", [1, 2, 3, 4, 5, 6, 7, 9, 10]), 8: "skipped" });
    expect(checkAction(ready, 11, "approve", "owner")).toEqual({ ok: true });
  });

  it("steps 12 and 13 wait for step 11", () => {
    const s = withStates(all("done", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(checkAction(s, 12, "done", "editor")).toEqual({ ok: false, error: "Approve Upload and schedule (step 11) first." });
  });

  it("send to owner only for a ready STOP step in To do; retry only for a failed step", () => {
    expect(checkAction(withStates(all("done", [1, 2, 3])), 4, "send", "editor")).toEqual({ ok: true });
    expect(checkAction(freshSteps(), 4, "send", "editor")).toMatchObject({ ok: false });
    expect(checkAction(withStates({ ...all("done", [1, 2, 3]), 4: "needs_owner" }), 4, "send", "editor")).toEqual({
      ok: false,
      error: "This is already waiting for the owner.",
    });
    expect(checkAction(freshSteps(), 2, "retry", "editor")).toMatchObject({ ok: false });
    expect(checkAction(withStates({ 2: "failed" }), 2, "retry", "editor")).toEqual({ ok: true });
  });

  it("refuses to touch a running or finished step", () => {
    expect(checkAction(withStates({ 1: "running" }), 1, "done", "owner")).toMatchObject({ ok: false });
    expect(checkAction(withStates({ 1: "done" }), 1, "done", "owner")).toMatchObject({ ok: false });
  });
});

describe("applyStepChange — two-failures rule and STOP promotion", () => {
  it("first failure becomes one automatic retry, the second stays failed with what to try", () => {
    const first = applyStepChange(freshSteps(), 2, { state: "failed", failWhat: "The file would not open.", failTry: "Export it again as MP3." });
    expect(first.autoRetry).toBe(true);
    expect(first.result).toMatchObject({ state: "running", fail_count: 1 });
    const second = applyStepChange(first.steps, 2, { state: "failed", failWhat: "The file would not open." });
    expect(second.autoRetry).toBe(false);
    expect(second.result).toMatchObject({ state: "failed", fail_count: 2, fail_what: "The file would not open.", fail_try: "Export it again as MP3." });
    const third = applyStepChange(second.steps, 2, { state: "failed" });
    expect(third.result.state).toBe("failed");
    expect(third.autoRetry).toBe(false);
  });

  it("Try again starts the count again", () => {
    const failed = withStates({ 2: "failed" }).map((s) => (s.step_no === 2 ? { ...s, fail_count: 2, fail_what: "x" } : s));
    const r = applyStepChange(failed, 2, { state: "todo" });
    expect(r.result).toMatchObject({ state: "todo", fail_count: 0, fail_what: null });
  });

  it("moves a STOP to Waiting for owner when its earlier steps become finished", () => {
    const s = withStates({ 1: "done", 2: "skipped" });
    const r = applyStepChange(s, 3, { state: "done" });
    expect(r.promoted).toEqual([4]);
    expect(r.steps.find((x) => x.step_no === 4)?.state).toBe("needs_owner");
    const a = applyStepChange(r.steps, 4, { state: "done", summary: "Approved" });
    expect(a.promoted).toEqual([5]);
  });

  it("does not re-promote a STOP after the owner asked for changes", () => {
    const s = withStates({ ...all("done", [1, 2, 3]), 4: "needs_owner" });
    const changes = applyStepChange(s, 4, { state: "todo", summary: "Changes asked: fewer photos" });
    expect(changes.result).toMatchObject({ state: "todo", summary: "Changes asked: fewer photos" });
    const later = applyStepChange(changes.steps, 7, { state: "done" });
    expect(later.steps.find((x) => x.step_no === 4)?.state).toBe("todo");
  });

  it("clears a skip reason when a step is later done", () => {
    const s = applyStepChange(freshSteps(), 1, { state: "skipped", skipReason: " No facts " });
    expect(s.result.skip_reason).toBe("No facts");
  });
});

describe("status pills", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  it("Draft when nothing is happening", () => {
    expect(computeStatus(freshSteps(), null, now)).toBe("draft");
  });
  it("Working when a step runs", () => {
    expect(computeStatus(withStates({ 2: "running" }), null, now)).toBe("working");
  });
  it("Needs approval when a STOP waits for the owner (beats Working)", () => {
    expect(computeStatus(withStates({ 2: "running", 4: "needs_owner" }), null, now)).toBe("needs_approval");
  });
  it("Needs attention when a step failed twice (beats everything but Done)", () => {
    expect(computeStatus(withStates({ 2: "failed", 4: "needs_owner" }), null, now)).toBe("needs_attention");
  });
  it("Ready when the full video is built", () => {
    expect(computeStatus(withStates(all("done", [1, 2, 3, 4, 5, 6])), null, now)).toBe("ready");
  });
  it("Scheduled after STOP 3 with a future time, Live once it has passed", () => {
    const s = withStates(all("done", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]));
    expect(computeStatus(s, "2026-12-10T18:30:00Z", now)).toBe("scheduled");
    expect(computeStatus(s, null, now)).toBe("scheduled");
    expect(computeStatus(s, "2026-12-08T18:30:00Z", now)).toBe("live");
    expect(displayStatus("scheduled", "2026-12-08T18:30:00Z", now)).toBe("live");
    expect(displayStatus("scheduled", "2026-12-10T18:30:00Z", now)).toBe("scheduled");
  });
  it("Done when every step is finished", () => {
    const s = withStates({ ...all("done", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 13: "skipped" });
    expect(computeStatus(s, null, now)).toBe("done");
    expect(currentStep(s)).toBe(13);
  });
  it("current step is the first one not finished", () => {
    expect(currentStep(withStates({ 1: "done", 2: "skipped" }))).toBe(3);
  });
});

describe("rule failures do not retry by themselves (11/12/2026)", () => {
  it("a first failure retries, but not when the change says noRetry", () => {
    const steps = withStates(all("done", [1]));
    const plain = applyStepChange(steps, 2, { state: "failed", failWhat: "Too short" });
    expect(plain.steps.find((s) => s.step_no === 2)?.state).not.toBe("failed");
    const rule = applyStepChange(steps, 2, { state: "failed", failWhat: "Too short", noRetry: true });
    const row = rule.steps.find((s) => s.step_no === 2)!;
    expect(row.state).toBe("failed");
    expect(row.fail_count).toBe(1);
  });
});
