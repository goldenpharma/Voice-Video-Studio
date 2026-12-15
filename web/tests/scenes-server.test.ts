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
const { REAPPROVAL_MESSAGE } = await import("@/lib/scenes/summary");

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

describe("planning with Claude", () => {
  it("shows the cost first and waits for an accepted voiceover", async () => {
    seed(undefined, false);
    const v = await scenes.scenesView(P);
    expect(v?.ready).toEqual({ ok: false, reason: "Check the voiceover first." });
    expect(await scenes.startScenePlan(OWNER as never, P, { look: "doodle", characterStyle: "stick", musicOn: false, notes: "" })).toEqual({ ok: false, error: "Check the voiceover first." });
    db.rows("voiceovers")[0]!.accepted_at = "2026-12-09T00:00:00Z";
    const ready = await scenes.scenesView(P);
    expect(ready?.ready).toEqual({ ok: true });
    expect(ready?.costs.plan).toBeGreaterThan(0);
    expect(ready?.chapters.map((c) => c.title)).toEqual(["The launch", "The fall"]);
  });

  it("starts one Claude job on the claude meter with every chapter, and saves the plan once", async () => {
    seed();
    const jobId = await planned();
    expect(started[0]).toMatchObject({ type: "llm.scene_plan", spend: { meter: "claude", action: "scene_plan" } });
    expect((started[0]!.input.chapters as unknown[]).length).toBe(2);
    expect(started[0]!.input).toMatchObject({ look: "doodle", character_style: "stick", ai_clip_cap: 1, mode: "full" });
    expect(plan()).toMatchObject({ version: 1, status: "draft", job_id: null });
    expect(sceneRows().map((s) => [s.idx, s.kind])).toEqual([
      [1, "doodle"],
      [2, "photo_full"],
      [3, "doodle"],
      [4, "text_card"],
    ]);
    expect((plan().summary_lines as string[]).length).toBeLessThanOrEqual(10);
    expect(plan().summary_lines).toContain("1 scene uses real photos (1 still to find).");
    expect(await scenes.applyScenePlanJob(jobId)).toBe(false);
    expect(sceneRows()).toHaveLength(4);
  });

  it("blocks notes that hit a content rule but never people or animals", async () => {
    seed();
    const bad = await scenes.startScenePlan(OWNER as never, P, { look: "doodle", characterStyle: "stick", musicOn: false, notes: "Show a casino at night" });
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining("This mentions gambling") });
    expect(db.rows("scene_plans")).toHaveLength(0);
    expect(db.rows("content_check_events")[0]).toMatchObject({ matched: ["casino"] });
    const ok = await scenes.startScenePlan(OWNER as never, P, { look: "doodle", characterStyle: "round_head", musicOn: true, notes: "A man and his dog walk past the store" });
    expect(ok.ok).toBe(true);
    expect(db.rows("projects")[0]).toMatchObject({ character_style: "round_head", music_enabled: true });
  });

  it("plans one chapter again without touching the others", async () => {
    seed();
    await planned();
    const firstIds = sceneRows().slice(0, 2).map((s) => s.id);
    const r = await scenes.startScenePlan(OWNER as never, P, { look: "doodle", characterStyle: "stick", musicOn: false, notes: "", chapterNo: 2 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(started[1]!.input).toMatchObject({ mode: "chapter", chapter_no: 2 });
    expect((started[1]!.input.chapters as { no: number }[]).map((c) => c.no)).toEqual([2]);
    Object.assign(db.rows("jobs").find((j) => j.id === r.data.jobId)!, {
      status: "done",
      result: { scenes: [{ chapter_no: 2, t0: 8.98, t1: 20, sentence_from: 2, sentence_to: 3, kind: "timeline", description: "Dates", spec: { points: [{ date: "2003", text: "launch" }] }, needs: [] }] },
    });
    expect(await scenes.applyScenePlanJob(r.data.jobId)).toBe(true);
    expect(sceneRows().map((s) => s.kind)).toEqual(["doodle", "photo_full", "timeline"]);
    expect(sceneRows().slice(0, 2).map((s) => s.id)).toEqual(firstIds);
  });
});

describe("STOP 1 — only the owner approves", () => {
  it("refuses an editor's approve call, from the Scenes tab and from the task list", async () => {
    seed();
    await planned();
    expect(await scenes.approveScenePlan(EDITOR as never, P)).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    role = "editor";
    expect(await stepAction(P, 4, "approve")).toEqual({ ok: false, error: "Only the owner can approve this. Waiting for the owner." });
    expect(await scenes.askSceneChanges(EDITOR as never, P, "x")).toMatchObject({ ok: false });
    expect(db.rows("approvals")).toHaveLength(0);
    expect(step4().state).toBe("needs_owner");
  });

  it("the owner approves: STOP 1 saved with the summary lines, plan approved, step 4 done", async () => {
    seed();
    await planned();
    role = "owner";
    expect(await stepAction(P, 4, "approve")).toMatchObject({ ok: true, message: "Scene plan approved." });
    const a = db.rows("approvals")[0]!;
    expect(a).toMatchObject({ stop_no: 1, decision: "approved", decided_by: "m1" });
    expect((a.summary_lines as string[])[0]).toBe("4 scenes for 0:20 — about one every 5 seconds.");
    expect(plan()).toMatchObject({ status: "approved", approved_look: "doodle", approved_by: "m1" });
    expect(step4().state).toBe("done");
  });

  it("red checks block approving and sending; the reason names the scenes", async () => {
    seed();
    await planned();
    const s = sceneRows()[2]!;
    s.t0 = 10;
    sceneRows()[1]!.t1 = 10;
    const r = await scenes.approveScenePlan(OWNER as never, P);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Scene 3 does not start on a pause in the voice.") });
    expect(await scenes.sendScenePlan(EDITOR as never, P)).toMatchObject({ ok: false, error: expect.stringContaining("Fix these first") });
  });

  it("refuses a plan with more AI clips than the limit", async () => {
    seed();
    await planned();
    for (const k of [0, 1]) Object.assign(sceneRows()[k]!, { kind: "ai_clip", spec: { prompt: "slow pan across a city at dusk", seconds: 4 }, needs: ["ai"] });
    expect(await scenes.approveScenePlan(OWNER as never, P)).toMatchObject({ ok: false, error: expect.stringContaining("This plan has 2 AI clips; 1 is allowed per video.") });
  });

  it("an editor sends the plan to the owner (Needs you), the owner asks for changes", async () => {
    seed({ 1: "done", 2: "done", 3: "done", 4: "todo" });
    await planned();
    expect(await scenes.sendScenePlan(EDITOR as never, P)).toEqual({ ok: true, data: undefined, message: "Sent to the owner." });
    expect(plan().status).toBe("awaiting_owner");
    expect(step4().state).toBe("needs_owner");
    expect(db.rows("projects")[0]!.status).toBe("needs_approval");
    expect(await scenes.askSceneChanges(OWNER as never, P, "Use a chart in scene 3")).toMatchObject({ ok: true });
    expect(plan()).toMatchObject({ status: "changes_asked", changes_comment: "Use a chart in scene 3" });
    expect(step4()).toMatchObject({ state: "todo", summary: "Changes asked: Use a chart in scene 3" });
    expect(db.rows("approvals")[0]).toMatchObject({ stop_no: 1, decision: "changes", comment: "Use a chart in scene 3" });
  });
});

describe("re-approval after the owner said yes", () => {
  it("a small edit keeps the approval", async () => {
    seed();
    await planned();
    await scenes.approveScenePlan(OWNER as never, P);
    const s = sceneRows()[0]!;
    const r = await scenes.saveScene(EDITOR as never, P, s.id as string, { kind: "doodle", description: "Phone with a tag", spec: doodle("iDEN") });
    expect(r).toMatchObject({ ok: true, data: { reopened: false } });
    expect(plan().status).toBe("approved");
    expect(step4().state).toBe("done");
  });

  it("an edit that moves the numbers by more than 10% goes back to the owner", async () => {
    seed();
    await planned();
    await scenes.approveScenePlan(OWNER as never, P);
    const r = await scenes.splitSceneAt(EDITOR as never, P, sceneRows()[2]!.id as string);
    // The toast carries the reason.
    expect(r).toMatchObject({ ok: true, data: { reopened: true }, message: `${REAPPROVAL_MESSAGE}. The number of scenes changed from 4 to 5.` });
    expect(plan().status).toBe("awaiting_owner");
    expect(step4().state).toBe("needs_owner");
    expect(db.rows("project_activity").map((a) => a.text)).toContain(`${REAPPROVAL_MESSAGE}. The number of scenes changed from 4 to 5.`);
  });

  it("planning the whole video again (a new look) re-opens STOP 1", async () => {
    seed();
    await planned();
    await scenes.approveScenePlan(OWNER as never, P);
    const r = await scenes.startScenePlan(OWNER as never, P, { look: "maps", characterStyle: "none", musicOn: false, notes: "" });
    expect(r.ok).toBe(true);
    expect(plan()).toMatchObject({ version: 2, look: "maps", status: "planning" });
    expect(step4().state).toBe("todo");
  });
});

describe("editing scenes", () => {
  it("blocks a content rule in on-screen text; people and animals pass untouched", async () => {
    seed();
    await planned();
    const id = sceneRows()[0]!.id as string;
    expect(await scenes.saveScene(EDITOR as never, P, id, { kind: "doodle", description: "x", spec: doodle("Win at the casino") })).toMatchObject({ ok: false, error: expect.stringContaining("This mentions gambling") });
    expect(await scenes.saveScene(EDITOR as never, P, id, { kind: "ai_picture", description: "A man and his dog", spec: { style: "cinematic illustration", prompt: "a man and his dog at a bus stop" } })).toMatchObject({ ok: true });
    expect(sceneRows()[0]).toMatchObject({ kind: "ai_picture", prompt: "a man and his dog at a bus stop", needs: ["ai"] });
  });

  it("an AI prompt naming a real phone is saved but blocks approval until switched to a photo", async () => {
    seed();
    await planned();
    const id = sceneRows()[0]!.id as string;
    expect(await scenes.saveScene(EDITOR as never, P, id, { kind: "ai_picture", description: "Phone", spec: { prompt: "an iPhone 4 on a desk" } })).toMatchObject({ ok: true });
    const v = await scenes.scenesView(P);
    expect(v?.checks.find((c) => c.id === "content")).toMatchObject({ level: "red", scenes: [1] });
    expect(await scenes.approveScenePlan(OWNER as never, P)).toMatchObject({ ok: false, error: expect.stringContaining("asks AI for a real product") });
    expect(await scenes.switchToPhoto(EDITOR as never, P, id)).toMatchObject({ ok: true });
    expect(sceneRows()[0]).toMatchObject({ kind: "photo_full", spec: { photo_query: "an iPhone 4 on a desk", move: "push_in" }, prompt: null, needs: ["photo"] });
  });

  it("A4: switches a photo scene with no photo to a drawn text card with its photo words, and drops its photo slots", async () => {
    seed();
    await planned();
    const id = sceneRows()[0]!.id as string;
    expect(await scenes.switchToPhoto(EDITOR as never, P, id)).toMatchObject({ ok: true });
    await scenes.saveScene(EDITOR as never, P, id, { kind: "photo_full", description: "Nextel", spec: { photo_query: "Nextel i1000plus phone", move: "push_in" } });
    db.rows("scene_assets").push({ scene_id: id, slot: "main", project_id: P, asset_id: null, state: "owner_needed", created_by: "m1" });
    const r = await scenes.switchToDrawn(OWNER as never, P, id);
    expect(r).toMatchObject({ ok: true, data: { kind: "text_card" } });
    expect(sceneRows()[0]).toMatchObject({ kind: "text_card", spec: { text: [{ text: "Nextel i1000plus phone", role: "big" }] }, prompt: null });
    expect(sceneRows()[0]!.needs).not.toContain("photo");
    expect(db.rows("scene_assets").filter((x) => x.scene_id === id)).toEqual([]);
  });

  it("refuses a kind the look cannot show and details that do not fit", async () => {
    seed();
    await planned();
    const id = sceneRows()[0]!.id as string;
    expect(await scenes.saveScene(EDITOR as never, P, id, { kind: "map_route", description: "", spec: {} })).toEqual({ ok: false, error: "Pick a kind this look can show." });
    expect(await scenes.saveScene(EDITOR as never, P, id, { kind: "photo_full", description: "", spec: {} })).toMatchObject({ ok: false, error: expect.stringContaining("not filled in right") });
  });

  it("splits at a pause, merges back, and adds a scene by hand at a pause", async () => {
    seed();
    await planned();
    const third = sceneRows()[2]!;
    expect(await scenes.splitSceneAt(EDITOR as never, P, third.id as string)).toMatchObject({ ok: true });
    expect(sceneRows().map((s) => [s.t0, s.t1])).toEqual([
      [0, 3.98],
      [3.98, 8.98],
      [8.98, 12.48],
      [12.48, 14.98],
      [14.98, 20],
    ]);
    expect(await scenes.splitSceneAt(EDITOR as never, P, sceneRows()[0]!.id as string)).toEqual({ ok: false, error: "There is no pause inside this scene to cut at." });
    expect(await scenes.mergeSceneWithNext(EDITOR as never, P, sceneRows()[2]!.id as string)).toMatchObject({ ok: true });
    expect(sceneRows()).toHaveLength(4);
    expect(sceneRows()[2]!.id).toBe(third.id);
    expect(await scenes.addSceneByHand(EDITOR as never, P, 12.3)).toMatchObject({ ok: true, message: "New scene added at 12.48 s." });
    expect(sceneRows()[3]).toMatchObject({ t0: 12.48, kind: "text_card", description: "Added by hand — choose what to show." });
    expect(await scenes.mergeSceneWithNext(EDITOR as never, P, sceneRows()[4]!.id as string)).toEqual({ ok: false, error: "This is the last scene. There is nothing after it to merge with." });
  });

  it("starts a plan by hand without Claude: one text scene per sentence", async () => {
    seed();
    expect(await scenes.addSceneByHand(EDITOR as never, P, null, { look: "cards" })).toMatchObject({ ok: true });
    expect(plan()).toMatchObject({ status: "draft", look: "cards" });
    expect(sceneRows().map((s) => [s.t0, s.kind])).toEqual([
      [0, "title"],
      [4, "title"],
      [9, "title"],
      [15, "title"],
    ]);
    expect(await scenes.sendScenePlan(EDITOR as never, P)).toMatchObject({ ok: true });
  });
});

describe("ask Claude to redo one scene", () => {
  it("costs money on the claude meter and saves the answer only if the scene was not changed meanwhile", async () => {
    seed();
    await planned();
    const s = sceneRows()[2]!;
    const r = await scenes.startSceneRedo(EDITOR as never, P, s.id as string, "Show it as a chart");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(started[1]).toMatchObject({ type: "llm.scene_redo", spend: { meter: "claude" }, input: { hint: "Show it as a chart", words: "Then the network closed.", spec_hash: s.spec_hash } });
    Object.assign(db.rows("jobs").find((j) => j.id === r.data.jobId)!, { status: "done", result: { kind: "doodle", description: "Bars falling", spec: { layout: "big_number", items: [{ type: "bars", name: "bars", slot: 0 }] }, needs: [] } });
    expect(await scenes.applySceneRedoJob(r.data.jobId)).toBe(true);
    expect(sceneRows()[2]).toMatchObject({ description: "Bars falling" });
    expect(await scenes.applySceneRedoJob(r.data.jobId)).toBe(false);

    const again = await scenes.startSceneRedo(EDITOR as never, P, s.id as string, "");
    if (!again.ok) throw new Error(again.error);
    await scenes.saveScene(EDITOR as never, P, s.id as string, { kind: "text_card", description: "Typed by hand", spec: { text: [{ text: "closed", role: "big" }] } });
    Object.assign(db.rows("jobs").find((j) => j.id === again.data.jobId)!, { status: "done", result: { kind: "doodle", description: "Other", spec: doodle("x"), needs: [] } });
    expect(await scenes.applySceneRedoJob(again.data.jobId)).toBe(false);
    expect(sceneRows()[2]).toMatchObject({ description: "Typed by hand" });
  });

  it("refuses a hint that hits a content rule", async () => {
    seed();
    await planned();
    expect(await scenes.startSceneRedo(EDITOR as never, P, sceneRows()[0]!.id as string, "make it about wine")).toMatchObject({ ok: false, error: expect.stringContaining("alcohol") });
  });
});
