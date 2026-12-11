import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps, type StepState } from "@/lib/steps-core";

let db: FakeDb;
let role: "owner" | "editor" = "editor";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24 })) }));
vi.mock("@/lib/auth", () => ({
  requireMember: vi.fn(async () =>
    role === "owner"
      ? { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" }
      : { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" },
  ),
}));

const { stepAction, saveScriptAction, duplicateProjectAction } = await import("@/app/(app)/projects/actions");
const P = "11111111-1111-4111-8111-111111111111";

function seed(states: Partial<Record<number, StepState>> = {}) {
  db.rows("projects").push({
    id: P,
    channel_id: "c1",
    title: "Every DEAD pager",
    start_mode: "voiceover",
    look: "doodle",
    script_text: "Old line.",
    script_version: 1,
    facts_already_fixed: "",
    planned_publish_at: null,
    status: "draft",
    current_step: 1,
    archived_at: null,
  });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: states[s.step_no] ?? "todo" });
}
const stateOf = (no: number) => db.rows("project_steps").find((s) => s.step_no === no)?.state;

beforeEach(() => {
  db = new FakeDb();
  db.rpcHandlers.create_project_steps = ({ p_project }) => {
    for (let n = 1; n <= 13; n++) db.rows("project_steps").push({ project_id: p_project, step_no: n, state: "todo" });
  };
});

describe("approvals on the server", () => {
  it("refuses an editor's approve call even when the step waits for the owner", async () => {
    seed({ 1: "done", 2: "done", 3: "done", 4: "needs_owner" });
    role = "editor";
    expect(await stepAction(P, 4, "approve")).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    expect(await stepAction(P, 4, "changes", "x")).toMatchObject({ ok: false });
    expect(stateOf(4)).toBe("needs_owner");
    expect(db.rows("approvals")).toHaveLength(0);
  });

  it("refuses approving out of order with a plain message", async () => {
    seed({ 1: "done", 2: "done", 3: "done", 4: "needs_owner" });
    role = "owner";
    expect(await stepAction(P, 5, "approve")).toEqual({ ok: false, error: "Approve the scene plan (step 4) first." });
    expect(await stepAction(P, 6, "done")).toEqual({ ok: false, error: "The 2-minute sample (step 5) must be approved first." });
    expect(await stepAction(P, 11, "approve")).toMatchObject({ ok: false, error: expect.stringContaining("Finish Quality check") });
  });

  it("the owner approves STOP 1: approval saved, step done, STOP 2 now waits", async () => {
    seed({ 1: "done", 2: "done", 3: "done", 4: "needs_owner" });
    role = "owner";
    expect(await stepAction(P, 4, "approve")).toMatchObject({ ok: true });
    expect(stateOf(4)).toBe("done");
    expect(stateOf(5)).toBe("needs_owner");
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 1, decision: "approved", decided_by: "m1" });
    expect(db.rows("project_activity").map((a) => a.text)).toContain("Sidfiy approved the scene plan.");
    expect(db.rows("projects")[0]).toMatchObject({ status: "needs_approval", current_step: 5 });
  });

  it("asking for changes puts the STOP back to To do with the comment", async () => {
    seed({ 1: "done", 2: "done", 3: "done", 4: "needs_owner" });
    role = "owner";
    expect(await stepAction(P, 4, "changes", "Use a real photo for scene 3")).toMatchObject({ ok: true });
    expect(db.rows("project_steps").find((s) => s.step_no === 4)).toMatchObject({ state: "todo", summary: "Changes asked: Use a real photo for scene 3" });
    expect(db.rows("approvals")[0]).toMatchObject({ decision: "changes", comment: "Use a real photo for scene 3" });
    role = "editor";
    expect(await stepAction(P, 4, "send")).toMatchObject({ ok: true });
    expect(stateOf(4)).toBe("needs_owner");
  });

  it("editors mark normal steps done and skip with a reason", async () => {
    seed();
    role = "editor";
    expect(await stepAction(P, 1, "done")).toMatchObject({ ok: true });
    expect(await stepAction(P, 2, "skip", "")).toEqual({ ok: false, error: "Type a short reason for skipping." });
    const skipped = await stepAction(P, 2, "skip", "Checked in Decible");
    expect(skipped.ok).toBe(true);
    // The saved steps come back so the list shows "Skipped" at once, even if the page refresh lags.
    expect(skipped.ok && skipped.data?.steps.find((s) => s.step_no === 2)).toMatchObject({ state: "skipped", skip_reason: "Checked in Decible" });
    expect(db.rows("project_steps").find((s) => s.step_no === 2)).toMatchObject({ state: "skipped", skip_reason: "Checked in Decible" });
  });

  it("refuses changes on an archived video", async () => {
    seed();
    db.rows("projects")[0]!.archived_at = new Date().toISOString();
    expect(await stepAction(P, 1, "done")).toEqual({ ok: false, error: "This video is archived. Restore it first." });
  });
});

describe("script tab", () => {
  it("saving a changed script after a voiceover exists re-opens steps 1–3", async () => {
    seed({ 1: "done", 2: "done", 3: "skipped" });
    db.rows("media_files").push({ id: "f1", project_id: P, kind: "voiceover", deleted_at: null, expires_at: new Date(Date.now() + 3600_000).toISOString() });
    role = "editor";
    const r = await saveScriptAction(P, "New line.");
    expect(r).toMatchObject({ ok: true, message: "The voiceover no longer matches these lines", data: { version: 2, reopened: true } });
    expect([stateOf(1), stateOf(2), stateOf(3)]).toEqual(["todo", "todo", "todo"]);
    expect(db.rows("projects")[0]).toMatchObject({ script_text: "New line.", script_version: 2 });
  });

  it("without a voiceover the steps stay as they are", async () => {
    seed({ 1: "done" });
    const r = await saveScriptAction(P, "New line.");
    expect(r).toMatchObject({ ok: true, message: "Script saved.", data: { reopened: false } });
    expect(stateOf(1)).toBe("done");
  });

  it("duplicate makes a fresh copy with 13 new steps", async () => {
    seed({ 1: "done" });
    const r = await duplicateProjectAction(P);
    expect(r.ok).toBe(true);
    const copy = db.rows("projects").find((p) => p.id !== P)!;
    expect(copy).toMatchObject({ title: "Copy of Every DEAD pager", start_mode: "script", script_text: "Old line.", planned_publish_at: null });
    expect(db.rows("project_steps").filter((s) => s.project_id === copy.id)).toHaveLength(13);
  });
});
