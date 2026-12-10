"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { PackView } from "@/lib/upload-pack";
import {
  CHAPTER_TITLE_MAX,
  DESCRIPTION_MAX,
  HASHTAGS_MAX,
  HOOK_MAX_CHARS,
  buildDescription,
  chapterRuleLine,
  chapterTime,
  checkDescription,
  checkHook,
  cleanHashtags,
  sourcesLine,
} from "@/lib/upload/description";
import { contentLine } from "@/lib/upload/pack-core";
import { renamePackChapterAction, rereadChaptersAction, savePackAction, suggestBitsAction } from "@/app/(app)/projects/[id]/upload-actions";
import { CopyButton, Counter, Problems } from "./pack-ui";
import { Suggest } from "./Suggest";
import { BitsProgress, type BitsRun } from "./BitsProgress";

/** Step 10 (part 1): the description in the upload-skill layout, built live from its parts (rule 12 chapters). */
export function DescriptionSection({ data, isOwner, readOnly, bits, setBits }: { data: PackView; isOwner: boolean; readOnly: boolean; bits: BitsRun | null; setBits: (b: BitsRun) => void }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [hook, setHook] = useState(data.hook);
  const [cta, setCta] = useState(data.cta);
  const [subscribe, setSubscribe] = useState(data.subscribeLine);
  const [sources, setSources] = useState<string[]>(data.sourceUrls);
  const [hashText, setHashText] = useState(data.hashtags.join(" "));
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => setHook(data.hook), [data.hook]);
  useEffect(() => setCta(data.cta), [data.cta]);
  useEffect(() => setSubscribe(data.subscribeLine), [data.subscribeLine]);
  const savedHashtags = data.hashtags.join(" ");
  useEffect(() => setHashText(savedHashtags), [savedHashtags]);
  const savedSources = JSON.stringify(data.sourceUrls);
  useEffect(() => setSources(JSON.parse(savedSources) as string[]), [savedSources]);
  const savedChapters = JSON.stringify(data.chapters);
  useEffect(() => setNames({}), [savedChapters]);

  const hashtags = cleanHashtags(hashText.split(/[\s,]+/).filter(Boolean));
  const chapters = (data.chapters ?? []).map((c) => ({ ...c, title: c.id && names[c.id] !== undefined ? names[c.id]! : c.title }));
  const rule = data.chapters ? chapterRuleLine(chapters) : null;
  const text = buildDescription({ hook, chapters, cta, subscribeLine: subscribe, sourcesLine: sourcesLine(sources), creditsLine: data.credits.line, hashtags });
  const check = checkDescription(text);
  const hookCheck = checkHook(hook);
  const content = contentLine([hook, cta, subscribe]);

  const save = () =>
    start(async () => {
      const r = await savePackAction(data.projectId, { hook, cta, subscribeLine: subscribe, sourceUrls: sources, hashtags });
      if (!r.ok) return toast(r.error, "error");
      toast("Description saved.");
      router.refresh();
    });

  const rename = (id: string, title: string, was: string) => {
    if (title.trim() === was.trim()) return;
    start(async () => {
      const r = await renamePackChapterAction(data.projectId, id, title);
      if (!r.ok) return toast(r.error, "error");
      router.refresh();
    });
  };

  const reread = () =>
    start(async () => {
      const r = await rereadChaptersAction(data.projectId);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Chapter times read again from the timings.");
      router.refresh();
    });

  return (
    <div className="space-y-5" data-testid="pack-description">
      {/* Hook */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="pack-hook" className="text-sm font-medium">
            Hook (two lines)
          </label>
          <Counter n={hook.trim().length} max={HOOK_MAX_CHARS} />
        </div>
        <textarea id="pack-hook" rows={2} className={cn(inputClass, "py-2")} value={hook} disabled={readOnly} maxLength={600} onChange={(e) => setHook(e.target.value)} data-testid="pack-hook" />
        <Problems items={hook.trim() ? hookCheck.problems : []} />
        <Suggest inr={data.claude.bitsInr} connected={data.claude.connected} isOwner={isOwner} disabled={readOnly} run={() => suggestBitsAction(data.projectId, "hook")} onStarted={(id) => setBits({ jobId: id, want: "hook" })} testId="hook-suggest" />
        <BitsProgress data={data} bits={bits} want="hook" fallback />
      </div>

      {/* Chapters */}
      <div className="space-y-2" data-testid="pack-chapters">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Chapters</h3>
          <Button variant="ghost" size="sm" onClick={reread} disabled={readOnly || pending} data-testid="chapters-reread">
            <RefreshCw className="h-4 w-4" aria-hidden /> Re-read from timings
          </Button>
        </div>
        {!data.chapters ? (
          <p className="text-sm text-accent" data-testid="chapters-missing">
            Mark chapter starts in Script → Timings first.
          </p>
        ) : (
          <>
            {data.chaptersFromEdit ? <p className="text-xs text-zinc-500 dark:text-zinc-400">{data.chaptersFromEdit}</p> : null}
            <ol className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {chapters.map((c, k) => (
                <li key={c.id ?? k} className="flex items-center gap-3 px-3 py-2">
                  <span className="w-16 shrink-0 font-mono text-sm tabular-nums" data-testid="chapter-time">
                    {chapterTime(c.t0)}
                  </span>
                  <input
                    aria-label={`Chapter ${k + 1} title`}
                    className={cn(inputClass, c.title.trim().length > CHAPTER_TITLE_MAX ? "border-accent" : "")}
                    value={c.title}
                    disabled={readOnly || !c.id}
                    maxLength={200}
                    onChange={(e) => c.id && setNames((n) => ({ ...n, [c.id!]: e.target.value }))}
                    onBlur={(e) => c.id && rename(c.id, e.target.value, data.chapters!.find((x) => x.id === c.id)?.title ?? "")}
                  />
                </li>
              ))}
            </ol>
            {rule ? (
              <p className={cn("text-sm", rule.ok ? "text-green-600" : "text-accent")} data-testid="chapters-rule">
                {rule.line}
              </p>
            ) : null}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Times come from the real voice and cannot be typed. Chapter titles: up to {CHAPTER_TITLE_MAX} characters.</p>
          </>
        )}
      </div>

      {/* Call to action and subscribe line */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Call to action</span>
          <input className={inputClass} value={cta} disabled={readOnly} maxLength={500} onChange={(e) => setCta(e.target.value)} data-testid="pack-cta" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Subscribe line</span>
          <input className={inputClass} value={subscribe} disabled={readOnly} maxLength={500} onChange={(e) => setSubscribe(e.target.value)} data-testid="pack-subscribe" />
        </label>
      </div>

      {/* Sources and credits */}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Sources line</h3>
        {data.sourceOptions.length ? (
          <ul className="space-y-1">
            {data.sourceOptions.map((s) => (
              <li key={s.url}>
                <label className="flex min-h-11 items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 shrink-0"
                    checked={sources.includes(s.url)}
                    disabled={readOnly}
                    onChange={(e) => setSources((list) => (e.target.checked ? [...list, s.url] : list.filter((u) => u !== s.url)))}
                  />
                  <span className="min-w-0 break-words">
                    <span className="block text-zinc-500 dark:text-zinc-400">{s.claim}</span>
                    <span className="break-all">{s.url}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No fact-check source links yet. Links added to claims in the Script fact check appear here.</p>
        )}
        <h3 className="pt-2 text-sm font-medium">Image credits line</h3>
        <p className="break-words text-sm" data-testid="pack-credits">
          {data.credits.line || <span className="text-zinc-500 dark:text-zinc-400">No sourced photos or music are used.</span>}
        </p>
        {data.credits.missing.length ? (
          <p className="text-sm text-accent" data-testid="pack-credits-missing">
            No credit for: {data.credits.missing.join(", ")}. Add it on the Photos tab.
          </p>
        ) : null}
      </div>

      {/* Hashtags */}
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Hashtags (up to {HASHTAGS_MAX})</span>
        <input className={inputClass} value={hashText} disabled={readOnly} maxLength={300} onChange={(e) => setHashText(e.target.value)} data-testid="pack-hashtags" />
        <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">Used: {hashtags.join(" ") || "none"}</span>
      </label>

      {/* Preview */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Preview</h3>
          <Counter n={check.length} max={DESCRIPTION_MAX} />
        </div>
        <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-sans text-sm dark:border-zinc-800 dark:bg-zinc-950" data-testid="pack-preview">
          {text || "The description appears here as you fill it in."}
        </pre>
        <Problems items={[...check.problems, ...(content ? [content] : [])]} testId="pack-description-problems" />
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button onClick={save} loading={pending} disabled={readOnly} className="w-full sm:w-auto" data-testid="description-save">
            Save description
          </Button>
          <CopyButton text={text} label="Copy description" what="Description" testId="copy-description" />
        </div>
      </div>
    </div>
  );
}
