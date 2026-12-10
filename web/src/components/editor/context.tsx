"use client";

import { createContext, useContext } from "react";
import { useStore, type StoreApi } from "zustand";
import type { EditorStore } from "./store";
import type { EditorView } from "@/lib/editor";

/** The editor's store and the server view (read-only parts) for every piece of the editor screen. */
export const EditorContext = createContext<{ store: StoreApi<EditorStore>; view: EditorView; editable: boolean } | null>(null);

function useCtx() {
  const c = useContext(EditorContext);
  if (!c) throw new Error("Editor pieces must be inside the editor");
  return c;
}

export function useEditor<T>(pick: (s: EditorStore) => T): T {
  return useStore(useCtx().store, pick);
}

export function useEditorView(): EditorView {
  return useCtx().view;
}

/** False on a phone or for an archived video: watch, tap a scene and leave a note only. */
export function useEditable(): boolean {
  return useCtx().editable;
}

export function useEditorApi(): StoreApi<EditorStore> {
  return useCtx().store;
}
