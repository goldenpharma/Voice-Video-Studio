"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { Button, Pill, Skeleton, cn, inputClass } from "@/components/ui";
import { indian } from "@/lib/assets-core";
import { PHOTO_SOURCES, hiddenLines, type PhotoResult, type PhotoSource } from "@/lib/photo-search-core";
import { searchPhotosAction } from "@/app/(app)/projects/[id]/photos-actions";

type Answer = { results: PhotoResult[]; hiddenLicence: number; hiddenPeople: number; empty: string | null; note?: string | null };

/** Search row + results grid. Only reusable licences are shown; small photos are greyed "Too small". */
export function PhotoSearch({ initialWords, canUse, usingId, onUse }: { initialWords: string; canUse: boolean; usingId: string | null; onUse: (r: PhotoResult) => void }) {
  const [words, setWords] = useState(initialWords);
  const [source, setSource] = useState<PhotoSource>("wikimedia");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setWords(initialWords);
    setAnswer(null);
    setError(null);
  }, [initialWords]);

  const run = async (src: PhotoSource = source) => {
    if (words.trim().length < 2) {
      setError("Type at least two letters to search.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const r = await searchPhotosAction(src, words);
      if (!r.ok) {
        setAnswer(null);
        setError(r.error);
      } else setAnswer(r.data ?? null);
    } catch {
      setError("Check your internet and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="sr-only" htmlFor="photo-search-words">
          Search words
        </label>
        <input id="photo-search-words" className={cn(inputClass, "min-w-0 flex-1")} value={words} maxLength={120} onChange={(e) => setWords(e.target.value)} placeholder="What should the photo show?" />
        <Button type="submit" disabled={loading}>
          <Search className="h-4 w-4" aria-hidden /> Search
        </Button>
      </form>
      <div role="tablist" aria-label="Photo site" className="flex flex-wrap gap-2">
        {PHOTO_SOURCES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={source === s.id}
            onClick={() => {
              setSource(s.id);
              if (answer || error) void run(s.id);
            }}
            className={cn("min-h-11 rounded-lg border px-3 text-sm", source === s.id ? "border-indigo-600 bg-indigo-600/10 font-medium text-indigo-700 dark:text-indigo-300" : "border-zinc-300 dark:border-zinc-700")}
          >
            {s.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      ) : error ? (
        <p className="rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm text-accent">{error}</p>
      ) : answer ? (
        <div className="space-y-2">
          {answer.empty ? <p className="text-sm">{answer.empty}</p> : null}
          {answer.note ? <p className="text-sm text-zinc-500 dark:text-zinc-400">{answer.note}</p> : null}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {answer.results.map((r) => (
              <li key={r.id} className={cn("flex min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800", r.tooSmall && "opacity-50")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.thumbUrl} alt={r.title} loading="lazy" className="aspect-[4/3] w-full bg-zinc-100 object-cover dark:bg-zinc-800" />
                <div className="flex flex-1 flex-col gap-1 p-2 text-xs">
                  <p className="line-clamp-2 text-sm font-medium break-words">{r.title}</p>
                  <p className="text-zinc-500 dark:text-zinc-400">{r.width && r.height ? `${indian(r.width)} × ${indian(r.height)}` : "Size unknown"}</p>
                  <div className="flex flex-wrap gap-1">
                    <Pill tone="grey">{r.licence}</Pill>
                    {r.tooSmall ? <Pill tone="amber">Too small</Pill> : null}
                  </div>
                  {r.author ? <p className="line-clamp-1 break-words text-zinc-500 dark:text-zinc-400">{r.author}</p> : null}
                  <div className="mt-auto flex flex-wrap gap-1 pt-1">
                    <Button variant="secondary" className="flex-1" disabled={!canUse || r.tooSmall || usingId !== null} onClick={() => onUse(r)}>
                      {usingId === r.id ? "Fetching…" : "Use"}
                    </Button>
                    <a href={r.pageUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open source page for ${r.title}`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-indigo-600 hover:bg-indigo-600/10 dark:text-indigo-400">
                      <ExternalLink className="h-4 w-4" aria-hidden />
                    </a>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {hiddenLines(answer).map((l) => (
            <p key={l} className="text-xs text-zinc-500 dark:text-zinc-400">
              {l}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
