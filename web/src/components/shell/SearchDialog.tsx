"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Dialog, EmptyState, inputClass } from "@/components/ui";
import { searchProjectsAction, type SearchHit } from "@/app/(app)/projects/actions";

/** Finds videos by title (title contains the words typed), across videos that are not archived. */
export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setHits(null);
      setError(null);
      return;
    }
    let live = true;
    setLoading(true);
    const t = setTimeout(async () => {
      const r = await searchProjectsAction(term).catch(() => ({ ok: false as const, error: "Could not search. Check your internet and try again." }));
      if (!live) return;
      setLoading(false);
      if (r.ok) {
        setHits(r.data ?? []);
        setError(null);
      } else setError(r.error);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <Dialog open={open} onClose={onClose} title="Search projects">
      <label htmlFor="project-search" className="sr-only">
        Project title
      </label>
      <input
        id="project-search"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Type a video title"
        className={inputClass}
        autoComplete="off"
      />
      {error ? (
        <p role="alert" className="text-sm text-accent">
          {error}
        </p>
      ) : !q.trim() ? (
        <EmptyState text="Type part of a video title." />
      ) : loading && hits === null ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Searching…</p>
      ) : hits && hits.length > 0 ? (
        <ul aria-label="Search results" className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {hits.map((h) => (
            <li key={h.id}>
              <Link href={`/projects/${h.id}`} onClick={onClose} className="flex min-h-11 flex-col justify-center rounded-lg px-2 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <span className="truncate font-medium">{h.title}</span>
                <span className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                  {h.channel} · {h.status}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState text={`No videos match “${q.trim()}”.`} />
      )}
    </Dialog>
  );
}
