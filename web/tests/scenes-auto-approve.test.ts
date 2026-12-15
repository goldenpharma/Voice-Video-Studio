import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps, type StepState } from "@/lib/steps-core";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

let db: FakeDb;
let role: "owner" | "editor" = "owner";
let jobSeq = 0;
const started: { type: string; input: Record<string, unknown>; spend: unknown }[] = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/research", () => ({ claudeConnected: async () => true, onProjectScriptSaved: async () => undefined }));
vi.mock("@/lib/claude-money", () => {
  const prices = { model: "m", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 };
  return {
    claudeMeter: async () => ({ level: "ok", line: null, percent: 0, spentInr: 0, capInr: 9500, pill: "", confirmOverInr: 50, prices }),
    quoteClaude: async (action: string) => ({ ok: true, usd: 0.3, inr: 28.5, line: "About ₹28.50 from your Claude credit", spend: { meter: "claude", provider: "anthropic", action, amountInr: 28.5, amountUsd: 0.3 }, prices }),
  };
});
vi.mock("@/lib/channels", () => ({
  getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", words_per_minute: 179, title_must_include: [], brand_terms: ["iDEN"], script_rules: "" }),
  listChannels: async () => [],
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; spend: unknown; projectId: string }) => {
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, spend: req.spend });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", input: req.input, result: null, percent: 0, title: "t", created_at: "", attempt: 1 });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));
vi.mock("@/lib/auth", () => ({
  requireMember: vi.fn(async () => (role === "owner" ? OWNER : EDITOR)),
}));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as const;

const scenes = await import("@/lib/scenes");
const { stepAction } = await import("@/app/(app)/projects/actions");
const { sceneDeps } = await import("@/lib/auto/stages/wiring");
const { judgeScenePlan } = await import("@/lib/auto/scene-check-core");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";

function sentence(i: number, t0: number, t1: number, text: string) {
  return { i, para: 0, chapter_no: null, text, t0, t1, matched: true };
}

function seed(states: Partial<Record<number, StepState>> = { 1: "done", 2: "done", 3: "done", 4: "needs_owner" }, accepted = true) {
  db.rows("projects").push({
    id: P,
    channel_id: "c1",
    title: "Dead phones",
    start_mode: "voiceover",
    look: "doodle",
    script_text: "The Nextel phone used iDEN. It sold badly in its first year. Then the network closed. The end came fast.",
    script_version: 2,
    archived_at: null,
    status: "draft",
    current_step: 4,
    planned_publish_at: null,
    music_enabled: false,
    character_style: "stick",
  });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: states[s.step_no] ?? "todo" });
  db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: accepted ? "2026-12-09T00:00:00Z" : null, job_id: null, created_at: "2026-12-09T00:00:00Z" });
  db.rows("alignments").push({
    id: "a1",
    project_id: P,
    voiceover_id: VO,
    script_version: 2,
    sentences: [sentence(0, 0, 3.8, "The Nextel phone used iDEN."), sentence(1, 4, 8.7, "It sold badly in its first year."), sentence(2, 9, 14.8, "Then the network closed."), sentence(3, 15, 19.8, "The end came fast.")],
    match_percent: 95,
    unmatched_runs: [],
    overrides: {},
    pauses: [
      [3.8, 4.1],
      [8.7, 9.1],
      [12, 12.6],
      [14.8, 15.1],
    ],
    duration_seconds: 20,
    srt: "",
    created_at: "2026-12-09T00:00:00Z",
  });
  db.rows("chapters").push({ id: "c-1", project_id: P, no: 1, title: "The launch", sentence_index: 0, t0: 0, source: "heading" });
  db.rows("chapters").push({ id: "c-2", project_id: P, no: 2, title: "The fall", sentence_index: 2, t0: 9, source: "heading" });
}

const doodle = (text: string) => ({ layout: "single", items: [{ type: "sprite", name: "phone", slot: 0 }], text: [{ text, role: "big" }] });

/** A finished planning job whose answer covers the whole voiceover with cuts on pauses. */
function claudeAnswer(extra: Record<string, unknown>[] = []) {
  return [
    { chapter_no: 1, t0: 0, t1: 3.98, sentence_from: 0, sentence_to: 0, kind: "doodle", description: "Phone with iDEN label", spec: doodle("iDEN"), needs: [] },
    { chapter_no: 1, t0: 3.98, t1: 8.98, sentence_from: 1, sentence_to: 1, kind: "photo_full", description: "Real Nextel photo", spec: { photo_query: "Nextel phone 2003" }, needs: ["photo"] },
    { chapter_no: 2, t0: 8.98, t1: 14.98, sentence_from: 2, sentence_to: 2, kind: "doodle", description: "Network tower falls", spec: doodle("network closed"), needs: [] },
    { chapter_no: 2, t0: 14.98, t1: 20, sentence_from: 3, sentence_to: 3, kind: "text_card", description: "The end", spec: { text: [{ text: "The end", role: "big" }] }, needs: [] },
    ...extra,
  ];
}

async function planned(): Promise<string> {
  role = "editor";
  const r = await scenes.startScenePlan(EDITOR as never, P, { look: "doodle", characterStyle: "stick", musicOn: false, notes: "Use real photos for every phone" });
  if (!r.ok) throw new Error(r.error);
  const job = db.rows("jobs").find((j) => j.id === r.data.jobId)!;
  Object.assign(job, { status: "done", result: { scenes: claudeAnswer() } });
  expect(await scenes.applyScenePlanJob(r.data.jobId)).toBe(true);
  return r.data.jobId;
}

const plan = () => db.rows("scene_plans").sort((a, b) => Number(b.version) - Number(a.version))[0]!;
const step4 = () => db.rows("project_steps").find((s) => s.step_no === 4)!;
const sceneRows = () => db.rows("scenes").sort((a, b) => Number(a.idx) - Number(b.idx));


beforeEach(() => {
  db = new FakeDb();
  started.length = 0;
  role = "owner";
});

// Phase A3: STOP 1 in an automatic video is passed by the automatic scene check for the owner who started the run
// (owner rule G5). Manual videos keep the owner's STOP 1 exactly as before.

const SUMMARY = "4 scenes cover every sentence in order, every cut on a pause, longest scene 6.0 s, 3 chapters, content check clear";
const runCtx = {
  runId: "r1",
  projectId: P,
  prompt: "Dead phones",
  options: { channel_id: "c1", target_minutes: 1, voice_id: null, look: "doodle", music_on: false },
  attempt: 1,
  jobId: null,
  detail: {},
  lastFailure: null,
  actor: { id: "m1", name: "Sidfiy" },
};

function members() {
  db.rows("members").push({ ...OWNER, created_at: "2026-12-09T00:00:00Z" });
  db.rows("members").push({ ...EDITOR, created_at: "2026-12-09T00:00:00Z" });
}

describe("automatic STOP 1 (Phase A3)", () => {
  it("records the approval as 'Passed the automatic check' for the owner who started the run; step 4 done", async () => {
    seed({ 1: "skipped", 2: "done", 3: "done", 4: "todo" });
    await planned();
    const r = await scenes.approveScenePlan(OWNER as never, P, { summary: SUMMARY });
    expect(r).toEqual({ ok: true, data: undefined, message: "Scene plan approved. Passed the automatic check." });
    const a = db.rows("approvals")[0]!;
    expect(a).toMatchObject({ stop_no: 1, decision: "approved", decided_by: "m1", comment: `${SUMMARY}. Passed the automatic check` });
    expect((a.summary_lines as string[])[0]).toBe("4 scenes for 0:20 — about one every 5 seconds.");
    expect(plan()).toMatchObject({ status: "approved", approved_by: "m1", approved_look: "doodle" });
    expect(step4().state).toBe("done");
    expect(String(step4().summary)).toMatch(/^Passed the automatic check \(automatic video started by Sidfiy\)\.\n4 scenes for 0:20/);
    expect(db.rows("project_activity").map((x) => x.text)).toContain(`Sidfiy's automatic video: the scene plan passed the automatic check (${SUMMARY}).`);
  });

  it("is still owner-only and still blocked by red checks", async () => {
    seed();
    await planned();
    expect(await scenes.approveScenePlan(EDITOR as never, P, { summary: SUMMARY })).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    const first = sceneRows()[0]!;
    first.kind = "ai_picture";
    first.spec = { prompt: "A Nextel phone on a desk" };
    first.prompt = "A Nextel phone on a desk";
    const r = await scenes.approveScenePlan(OWNER as never, P, { summary: SUMMARY });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Scene 1 asks AI for a real product") });
    expect(db.rows("approvals")).toHaveLength(0);
  });

  it("manual approval is unchanged: owner-only, 'Approved by', no automatic note", async () => {
    seed();
    await planned();
    expect(await scenes.approveScenePlan(EDITOR as never, P)).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    role = "editor";
    expect(await stepAction(P, 4, "approve")).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    role = "owner";
    expect(await scenes.approveScenePlan(OWNER as never, P)).toEqual({ ok: true, data: undefined, message: "Scene plan approved." });
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 1, decision: "approved", decided_by: "m1", comment: null });
    expect(String(step4().summary)).toMatch(/^Approved by Sidfiy\.\n/);
    expect(String(step4().summary)).not.toContain("automatic");
  });

  it("a re-plan's hint reaches Claude with the team's notes but is never saved as the plan's notes", async () => {
    seed();
    const hint = "The last scene plan did not pass the automatic check. Fix these this time:\n- Chapter 3 has no scenes.";
    const r = await scenes.startScenePlan(OWNER as never, P, { look: "doodle", characterStyle: "stick", musicOn: false, notes: "Use real photos", hint });
    expect(r.ok).toBe(true);
    expect(started[0]!.input.notes).toBe(`Use real photos\n\n${hint}`);
    expect(plan().notes).toBe("Use real photos");
    // With no notes, the hint alone.
    db.rows("jobs")[0]!.status = "done";
    await scenes.startScenePlan(OWNER as never, P, { look: "doodle", characterStyle: "stick", musicOn: false, notes: "", hint });
    expect(started[1]!.input.notes).toBe(hint);
  });
});

describe("scene stage wiring (Phase A3)", () => {
  it("plans with the run's look, the video's character style and music off, for the owner who started the run", async () => {
    seed({ 1: "skipped", 2: "done", 3: "done", 4: "todo" });
    members();
    db.rows("projects")[0]!.character_style = "round_head";
    const r = await sceneDeps.startPlan(runCtx, "Fix these");
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ type: "llm.scene_plan", spend: { meter: "claude" } });
    expect(started[0]!.input).toMatchObject({ look: "doodle", character_style: "round_head", music_on: false, notes: "Fix these", mode: "full" });
    expect(plan()).toMatchObject({ created_by: "m1", music_on: false, notes: "" });
  });

  it("refuses when the owner who started the run is no longer a member", async () => {
    seed();
    expect(await sceneDeps.startPlan(runCtx, null)).toEqual({ ok: false, error: "The owner who started this run is no longer a member" });
  });

  it("gives the check the plan's scenes, sentences, pauses and chapters; waits while Claude plans", async () => {
    seed({ 1: "skipped", 2: "done", 3: "done", 4: "todo" });
    members();
    const r = await sceneDeps.startPlan(runCtx, null);
    if (!r.ok) throw new Error(r.error);
    expect(await sceneDeps.planFacts(P)).toEqual({ state: "waiting" });
    Object.assign(db.rows("jobs").find((j) => j.id === r.jobId)!, { status: "done", result: { scenes: claudeAnswer() } });
    await sceneDeps.applyPlan(r.jobId);
    await sceneDeps.applyPlan(r.jobId); // a second time does nothing
    expect(sceneRows()).toHaveLength(4);
    const f = await sceneDeps.planFacts(P);
    if (f.state !== "ready") throw new Error("not ready");
    expect(f.facts).toMatchObject({ look: "doodle", duration: 20, aiClipCap: 1 });
    expect(f.facts.scenes.map((s) => [s.idx, s.sentence_from, s.sentence_to])).toEqual([
      [1, 0, 0],
      [2, 1, 1],
      [3, 2, 2],
      [4, 3, 3],
    ]);
    expect(f.facts.sentences).toHaveLength(4);
    expect(f.facts.pauses).toHaveLength(4);
    expect(f.facts.chapters.map((c) => c.title)).toEqual(["The launch", "The fall"]);
    // This test video has only 2 chapters, so the automatic check says so (rule 12 needs 3).
    const v = judgeScenePlan(f.facts);
    expect(v).toEqual({ pass: false, problems: ["The video has 2 chapters; it needs at least 3"] });
  });

  it("approves through approveScenePlan as the automatic check", async () => {
    seed({ 1: "skipped", 2: "done", 3: "done", 4: "todo" });
    members();
    await planned();
    expect(await sceneDeps.approve(runCtx, SUMMARY)).toEqual({ ok: true });
    expect(db.rows("approvals")[0]).toMatchObject({ decided_by: "m1", comment: `${SUMMARY}. Passed the automatic check` });
    expect(step4().state).toBe("done");
  });
});
