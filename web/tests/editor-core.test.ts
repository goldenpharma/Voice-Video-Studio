import { describe, expect, it } from "vitest";
import {
  applyPatch,
  buildPatch,
  changedScenes,
  editorStatus,
  fixedWords,
  invertPatch,
  pictureHash,
  rebuildMode,
  showsPatch,
  snapCut,
  soundHash,
  stableJson,
  type EditOp,
  type EditState,
  type OpContext,
  type SceneData,
} from "@/lib/editor-core";
import { DEFAULT_SOUND } from "@/lib/render-core";

// Phase 12 task 3 — every editor command as a patch with its inverse: do → undo → redo gives the same data back.

const PAUSES: [number, number][] = [
  [3.8, 4.1],
  [8.7, 9.1],
  [12, 12.6],
  [14.8, 15.1],
];
const SENTENCES = [
  { i: 0, text: "The Nextel phone used iDEN.", t0: 0, t1: 3.8 },
  { i: 1, text: "It sold badly in its first year.", t0: 4, t1: 8.7 },
  { i: 2, text: "Then the network closed.", t0: 9, t1: 14.8 },
  { i: 3, text: "The end came fast.", t0: 15, t1: 19.8 },
];
const WORDS = [
  { w: "The", s: 0, e: 0.3 },
  { w: "Nextle", s: 0.3, e: 0.9 },
  { w: "phone", s: 0.9, e: 1.3 },
];

function scene(id: string, idx: number, t0: number, t1: number, kind: string, spec: Record<string, unknown>, from: number, to: number): SceneData {
  return { id, idx, chapter_no: 1, t0, t1, sentence_from: from, sentence_to: to, kind, description: `Scene ${idx}`, spec, needs: [], prompt: null, asset_ids: [], style_slug: null };
}

function start(): EditState {
  return {
    scenes: [
      scene("s1", 1, 0, 3.98, "doodle", { layout: "single", items: [{ type: "text", text: "iDEN" }] }, 0, 0),
      scene("s2", 2, 3.98, 8.98, "photo_full", { photo_query: "Nextel phone" }, 1, 1),
      scene("s3", 3, 8.98, 14.98, "text_card", { text: [{ text: "Closed", role: "big" }], sfx: [{ name: "pop", at: 0.5 }] }, 2, 2),
      scene("s4", 4, 14.98, 20, "text_card", { text: [{ text: "The end", role: "big" }] }, 3, 3),
    ],
    captions: {},
    sound: { ...DEFAULT_SOUND },
  };
}

let seq = 0;
const ctx = (approved: OpContext["approved"] = []): OpContext => ({ look: "doodle", pauses: PAUSES, sentences: SENTENCES, words: WORDS, approved, newId: () => `new-${++seq}` });

/** Runs a command, then undo, then redo, and checks each state. */
function roundTrip(op: EditOp, c = ctx()) {
  const before = start();
  const built = buildPatch(before, op, c);
  if (!built.ok) throw new Error(built.error);
  const after = applyPatch(before, built.patch);
  const inverse = invertPatch(before, built.patch);
  expect(showsPatch(after, built.patch)).toBe(true);
  const undone = applyPatch(after, inverse);
  expect(stableJson(undone)).toBe(stableJson(before));
  expect(showsPatch(undone, inverse)).toBe(true);
  const redone = applyPatch(undone, built.patch);
  expect(stableJson(redone)).toBe(stableJson(after));
  return { before, after, built };
}

describe("do → undo → redo gives identical data for every command", () => {
  it("scene fields (text change)", () => {
    const { after, built } = roundTrip({ op: "scene", sceneId: "s4", kind: "text_card", description: "End card", spec: { text: [{ text: "Gone", role: "big" }] } });
    expect(after.scenes[3]!.spec).toEqual({ text: [{ text: "Gone", role: "big" }] });
    expect(built.patch.scenes!.set.map((s) => s.id)).toEqual(["s4"]);
    expect(built.label).toBe("Changed scene 4");
  });

  it("change visual (quick choice)", () => {
    const { after } = roundTrip({ op: "visual", sceneId: "s1", choice: "ai_picture" });
    expect(after.scenes[0]!.kind).toBe("ai_picture");
    expect(after.scenes[0]!.prompt).toBe("Scene 1");
  });

  it("split at a pause (the new scene gets the same id on redo)", () => {
    const { after, built } = roundTrip({ op: "split", sceneId: "s3", at: 12.3 });
    expect(after.scenes.map((s) => s.t0)).toEqual([0, 3.98, 8.98, 12.48, 14.98]);
    expect(after.scenes.map((s) => s.idx)).toEqual([1, 2, 3, 4, 5]);
    expect(after.scenes[3]!.id).toMatch(/^new-/);
    expect(built.patch.scenes!.set.some((s) => s.id === after.scenes[3]!.id)).toBe(true);
  });

  it("merge with next", () => {
    const { after } = roundTrip({ op: "merge", sceneId: "s1" });
    expect(after.scenes.map((s) => [s.id, s.t0, s.t1])).toEqual([
      ["s1", 0, 8.98],
      ["s3", 8.98, 14.98],
      ["s4", 14.98, 20],
    ]);
  });

  it("cut move (snaps to the pause's cut point)", () => {
    const { after } = roundTrip({ op: "move_cut", sceneId: "s3", to: 12.1 });
    expect(after.scenes[2]!.t1).toBe(12.48);
    expect(after.scenes[3]!.t0).toBe(12.48);
    expect(after.scenes[3]!.sentence_from).toBe(2);
  });

  it("caption word fix and a new caption start", () => {
    const { after, built } = roundTrip({ op: "caption", wordIndex: 1, text: "Nextel", newCue: false });
    expect(after.captions["1"]).toEqual({ word: "Nextle", text: "Nextel", new_cue: false });
    expect(built.label).toBe("Caption word “Nextle” → “Nextel”");
    const cue = roundTrip({ op: "caption", wordIndex: 2, text: null, newCue: true });
    expect(cue.after.captions["2"]).toEqual({ word: "phone", text: "phone", new_cue: true });
  });

  it("sound effect add and remove", () => {
    const add = roundTrip({ op: "sfx_add", sceneId: "s1", name: "whoosh", at: 1.234 });
    expect(add.after.scenes[0]!.spec.sfx).toEqual([{ name: "whoosh", at: 1.23 }]);
    const rm = roundTrip({ op: "sfx_remove", sceneId: "s3", index: 0 });
    expect(rm.after.scenes[2]!.spec.sfx).toBeUndefined();
  });

  it("music and sound settings", () => {
    const { after, built } = roundTrip({ op: "sound", sound: { musicEnabled: true, musicUnderDb: -22, fadeIn: 3 } });
    expect(after.sound).toMatchObject({ musicEnabled: true, musicUnderDb: -22, fadeIn: 3 });
    expect(built.patch.sound).toEqual({ musicEnabled: true, musicUnderDb: -22, fadeIn: 3 });
    expect(built.label).toBe("Music on");
  });

  it("reset to the approved version (timing kept)", () => {
    const approved = [{ id: "s2", kind: "text_card", spec: { text: [{ text: "Approved", role: "big" }] }, description: "Approved card", prompt: null }];
    const { after } = roundTrip({ op: "reset", sceneId: "s2" }, ctx(approved));
    expect(after.scenes[1]).toMatchObject({ kind: "text_card", description: "Approved card", t0: 3.98, t1: 8.98 });
  });

  it("several steps undone in reverse order give the start back", () => {
    const c = ctx();
    let state = start();
    const stack: { patch: ReturnType<typeof invertPatch>; inverse: ReturnType<typeof invertPatch> }[] = [];
    const ops: EditOp[] = [
      { op: "move_cut", sceneId: "s3", to: 12.1 },
      { op: "split", sceneId: "s4", at: 14.9 },
      { op: "sfx_add", sceneId: "s1", name: "ding", at: 0 },
      { op: "caption", wordIndex: 1, text: "Nextel", newCue: false },
      { op: "sound", sound: { sfxEnabled: false } },
    ];
    for (const op of ops) {
      const b = buildPatch(state, op, c);
      if (!b.ok) throw new Error(b.error);
      stack.push({ patch: b.patch, inverse: invertPatch(state, b.patch) });
      state = applyPatch(state, b.patch);
    }
    const end = state;
    for (const s of [...stack].reverse()) {
      expect(showsPatch(state, s.patch)).toBe(true);
      state = applyPatch(state, s.inverse);
    }
    expect(stableJson(state)).toBe(stableJson(start()));
    for (const s of stack) state = applyPatch(state, s.patch);
    expect(stableJson(state)).toBe(stableJson(end));
  });
});

describe("rule 17 — cuts only on pauses", () => {
  it("a cut dragged off a pause is refused", () => {
    const r = buildPatch(start(), { op: "move_cut", sceneId: "s2", to: 10.5 }, ctx());
    expect(r).toEqual({ ok: false, error: "A cut can only go on a pause in the voice. Drop it on a shaded pause." });
  });

  it("a split away from a pause is refused", () => {
    expect(buildPatch(start(), { op: "split", sceneId: "s3", at: 10.5 }, ctx())).toEqual({ ok: false, error: "Move to a pause to split. Cuts only go where the voice pauses." });
  });

  it("the end of the last scene cannot move, and no cut leaves a scene too short", () => {
    expect(buildPatch(start(), { op: "move_cut", sceneId: "s4", to: 19 }, ctx()).ok).toBe(false);
    expect(buildPatch(start(), { op: "move_cut", sceneId: "s1", to: 3.9 }, ctx())).toEqual({ ok: false, error: "Nothing changed." });
    expect(snapCut(4.0, PAUSES)).toBe(3.98);
    expect(snapCut(5, PAUSES)).toBeNull();
  });

  it("undo refuses when the scene was changed again later", () => {
    const before = start();
    const b = buildPatch(before, { op: "scene", sceneId: "s4", kind: "text_card", description: "x", spec: { text: [{ text: "A", role: "big" }] } }, ctx());
    if (!b.ok) throw new Error(b.error);
    const after = applyPatch(before, b.patch);
    const later = buildPatch(after, { op: "scene", sceneId: "s4", kind: "text_card", description: "x", spec: { text: [{ text: "B", role: "big" }] } }, ctx());
    if (!later.ok) throw new Error(later.error);
    expect(showsPatch(applyPatch(after, later.patch), b.patch)).toBe(false);
  });
});

describe("changed scenes and the rebuild", () => {
  it("sound effects do not change the picture hash; timing and slots do", () => {
    const s = { kind: "text_card", spec: { text: [{ text: "A" }] }, t0: 0, t1: 4 };
    const h = pictureHash(s, "doodle", "stick");
    expect(pictureHash({ ...s, spec: { ...s.spec, sfx: [{ name: "pop", at: 1 }] } }, "doodle", "stick")).toBe(h);
    expect(pictureHash({ ...s, t1: 4.5 }, "doodle", "stick")).not.toBe(h);
    expect(pictureHash({ ...s, slots: { main: { asset_id: "a" } } }, "doodle", "stick")).not.toBe(h);
    expect(soundHash({ a: 1 }, [{ t0: 0, spec: {} }])).not.toBe(soundHash({ a: 1 }, [{ t0: 0, spec: { sfx: [{ name: "pop", at: 0 }] } }]));
  });

  it("a sample only counts scenes inside its minutes", () => {
    const cur = [
      { id: "a", t0: 0, hash: "1" },
      { id: "b", t0: 50, hash: "2" },
      { id: "c", t0: 130, hash: "9" },
    ];
    expect(changedScenes({ a: "1", b: "x" }, cur, 120)).toEqual(["b"]);
    expect(changedScenes({ a: "1", b: "x" }, cur, null)).toEqual(["b", "c"]);
  });

  it("more than 10% changed re-opens the owner's stop; sound only remixes", () => {
    expect(rebuildMode(2, 61, false)).toEqual({ mode: "redraw", big: false });
    expect(rebuildMode(7, 61, true)).toEqual({ mode: "redraw", big: true });
    expect(rebuildMode(0, 61, true)).toEqual({ mode: "remix", big: false });
    expect(rebuildMode(0, 61, false)).toEqual({ mode: "none", big: false });
  });

  it("status line in plain words", () => {
    expect(editorStatus({ building: null, hasVideo: true, expired: false, changed: 3, soundChanged: false })).toBe("3 scenes changed — rebuild to see them");
    expect(editorStatus({ building: null, hasVideo: true, expired: false, changed: 0, soundChanged: false })).toBe("Your video is ready to download");
    expect(editorStatus({ building: { message: "Building — scene 12 of 61" }, hasVideo: true, expired: false, changed: 3, soundChanged: false })).toBe("Building — scene 12 of 61");
    expect(editorStatus({ building: null, hasVideo: false, expired: true, changed: 0, soundChanged: false })).toBe("The video was deleted by the 10-day cleanup. Rebuild to watch again.");
  });

  it("caption fixes apply only while the word is still the same", () => {
    const out = fixedWords(WORDS, { "1": { word: "Nextle", text: "Nextel", new_cue: false }, "2": { word: "phones", text: "X", new_cue: true } });
    expect(out.map((w) => [w.w, w.fixed, w.newCue])).toEqual([
      ["The", false, false],
      ["Nextel", true, false],
      ["phone", false, false],
    ]);
  });
});

describe("captions with hand fixes", () => {
  it("the subtitle file uses the fixed word and starts a caption where marked", async () => {
    const { srtFromWords } = await import("@/lib/editor-core");
    const words = fixedWords(
      [
        { w: "The", s: 0, e: 0.3 },
        { w: "Nextle", s: 0.3, e: 0.9 },
        { w: "phone", s: 0.9, e: 1.3 },
        { w: "sold.", s: 1.3, e: 1.8 },
        { w: "Then", s: 2.0, e: 2.3 },
      ],
      { "1": { word: "Nextle", text: "Nextel", new_cue: false }, "2": { word: "phone", text: "phone", new_cue: true } },
    );
    expect(srtFromWords(words)).toBe("1\n00:00:00,000 --> 00:00:00,900\nThe Nextel\n\n2\n00:00:00,900 --> 00:00:01,800\nphone sold.\n\n3\n00:00:02,000 --> 00:00:02,300\nThen\n");
  });
});
