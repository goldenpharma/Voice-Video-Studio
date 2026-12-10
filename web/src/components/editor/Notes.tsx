"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, MessageSquare, RotateCcw, X } from "lucide-react";
import { Button, cn, inputClass, useToast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import type { NoteView } from "@/lib/editor";
import type { SceneData } from "@/lib/editor-core";
import { addNoteAction, resolveNoteAction } from "@/app/(app)/projects/[id]/editor-actions";
import { useEditor, useEditorView } from "./context";

/**
 * Phase 12 — notes (the reference editor's "Chat" button, A12.1): per-scene comments with name and time, "Resolve",
 * and the unresolved count on the project card. The owner uses them at STOP 2 ("scene 14: wrong phone").
 * Works on a phone too (watch, tap a scene, leave a note).
 */

/** One list of notes for the drawer and the scene panel (kept in the editor's store). */
function useNotes(): [NoteView[], (n: NoteView[]) => void] {
  const notes = useEditor((s) => s.notes);
  const setNotes = useEditor((s) => s.setNotes);
  return [notes, setNotes];
}

function NoteItem({ n, onChange }: { n: NoteView; onChange: (n: NoteView[]) => void }) {
  const view = useEditorView();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <li className={cn("rounded-lg border p-2 text-sm", n.resolved ? "border-zinc-200 opacity-70 dark:border-zinc-800" : "border-amber-300 dark:border-amber-800")} data-testid="note">
      <p className="whitespace-pre-wrap break-words">{n.text}</p>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        {n.sceneIdx ? `Scene ${n.sceneIdx} · ` : ""}
        {n.by} · {formatDateTime(n.at)}
        {n.resolved && n.resolvedBy ? ` · resolved by ${n.resolvedBy}` : ""}
      </p>
      <Button
        size="sm"
        variant="ghost"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await resolveNoteAction(view.projectId, n.id, !n.resolved);
            if (!r.ok || !r.data) return toast(r.ok ? "Could not save the note." : r.error, "error");
            onChange(r.data);
          } finally {
            setBusy(false);
          }
        }}
      >
        {n.resolved ? <RotateCcw className="h-4 w-4" aria-hidden /> : <CheckCircle2 className="h-4 w-4" aria-hidden />} {n.resolved ? "Open again" : "Resolve"}
      </Button>
    </li>
  );
}

function NoteBox({ sceneId, onSaved }: { sceneId: string | null; onSaved: (n: NoteView[]) => void }) {
  const view = useEditorView();
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        try {
          const r = await addNoteAction(view.projectId, sceneId, text);
          if (!r.ok || !r.data) return toast(r.ok ? "Could not save the note." : r.error, "error");
          setText("");
          onSaved(r.data);
          toast("Note saved.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-sm">
        <span className="sr-only">Note</span>
        <textarea className={cn(inputClass, "min-h-16 py-2")} maxLength={1000} value={text} placeholder={sceneId ? "Leave a note on this scene" : "Leave a note on the video"} onChange={(e) => setText(e.target.value)} data-testid="note-text" />
      </label>
      <Button type="submit" size="sm" loading={busy} disabled={!text.trim()} data-testid="note-save">
        <MessageSquare className="h-4 w-4" aria-hidden /> Add note
      </Button>
    </form>
  );
}

/** Notes on the selected scene, with a box to add one (scene panel / phone sheet). */
export function SceneNotes({ scene }: { scene: SceneData }) {
  const [notes, setNotes] = useNotes();
  const mine = notes.filter((n) => n.sceneId === scene.id);
  return (
    <div data-testid="scene-notes">
      <h3 className="text-sm font-semibold">Notes</h3>
      {mine.length ? (
        <ul className="mt-1 space-y-2">
          {mine.map((n) => (
            <NoteItem key={n.id} n={n} onChange={setNotes} />
          ))}
        </ul>
      ) : null}
      <div className="mt-2">
        <NoteBox sceneId={scene.id} onSaved={setNotes} />
      </div>
    </div>
  );
}

/** The Notes drawer (top bar): every note on the video, unresolved first. */
export function NotesDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [notes, setNotes] = useNotes();
  const select = useEditor((s) => s.select);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  const sorted = [...notes].sort((a, b) => Number(a.resolved) - Number(b.resolved));
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside className="h-full w-full max-w-sm overflow-y-auto bg-white p-4 shadow-2xl dark:bg-zinc-900" role="dialog" aria-label="Notes" onClick={(e) => e.stopPropagation()} data-testid="notes-drawer">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-heading text-lg">Notes</h2>
          <button type="button" onClick={onClose} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close notes">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <NoteBox sceneId={null} onSaved={setNotes} />
        {sorted.length ? (
          <ul className="mt-4 space-y-2">
            {sorted.map((n) => (
              <div key={n.id}>
                {n.sceneId ? (
                  <button type="button" className="mb-1 text-xs text-indigo-700 underline dark:text-indigo-300" onClick={() => (select(n.sceneId), onClose())}>
                    Go to scene {n.sceneIdx}
                  </button>
                ) : null}
                <NoteItem n={n} onChange={setNotes} />
              </div>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">No notes yet. Select a scene and leave one, e.g. “scene 14: wrong phone”.</p>
        )}
      </aside>
    </div>
  );
}

/** Unresolved notes now (top bar count). */
export function useUnresolved(): number {
  const [notes] = useNotes();
  return notes.filter((n) => !n.resolved).length;
}
