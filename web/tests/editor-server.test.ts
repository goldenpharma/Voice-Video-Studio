import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { omit, stableJson } from "@/lib/editor-core";

// Phase 12 task 3 — applyEdit on the server: kept in scene_revisions, undo/redo survive a reload, the Phase 7 checks
// refuse rule breaks, the 10% rule re-opens the owner's stop, and a later edit is never undone over.

let db: FakeDb;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/research", () => ({ claudeConnected: async () => true, onProjectScriptSaved: async () => undefined }));
vi.mock("@/lib/secrets", () => ({ secretStatus: async () => [] }));
vi.mock("@/lib/channels", () => ({
  getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", words_per_minute: 179, title_must_include: [], brand_terms: ["iDEN"], script_rules: "", min_length_seconds: 0 }),
  listChannels: async () => [],
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async () => ({ ok: true, jobId: "j", sent: true })),
  loadJob: vi.fn(async () => null),
}));

const ME = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as never;
const editor = await import("@/lib/editor");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const PLAN = "33333333-3333-4333-8333-333333333333";
const S = (k: number) => `5555555${k}-0000-4000-8000-000000000000`;

function seed() {
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", script_text: "The Nextel phone used iDEN. It sold badly in its first year. Then the network closed. The end came fast.", archived_at: null, status: "working", current_step: 6, music_enabled: false, sfx_enabled: true, sfx_level_db: -20, music_under_voice_db: -20, music_fade_in: 2, music_fade_out: 3, music_loop: true, character_style: "stick" });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: s.step_no <= 5 ? "done" : "todo" });
  db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: "2026-12-09T00:00:00Z", created_at: "2026-12-09T00:00:00Z" });
  const sentence = (i: number, t0: number, t1: number, text: string, words: [string, number, number][] = []) => ({ i, para: 0, chapter_no: null, text, t0, t1, matched: true, words });
  db.rows("alignments").push({
    id: "a1",
    project_id: P,
    voiceover_id: VO,
    script_version: 1,
    sentences: [
      sentence(0, 0, 3.8, "The Nextel phone used iDEN.", [
        ["The", 0, 0.3],
        ["Nextle", 0.3, 0.9],
      ]),
      sentence(1, 4, 8.7, "It sold badly in its first year."),
      sentence(2, 9, 14.8, "Then the network closed."),
      sentence(3, 15, 19.8, "The end came fast."),
    ],
    overrides: {},
    pauses: [
      [3.8, 4.1],
      [8.7, 9.1],
      [12, 12.6],
      [14.8, 15.1],
    ],
    duration_seconds: 20,
    created_at: "2026-12-09T00:00:00Z",
  });
  const counts = { scenes: 4 };
  db.rows("scene_plans").push({ id: PLAN, project_id: P, version: 1, look: "doodle", character_style: "stick", status: "approved", summary_lines: [], counts, approved_counts: null, approved_look: "doodle", notes: "", music_on: false, job_id: null, approved_scenes: [{ id: S(1), kind: "photo_full", spec: { photo_query: "Nextel phone 2003" }, description: "Real Nextel photo", prompt: null }], created_at: "2026-12-09T00:00:00Z", updated_at: "" });
  const rows = [
    { t0: 0, t1: 3.98, kind: "doodle", spec: { layout: "single", items: [{ type: "text", text: "iDEN" }] }, description: "Phone" },
    { t0: 3.98, t1: 8.98, kind: "photo_full", spec: { photo_query: "Nextel phone 2003" }, description: "Real Nextel photo" },
    { t0: 8.98, t1: 14.98, kind: "text_card", spec: { text: [{ text: "Closed", role: "big" }] }, description: "Closed" },
    { t0: 14.98, t1: 20, kind: "text_card", spec: { text: [{ text: "The end", role: "big" }] }, description: "End" },
  ];
  rows.forEach((r, k) => db.rows("scenes").push({ id: S(k), project_id: P, plan_id: PLAN, idx: k + 1, chapter_no: 1, sentence_from: k, sentence_to: k, needs: [], asset_ids: [], prompt: null, style_slug: null, spec_hash: `h${k}`, thumb_path: `projects/${P}/scene_thumb/${k}.jpg`, updated_at: "", ...r }));
}

const specOf = (k: number) => scenes()[k]!.spec as Record<string, unknown>;
const scenes = () => db.rows("scenes").sort((a, b) => Number(a.idx) - Number(b.idx));
const snapshot = () => stableJson(scenes().map((s) => omit(s, ["updated_at", "updated_by", "spec_hash", "created_at"])));

beforeEach(() => {
  db = new FakeDb();
  seed();
});

async function ok(cmd: Parameters<typeof editor.applyEdit>[2]) {
  const r = await editor.applyEdit(ME, P, cmd);
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("applyEdit — the history", () => {
  it("a text change is saved, undone and redone from the database (survives a reload)", async () => {
    const start = snapshot();
    const r = await ok({ op: "scene", sceneId: S(3), kind: "text_card", description: "End", spec: { text: [{ text: "Gone", role: "big" }] } });
    expect(r.message).toBe("Changed scene 4.");
    expect(r.data.history).toEqual({ canUndo: true, canRedo: false, undoLabel: "Changed scene 4", redoLabel: null });
    const changed = snapshot();
    expect(scenes()[3]!.spec).toEqual({ text: [{ text: "Gone", role: "big" }] });
    expect(scenes()[3]!.thumb_path).toBe(`projects/${P}/scene_thumb/3.jpg`);
    expect(db.rows("scene_revisions")).toHaveLength(1);

    // "Reload": nothing kept in memory — undo works from the stored revision.
    const u = await ok({ op: "undo" });
    expect(u.message).toBe("Undone: Changed scene 4.");
    expect(snapshot()).toBe(start);
    expect((await editor.historyOf(P)).canRedo).toBe(true);
    await ok({ op: "redo" });
    expect(snapshot()).toBe(changed);
  });

  it("split, merge and a cut move round-trip through the database with the same ids", async () => {
    const start = snapshot();
    await ok({ op: "split", sceneId: S(2), at: 12.2 });
    expect(scenes().map((s) => s.t0)).toEqual([0, 3.98, 8.98, 12.48, 14.98]);
    const split = snapshot();
    const newId = scenes()[3]!.id;
    await ok({ op: "undo" });
    expect(snapshot()).toBe(start);
    await ok({ op: "redo" });
    expect(scenes()[3]!.id).toBe(newId);
    expect(snapshot()).toBe(split);

    await ok({ op: "merge", sceneId: S(0) });
    await ok({ op: "move_cut", sceneId: S(0), to: 4.0 });
    expect(scenes().map((s) => s.t1)).toEqual([3.98, 12.48, 14.98, 20]);
    await ok({ op: "undo" });
    await ok({ op: "undo" });
    expect(snapshot()).toBe(split);
    await ok({ op: "undo" });
    expect(snapshot()).toBe(start);
  });

  it("caption word fixes, sound effects and music settings undo and redo", async () => {
    await ok({ op: "caption", wordIndex: 1, text: "Nextel", newCue: false });
    expect(db.rows("caption_overrides")).toMatchObject([{ project_id: P, word_index: 1, word: "Nextle", text: "Nextel", new_cue: false }]);
    await ok({ op: "sfx_add", sceneId: S(0), name: "whoosh", at: 1 });
    expect(specOf(0).sfx).toEqual([{ name: "whoosh", at: 1 }]);
    await ok({ op: "sound", sound: { musicEnabled: true, musicUnderDb: -22 } });
    expect(db.rows("projects")[0]).toMatchObject({ music_enabled: true, music_under_voice_db: -22 });

    await ok({ op: "undo" });
    expect(db.rows("projects")[0]).toMatchObject({ music_enabled: false, music_under_voice_db: -20 });
    await ok({ op: "undo" });
    expect(specOf(0).sfx).toBeUndefined();
    await ok({ op: "undo" });
    expect(db.rows("caption_overrides")).toHaveLength(0);
    expect(await editor.applyEdit(ME, P, { op: "undo" })).toEqual({ ok: false, error: "There is nothing to undo." });
    await ok({ op: "redo" });
    await ok({ op: "redo" });
    await ok({ op: "redo" });
    expect(db.rows("caption_overrides")).toHaveLength(1);
    expect(specOf(0).sfx).toEqual([{ name: "whoosh", at: 1 }]);
    expect(db.rows("projects")[0]).toMatchObject({ music_enabled: true, music_under_voice_db: -22 });
  });

  it("a new edit ends the redo branch; only the last 200 steps are kept", async () => {
    await ok({ op: "sfx_add", sceneId: S(0), name: "pop", at: 0 });
    await ok({ op: "undo" });
    await ok({ op: "sfx_add", sceneId: S(0), name: "ding", at: 0 });
    expect((await editor.historyOf(P)).canRedo).toBe(false);
    expect(db.rows("scene_revisions").map((r) => r.label)).toEqual(["Added a sound effect to scene 1"]);
    for (let k = 0; k < 201; k++) db.rows("scene_revisions").push({ id: `r${k}`, project_id: P, seq: k + 2, patch: {}, inverse: {}, label: "x", undone: false, created_at: "" });
    await ok({ op: "sfx_remove", sceneId: S(0), index: 0 });
    const seqs = db.rows("scene_revisions").map((r) => Number(r.seq));
    expect(seqs.length).toBe(200);
    expect(Math.min(...seqs)).toBe(4); // seq 203 is the newest
  });

  it("undo and redo go through the same rule checks as a fresh edit", async () => {
    await ok({ op: "scene", sceneId: S(3), kind: "text_card", description: "End", spec: { text: [{ text: "Gone", role: "big" }] } });
    // A stored step that would bring back an overlap (scene 4 starting inside scene 3) is refused, not written.
    const rev = db.rows("scene_revisions")[0]!;
    const inv = rev.inverse as { scenes: { set: { t0: number }[] } };
    inv.scenes.set[0]!.t0 = 10;
    const before = snapshot();
    const r = await editor.applyEdit(ME, P, { op: "undo" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/^Cannot undo “Changed scene 4”: it would break a rule: /);
    expect(snapshot()).toBe(before);
    expect(db.rows("scene_revisions")[0]!.undone).toBe(false);
  });

  it("undo does not overwrite a later change made by someone else", async () => {
    await ok({ op: "scene", sceneId: S(3), kind: "text_card", description: "End", spec: { text: [{ text: "Gone", role: "big" }] } });
    db.rows("scenes").find((s) => s.id === S(3))!.spec = { text: [{ text: "Someone else", role: "big" }] };
    const r = await editor.applyEdit(ME, P, { op: "undo" });
    expect(r).toEqual({ ok: false, error: "“Changed scene 4” was changed again later, so it cannot be undone any more." });
  });
});

describe("applyEdit — the Phase 7 rules", () => {
  it("a cut dragged off a pause is refused and nothing is saved", async () => {
    const start = snapshot();
    expect(await editor.applyEdit(ME, P, { op: "move_cut", sceneId: S(1), to: 10.5 })).toEqual({ ok: false, error: "A cut can only go on a pause in the voice. Drop it on a shaded pause." });
    expect(snapshot()).toBe(start);
    expect(db.rows("scene_revisions")).toHaveLength(0);
  });

  it("a still longer than 12 seconds is refused (rule 17)", async () => {
    await ok({ op: "merge", sceneId: S(1) });
    const r = await editor.applyEdit(ME, P, { op: "merge", sceneId: S(1) });
    expect(r).toEqual({ ok: false, error: "That change would break a rule: Scene 2 is longer than 12 seconds. Split it." });
  });

  it("more AI clips than allowed per video is refused (rule 5)", async () => {
    await ok({ op: "visual", sceneId: S(0), choice: "ai_clip" });
    const r = await editor.applyEdit(ME, P, { op: "visual", sceneId: S(3), choice: "ai_clip" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^That change would break a rule: This plan has 2 AI clips; 1 is allowed per video\.$/);
  });

  it("a scene that does not fit its kind is refused", async () => {
    const r = await editor.applyEdit(ME, P, { op: "scene", sceneId: S(1), kind: "photo_full", description: "x", spec: { photo_query: "" } });
    expect(r.ok).toBe(false);
  });

  it("a real product in an AI prompt is saved but warned about (rule 2)", async () => {
    const r = await ok({ op: "scene", sceneId: S(0), kind: "ai_picture", description: "Phone", spec: { prompt: "A Motorola iDEN phone on a desk" } });
    expect(r.message).toContain("Switch it to a real photo");
  });

  it("reset puts back the approved version, timing kept", async () => {
    await ok({ op: "visual", sceneId: S(1), choice: "text" });
    expect(scenes()[1]!.kind).toBe("text_card");
    await ok({ op: "reset", sceneId: S(1) });
    expect(scenes()[1]).toMatchObject({ kind: "photo_full", spec: { photo_query: "Nextel phone 2003" }, t0: 3.98, t1: 8.98 });
    expect(await editor.applyEdit(ME, P, { op: "reset", sceneId: S(3) })).toEqual({ ok: false, error: "This scene was made after the plan was approved, so there is no approved version to go back to." });
  });
});

describe("Phase 12 task 8 — notes on scenes", () => {
  it("adds a note to a scene, resolves and re-opens it, and counts the open ones per project", async () => {
    seed();
    db.rows("members").push({ id: "m2", display_name: "Faizan", email: "e@x.com" });
    expect(await editor.addNote(ME, P, S(1), "   ")).toEqual({ ok: false, error: "Write the note first." });
    expect(await editor.addNote(ME, P, "99999999-0000-4000-8000-000000000000", "Hi")).toEqual({ ok: false, error: "That scene is not here." });
    const a = await editor.addNote(ME, P, S(1), "Use the red phone here");
    expect(a.ok).toBe(true);
    const b = await editor.addNote(ME, P, null, "Whole video: slower start");
    if (!b.ok || !b.data) throw new Error("note not added");
    expect(b.data).toHaveLength(2);
    const onScene = b.data.find((n) => n.sceneId === S(1))!;
    expect(onScene).toMatchObject({ text: "Use the red phone here", resolved: false, by: "Faizan", sceneIdx: 2 });
    expect((await editor.unresolvedNoteCounts([P])).get(P)).toBe(2);
    const r = await editor.resolveNote(ME, P, onScene.id, true);
    expect(r.ok && r.data!.find((n) => n.id === onScene.id)).toMatchObject({ resolved: true, resolvedBy: "Faizan" });
    expect((await editor.unresolvedNoteCounts([P])).get(P)).toBe(1);
    await editor.resolveNote(ME, P, onScene.id, false);
    expect((await editor.unresolvedNoteCounts([P])).get(P)).toBe(2);
    expect(await editor.resolveNote(ME, "11111111-1111-4111-8111-000000000000", onScene.id, true)).toEqual({ ok: false, error: "That note is not here." });
  });
});
