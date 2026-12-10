import { describe, expect, it, vi } from "vitest";
import { makeEditorStore, type Send } from "@/components/editor/store";
import { DEFAULT_SOUND } from "@/lib/render-core";
import type { EditState } from "@/lib/editor-core";

// Phase 12 task 8 — the browser's undo/redo store: a change shows at once, the server's answer replaces it, a failed
// save is rolled back with "Could not save that change", and commands never run two at once.

const state: EditState = {
  scenes: [
    { id: "a", idx: 1, chapter_no: 1, t0: 0, t1: 3.98, sentence_from: 0, sentence_to: 0, kind: "text_card", description: "", spec: { text: [{ text: "A", role: "big" }] }, needs: [], prompt: null, asset_ids: [], style_slug: null },
    { id: "b", idx: 2, chapter_no: 1, t0: 3.98, t1: 8, sentence_from: 1, sentence_to: 1, kind: "text_card", description: "", spec: { text: [{ text: "B", role: "big" }] }, needs: [], prompt: null, asset_ids: [], style_slug: null },
  ],
  captions: {},
  sound: { ...DEFAULT_SOUND },
};
const history = { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null };
const ctx = { look: "doodle" as const, pauses: [[3.8, 4.1]] as [number, number][], sentences: [], words: [], approved: [] };
const text = (spec: Record<string, unknown>) => (spec.text as { text: string }[])[0]!.text;

describe("editor store", () => {
  it("shows a change at once and keeps the server's answer", async () => {
    let release!: () => void;
    const send: Send = vi.fn(async (cmd) => {
      await new Promise<void>((r) => (release = r));
      const after = { ...state, scenes: state.scenes.map((s) => (s.id === "a" ? { ...s, spec: { text: [{ text: "Server", role: "big" }] } } : s)) };
      return { ok: true as const, data: { state: after, history: { ...history, canUndo: true, undoLabel: cmd.op }, reopened: false }, message: "Changed scene 1." };
    });
    const store = makeEditorStore({ state, history, pxPerSec: 10 }, ctx, send);
    const done = store.getState().run({ op: "scene", sceneId: "a", kind: "text_card", description: "", spec: { text: [{ text: "Local", role: "big" }] } });
    await Promise.resolve();
    await Promise.resolve();
    expect(text(store.getState().state.scenes[0]!.spec)).toBe("Local");
    expect(store.getState().saving).toBe(1);
    release();
    expect(await done).toEqual({ ok: true, message: "Changed scene 1." });
    expect(text(store.getState().state.scenes[0]!.spec)).toBe("Server");
    expect(store.getState().history.canUndo).toBe(true);
    expect(store.getState().saving).toBe(0);
  });

  it("rolls back when the save fails", async () => {
    const store = makeEditorStore({ state, history, pxPerSec: 10 }, ctx, async () => {
      throw new Error("offline");
    });
    const r = await store.getState().run({ op: "sfx_add", sceneId: "b", name: "pop", at: 0 });
    expect(r).toEqual({ ok: false, message: "Could not save that change. Check your internet." });
    expect(store.getState().state).toBe(state);
  });

  it("refuses a cut off a pause without asking the server, and runs commands one after another", async () => {
    const order: string[] = [];
    const send: Send = async (cmd) => {
      order.push(`start ${cmd.op}`);
      await new Promise((r) => setTimeout(r, 5));
      order.push(`end ${cmd.op}`);
      return { ok: false, error: "x" };
    };
    const store = makeEditorStore({ state, history, pxPerSec: 10 }, ctx, send);
    expect(await store.getState().run({ op: "move_cut", sceneId: "a", to: 6 })).toEqual({ ok: false, message: "A cut can only go on a pause in the voice. Drop it on a shaded pause." });
    await Promise.all([store.getState().run({ op: "undo" }), store.getState().run({ op: "redo" })]);
    expect(order).toEqual(["start undo", "end undo", "start redo", "end redo"]);
  });
});
