"use client";

import { createStore, type StoreApi } from "zustand";
import { applyPatch, buildPatch, type EditOp, type EditState, type OpContext } from "@/lib/editor-core";
import type { EditAnswer, EditCommand, HistoryView, NoteView } from "@/lib/editor";

/**
 * Phase 12 — the editor's state in the browser (zustand). Every command is shown at once (the same pure patch the
 * server makes), then saved through `applyEdit`; the server's answer replaces the state. If saving fails the change
 * is rolled back with "Could not save that change". Commands run one after another, never two at once.
 */

export type Send = (cmd: EditCommand) => Promise<{ ok: true; data?: EditAnswer; message?: string } | { ok: false; error: string }>;

export type EditorStore = {
  state: EditState;
  history: HistoryView;
  selectedId: string | null;
  time: number;
  playing: boolean;
  /** Pixels per second on the timeline. */
  pxPerSec: number;
  saving: number;
  /** Set when an edit re-opened the owner's stop. */
  reopened: boolean;
  notes: NoteView[];
  setNotes: (n: NoteView[]) => void;
  select: (id: string | null) => void;
  setTime: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setZoom: (pxPerSec: number) => void;
  run: (cmd: EditCommand) => Promise<{ ok: boolean; message: string }>;
};

export function makeEditorStore(init: { state: EditState; history: HistoryView; pxPerSec: number; notes?: NoteView[] }, ctx: Omit<OpContext, "newId">, send: Send): StoreApi<EditorStore> {
  let chain: Promise<unknown> = Promise.resolve();
  return createStore<EditorStore>((set, get) => ({
    state: init.state,
    history: init.history,
    selectedId: null,
    time: 0,
    playing: false,
    pxPerSec: init.pxPerSec,
    saving: 0,
    reopened: false,
    notes: init.notes ?? [],
    setNotes: (notes) => set({ notes }),
    select: (id) => set({ selectedId: id }),
    setTime: (t) => set({ time: Math.max(0, t) }),
    setPlaying: (p) => set({ playing: p }),
    setZoom: (pxPerSec) => set({ pxPerSec }),
    run: (cmd) => {
      const job = chain.then(async () => {
        const before = get().state;
        // Show it at once when the browser can make the same patch (undo/redo and reset wait for the server).
        if (cmd.op !== "undo" && cmd.op !== "redo" && cmd.op !== "reset") {
          const local = buildPatch(before, cmd as EditOp, { ...ctx, newId: () => `pending-${Date.now()}` });
          if (!local.ok) return { ok: false, message: local.error };
          set({ state: applyPatch(before, local.patch) });
        }
        set((s) => ({ saving: s.saving + 1 }));
        try {
          const r = await send(cmd);
          if (!r.ok || !r.data) {
            set({ state: before });
            return { ok: false, message: r.ok ? "Could not save that change. Check your internet." : r.error };
          }
          set({ state: r.data.state, history: r.data.history, reopened: get().reopened || r.data.reopened });
          return { ok: true, message: r.message ?? "Saved." };
        } catch {
          set({ state: before });
          return { ok: false, message: "Could not save that change. Check your internet." };
        } finally {
          set((s) => ({ saving: s.saving - 1 }));
        }
      });
      chain = job.catch(() => null);
      return job;
    },
  }));
}
