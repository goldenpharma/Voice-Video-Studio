"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Sparkles } from "lucide-react";
import { Button, CostTag, NotConnected, Pill, useToast } from "@/components/ui";
import { inputClass } from "@/components/ui/Field";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { formatDate } from "@/lib/format";
import { istLine } from "@/lib/schedule/slots";
import type { WrapUpView } from "@/lib/uploads";
import type { NextTopicResult } from "@/lib/research";
import { nextTopicIdeasAction, saveWrapUpAction, searchNextTopicAction, suggestNextTopicAction } from "@/app/(app)/projects/[id]/schedule-actions";
import { DoneMark } from "./pack-ui";

const key = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Project → Upload tab → "Wrap up" (step 13, Phase 16). A next-topic idea is saved only after a YouTube search for it. */
export function WrapUpSection({ projectId, data, isOwner, readOnly }: { projectId: string; data: WrapUpView; isOwner: boolean; readOnly: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [topic, setTopic] = useState(data.topic);
  const [finalTitle, setFinalTitle] = useState(data.saved?.finalTitle || data.titles[0]?.title || "");
  const [worked, setWorked] = useState("");
  const [broke, setBroke] = useState("");
  const [nextTopic, setNextTopic] = useState("");
  const [search, setSearch] = useState<{ runId: string; topic: string; coverage: string; results: NextTopicResult[] } | null>(null);
  const [ideasJob, setIdeasJob] = useState<string | null>(null);
  const [ideas, setIdeas] = useState<{ angle: string; why: string }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const searched = Boolean(search && key(search.topic) === key(nextTopic));
  const needsSearch = Boolean(nextTopic.trim()) && !searched;
  const choices = data.titles.filter((t) => t.title.trim());

  async function runSearch() {
    setBusy("search");
    const r = await searchNextTopicAction(projectId, nextTopic);
    setBusy(null);
    if (!r.ok || !r.data) {
      toast(r.ok ? "Could not search YouTube. Try again." : r.error, "error");
      return;
    }
    setSearch({ ...r.data, topic: nextTopic });
    setIdeas(null);
  }

  async function save() {
    setBusy("save");
    const r = await saveWrapUpAction(projectId, { topic, finalTitle, worked, broke, nextTopic, searchRunId: searched ? search!.runId : null });
    setBusy(null);
    if (!r.ok) {
      toast(r.error, "error");
      return;
    }
    toast(r.message ?? "Notes saved.");
    setWorked("");
    setBroke("");
    router.refresh();
  }

  const area = cn(inputClass, "min-h-20 py-2");
  return (
    <section id="wrap-up" className="scroll-mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="wrap-up">
      <h2 className="flex items-center gap-2">
        <DoneMark done={data.done} />
        <span className="font-heading text-xl leading-tight">Wrap up</span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Step 13</span>
      </h2>
      {data.saved ? (
        <p className="mt-2 text-sm text-green-700 dark:text-green-400" data-testid="wrap-up-saved">
          Notes saved on {formatDate(new Date(data.saved.at))}
          {data.saved.nextTopic ? ` · next topic: ${data.saved.nextTopic}` : ""}. They show on the channel&apos;s Notes tab.
        </p>
      ) : null}
      <fieldset disabled={readOnly} className="mt-3 space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Topic</span>
          <input className={inputClass} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Final title (which one won, or type it)</span>
          <input className={inputClass} list={`titles-${projectId}`} value={finalTitle} onChange={(e) => setFinalTitle(e.target.value)} maxLength={100} data-testid="wrap-up-title" />
          <datalist id={`titles-${projectId}`}>
            {choices.map((t) => (
              <option key={t.slot} value={t.title}>{`Title ${t.slot}`}</option>
            ))}
          </datalist>
        </label>
        {data.publishAt ? <p className="text-sm text-zinc-600 dark:text-zinc-400">Publish time: {istLine(new Date(data.publishAt))}</p> : null}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">What worked</span>
          <textarea className={area} value={worked} onChange={(e) => setWorked(e.target.value)} maxLength={2000} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">What broke</span>
          <textarea className={area} value={broke} onChange={(e) => setBroke(e.target.value)} maxLength={2000} />
        </label>
        <div className="text-sm">
          <label htmlFor={`next-${projectId}`} className="mb-1 block font-medium">
            Next topic idea
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input id={`next-${projectId}`} className={inputClass} value={nextTopic} onChange={(e) => setNextTopic(e.target.value)} maxLength={200} data-testid="wrap-up-next" />
            <Button variant="secondary" className="w-full shrink-0 sm:w-auto" disabled={!nextTopic.trim()} loading={busy === "search"} onClick={runSearch} data-testid="wrap-up-search">
              <Search className="h-4 w-4" aria-hidden /> Search YouTube first
            </Button>
          </div>
          {needsSearch ? <p className="mt-1 text-xs text-accent">Search YouTube for this topic before saving it.</p> : null}
        </div>
      </fieldset>

      {search && searched ? (
        <div className="mt-3 space-y-2 rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950" data-testid="wrap-up-results">
          <p className="font-medium">{search.coverage}</p>
          {search.results.length ? (
            <ul className="space-y-1">
              {search.results.slice(0, 10).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <a href={`https://www.youtube.com/watch?v=${r.id}`} target="_blank" rel="noreferrer" className="min-w-0 break-words underline underline-offset-2">
                    {r.title}
                  </a>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">{r.channel}</span>
                  {r.competitor ? <Pill tone="amber">Competitor</Pill> : null}
                  {r.close ? <Pill tone="red">Close match</Pill> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>No videos found on this topic.</p>
          )}
          {data.claude.connected ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                variant="secondary"
                className="w-full sm:w-auto"
                loading={busy === "ideas"}
                disabled={readOnly || Boolean(ideasJob)}
                onClick={async () => {
                  setBusy("ideas");
                  const r = await suggestNextTopicAction(projectId, search.runId, search.topic);
                  setBusy(null);
                  if (!r.ok || !r.data) toast(r.ok ? "Could not ask Claude." : r.error, "error");
                  else setIdeasJob(r.data.jobId);
                }}
                data-testid="wrap-up-claude"
              >
                <Sparkles className="h-4 w-4" aria-hidden /> Suggest next topic with Claude
              </Button>
              <CostTag inr={data.claude.ideasInr} />
            </div>
          ) : (
            <NotConnected isOwner={isOwner} what="Claude" />
          )}
          {ideasJob ? (
            <JobProgress
              key={ideasJob}
              jobId={ideasJob}
              onFinished={async (j) => {
                setIdeasJob(null);
                if (j.status !== "done") return;
                const r = await nextTopicIdeasAction(projectId, j.id);
                if (r.ok) setIdeas(r.data ?? []);
              }}
            />
          ) : null}
          {ideas ? (
            <ul className="space-y-2 pt-1" data-testid="wrap-up-ideas">
              {ideas.map((i) => (
                <li key={i.angle}>
                  <button type="button" className="min-h-11 w-full rounded-lg border border-zinc-200 px-3 py-2 text-left hover:bg-white dark:border-zinc-700 dark:hover:bg-zinc-900" onClick={() => setNextTopic(i.angle)}>
                    <span className="font-medium">{i.angle}</span>
                    {i.why ? <span className="block text-xs text-zinc-500 dark:text-zinc-400">{i.why}</span> : null}
                  </button>
                </li>
              ))}
              <li className="text-xs text-zinc-500 dark:text-zinc-400">Picking one fills the box; search YouTube for it before saving.</li>
            </ul>
          ) : null}
        </div>
      ) : null}

      {readOnly ? null : (
        <Button className="mt-4 w-full sm:w-auto" disabled={needsSearch} loading={busy === "save"} onClick={save} data-testid="wrap-up-save">
          Save notes
        </Button>
      )}
    </section>
  );
}
