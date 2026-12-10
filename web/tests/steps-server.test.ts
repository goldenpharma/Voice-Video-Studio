import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));

const { setStep } = await import("@/lib/steps");
const P = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  db = new FakeDb();
  db.rows("projects").push({ id: P, planned_publish_at: null, status: "draft", current_step: 1 });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s });
});

describe("setStep", () => {
  it("saves the step, recomputes status and current step, and writes activity", async () => {
    const actor = { id: "m1", name: "Faizan" };
    await setStep(P, 1, "done", "No facts to fix", { actor, activity: "Faizan marked Fact check done." });
    await setStep(P, 2, "skipped", null, { actor, skipReason: "Made elsewhere", activity: null });
    const r = await setStep(P, 3, "done", null, { actor });
    expect(r).toMatchObject({ state: "done", status: "needs_approval", currentStep: 4, promoted: [4] });
    const project = db.rows("projects")[0]!;
    expect(project).toMatchObject({ status: "needs_approval", current_step: 4 });
    const step4 = db.rows("project_steps").find((s) => s.step_no === 4);
    expect(step4?.state).toBe("needs_owner");
    expect(db.rows("project_activity").map((a) => a.text)).toEqual(["Faizan marked Fact check done.", "Faizan marked Transcript for subtitles done."]);
  });

  it("two failures leave the step failed and the project needing attention", async () => {
    const first = await setStep(P, 2, "failed", null, { failWhat: "Could not open the file.", failTry: "Upload it as MP3." });
    expect(first).toMatchObject({ state: "running", autoRetry: true, status: "working" });
    const second = await setStep(P, 2, "failed", null, { failWhat: "Could not open the file." });
    expect(second).toMatchObject({ state: "failed", autoRetry: false, status: "needs_attention" });
    const row = db.rows("project_steps").find((s) => s.step_no === 2);
    expect(row).toMatchObject({ fail_count: 2, fail_try: "Upload it as MP3." });
  });
});
