"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import type { PackView } from "@/lib/upload-pack";
import { SLOTS, checkTitles, mustWords, type Slot } from "@/lib/upload/titles";
import { saveTitlesAction, suggestTitlesAction } from "@/app/(app)/projects/[id]/upload-actions";
import { Counter, Problems } from "./pack-ui";
import { Suggest } from "./Suggest";

const SLOT_LABEL: Record<Slot, string> = { A: "A (main)", B: "B (test)", C: "C (test)" };

/** Step 9: three titles for YouTube's A/B test (set in Studio — rule 13), checked as they are typed. */
export function TitlesSection({
  data,
  titles,
  setTitles,
  isOwner,
  readOnly,
}: {
  data: PackView;
  titles: Record<Slot, string>;
  setTitles: (t: Record<Slot, string>) => void;
  isOwner: boolean;
  readOnly: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [preferred, setPreferred] = useState<Slot | null>(data.preferred);
  const [why, setWhy] = useState(data.why);
  const [mustText, setMustText] = useState(data.mustIncludeProject.join(", "));
  const [replaceAll, setReplaceAll] = useState(false);
  const [jobId, setJobId] = useState<string | null>(data.titlesJob?.id ?? null);

  // A finished Claude run (or another member's save) brings new values from the server.
  useEffect(() => setPreferred(data.preferred), [data.preferred]);
  useEffect(() => setWhy(data.why), [data.why]);

  const projectWords = useMemo(() => mustText.split(",").map((w) => w.trim()).filter(Boolean).slice(0, 10), [mustText]);
  const rules = { maxChars: data.channel.titleMax, mustInclude: mustWords(data.channel.mustInclude, projectWords) };
  const checks = checkTitles(SLOTS.map((slot) => ({ slot, title: titles[slot] })), rules);

  const save = () =>
    start(async () => {
      const r = await saveTitlesAction(data.projectId, { titles: SLOTS.map((slot) => ({ slot, title: titles[slot] })), preferred, why, mustInclude: projectWords });
      if (!r.ok) return toast(r.error, "error");
      toast("Titles saved.");
      router.refresh();
    });

  return (
    <div className="space-y-4" data-testid="pack-titles">
      <div className="flex flex-wrap gap-2 text-xs">
        {data.channel.titlePattern ? (
          <span className="rounded-full bg-zinc-100 px-3 py-1 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" data-testid="title-pattern">
            Pattern: {data.channel.titlePattern}
          </span>
        ) : null}
        {rules.mustInclude.map((w) => (
          <span key={w} className="rounded-full bg-indigo-50 px-3 py-1 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            Must include: {w}
          </span>
        ))}
        <span className="rounded-full bg-zinc-100 px-3 py-1 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">Up to {data.channel.titleMax} characters</span>
      </div>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">This video&apos;s title must include (words, separated by commas)</span>
        <input className={inputClass} value={mustText} disabled={readOnly} maxLength={300} onChange={(e) => setMustText(e.target.value)} data-testid="title-must-include" placeholder="e.g. Carrier" />
      </label>

      <fieldset className="space-y-4">
        <legend className="sr-only">Three titles</legend>
        {checks.map((c) => (
          <div key={c.slot} className="space-y-1" data-testid={`title-${c.slot}`}>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`title-input-${c.slot}`} className="text-sm font-medium">
                Title {SLOT_LABEL[c.slot]}
              </label>
              <Counter n={c.length} max={data.channel.titleMax} />
            </div>
            <input
              id={`title-input-${c.slot}`}
              className={cn(inputClass, c.problems.length && titles[c.slot].trim() ? "border-accent" : "")}
              value={titles[c.slot]}
              disabled={readOnly}
              maxLength={300}
              onChange={(e) => setTitles({ ...titles, [c.slot]: e.target.value })}
            />
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="radio" name="preferred-title" className="h-5 w-5" checked={preferred === c.slot} disabled={readOnly} onChange={() => setPreferred(c.slot)} data-testid={`title-preferred-${c.slot}`} />
              Preferred
            </label>
            <Problems items={titles[c.slot].trim() ? c.problems : []} testId={`title-problems-${c.slot}`} />
            <Problems items={c.warnings} tone="amber" testId={`title-warnings-${c.slot}`} />
          </div>
        ))}
      </fieldset>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">Why this one is preferred (one line)</span>
        <input className={inputClass} value={why} disabled={readOnly} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} loading={pending} disabled={readOnly} className="w-full sm:w-auto" data-testid="titles-save">
          Save titles
        </Button>
      </div>

      <div className="space-y-2 rounded-lg border border-dashed border-zinc-300 p-3 dark:border-zinc-700">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">Claude reads the script and the competitor titles from Research. It fills empty boxes only, unless you tick &quot;Replace all&quot;.</p>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={replaceAll} disabled={readOnly} onChange={(e) => setReplaceAll(e.target.checked)} />
          Replace all three
        </label>
        <Suggest
          label="Suggest 3 with Claude"
          inr={data.claude.titlesInr}
          connected={data.claude.connected}
          isOwner={isOwner}
          disabled={readOnly}
          run={() => suggestTitlesAction(data.projectId, replaceAll)}
          onStarted={setJobId}
          testId="titles-suggest"
        />
        {jobId ? <JobProgress jobId={jobId} initial={data.titlesJob?.id === jobId ? data.titlesJob : null} onFinished={() => router.refresh()} /> : null}
      </div>
    </div>
  );
}
