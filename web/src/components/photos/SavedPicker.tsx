"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { BookmarkCheck, Search } from "lucide-react";
import { Button, cn, inputClass, useToast } from "@/components/ui";
import type { SavedImagesView } from "@/lib/assets";
import { savedImagesAction } from "@/app/(app)/projects/[id]/photos-actions";
import { AssetCard, type AssetTarget } from "./AssetCard";

/** Saved images on a scene: photos kept for future videos, put on this scene with "Attach to scene". Loaded on open. */
export function SavedPicker({ target, workerOn, isOwner, onChanged }: { target: AssetTarget; workerOn: boolean; isOwner: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<SavedImagesView | null>(null);

  const load = useCallback(
    async (w: string) => {
      setBusy(true);
      try {
        const r = await savedImagesAction(w);
        if (!r.ok) toast(r.error, "error");
        else setView(r.data ?? null);
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );

  if (!open) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
          void load("");
        }}
      >
        <BookmarkCheck className="h-4 w-4" aria-hidden /> Pick from Saved images
      </Button>
    );
  }

  return (
    <div className="space-y-3" data-testid="saved-picker">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void load(words);
        }}
      >
        <label className="block min-w-0 flex-1 text-sm">
          <span className="font-medium">Search Saved images</span>
          <input className={cn(inputClass, "mt-1")} value={words} maxLength={80} placeholder="Title, author or credit" onChange={(e) => setWords(e.target.value)} />
        </label>
        <Button type="submit" variant="secondary" disabled={busy}>
          <Search className="h-4 w-4" aria-hidden /> Search
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Close
        </Button>
      </form>
      {busy && !view ? <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading Saved images…</p> : null}
      {view ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {view.count} of {view.limit} saved. Saved photos are not deleted by the 10-day cleanup.{" "}
          <Link href="/assets?saved=1" className="font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
            See all
          </Link>
        </p>
      ) : null}
      {view && !view.items.length ? (
        <p className="rounded-lg bg-zinc-100 p-3 text-sm dark:bg-zinc-800/60">
          {words.trim() ? "No saved photo matches those words." : "No saved photos yet. Press “Save for future videos” on a photo to keep it here."}
        </p>
      ) : null}
      {view?.items.length ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {view.items.map((a) => (
            <AssetCard
              key={a.id}
              asset={a}
              target={target}
              attached={false}
              workerOn={workerOn}
              isOwner={isOwner}
              readOnly={false}
              onChanged={() => {
                onChanged();
                void load(words);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
