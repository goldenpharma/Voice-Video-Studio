"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Pause, Play, RefreshCw, SlidersHorizontal, Star, Trash2 } from "lucide-react";
import { Button, CostTag, Dialog, EmptyState, NotConnected, Pill, Tabs, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { fetchJob } from "@/components/jobs/api";
import { usePoll } from "@/components/jobs/usePoll";
import { POLL_MS } from "@/lib/jobs-core";
import type { VoiceCard } from "@/lib/voices";
import { CATEGORIES, LANGUAGE_LABELS, PREVIEW_SENTENCE, PROVIDERS, planVoiceCost, type VoiceProvider } from "@/lib/voice-core";
import type { VoiceMoneyInfo } from "@/lib/voice-money";
import { NO_FILTER, accentsOf, filterVoices, isFiltered, unconnectedPaid, type VoiceFilter, type VoiceTab } from "@/lib/voice-filters";
import { formatINR } from "@/lib/format";
import { favouriteAction, previewUrlAction, previewVoiceAction, refreshVoicesAction } from "@/app/(app)/voices/actions";
import { deleteVoiceAction } from "@/app/(app)/voices/new/actions";
import { VoiceOrb } from "./VoiceOrb";
import { ProviderBadge } from "./VoicePickerDialog";

export type VoiceLibraryProps = {
  isOwner: boolean;
  voices: VoiceCard[];
  connections: Record<VoiceProvider, boolean>;
  money: VoiceMoneyInfo;
};

const TABS: { id: VoiceTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "free", label: "Free" },
  { id: "paid", label: "Paid" },
  { id: "mine", label: "My voices" },
];

type Waiting = { voiceId: string; jobId: string };

export function VoiceLibrary({ isOwner, voices: initial, connections, money }: VoiceLibraryProps) {
  const router = useRouter();
  const toast = useToast();
  const [voices, setVoices] = useState(initial);
  const [filter, setFilter] = useState<VoiceFilter>(NO_FILTER);
  const [showFilters, setShowFilters] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [refreshJob, setRefreshJob] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ inr: number; run: () => void } | null>(null);
  const [removing, setRemoving] = useState<VoiceCard | null>(null);
  const [deleting, setDeleting] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  const list = useMemo(() => filterVoices(voices, filter), [voices, filter]);
  const accents = useMemo(() => accentsOf(voices), [voices]);
  const missing = unconnectedPaid(connections);
  const set = (patch: Partial<VoiceFilter>) => setFilter((f) => ({ ...f, ...patch }));

  const play = useCallback((voiceId: string, url: string) => {
    audio.current?.pause();
    const a = new Audio(url);
    audio.current = a;
    a.onended = () => setPlaying((p) => (p === voiceId ? null : p));
    setPlaying(voiceId);
    a.play().catch(() => setPlaying(null));
  }, []);

  const preview = async (v: VoiceCard, confirmed = false) => {
    if (playing === v.id) {
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    setBusy(v.id);
    const r = await previewVoiceAction(v.id, confirmed);
    setBusy(null);
    if (!r.ok) {
      if (r.reason === "confirm" && typeof r.confirmInr === "number") setConfirm({ inr: r.confirmInr, run: () => void preview(v, true) });
      else toast(r.error, "error");
      return;
    }
    if (r.data?.url) play(v.id, r.data.url);
    else if (r.data?.jobId) setWaiting({ voiceId: v.id, jobId: r.data.jobId });
  };

  usePoll(
    async () => {
      if (!waiting) return;
      const job = await fetchJob(waiting.jobId);
      if (!job || job.status === "queued" || job.status === "running") return;
      const w = waiting;
      setWaiting(null);
      if (job.status !== "done") {
        toast(job.errorWhat ?? "The preview could not be made. Try again.", "error");
        return;
      }
      const u = await previewUrlAction(w.voiceId);
      if (!u.ok || !u.data) return toast(u.ok ? "The preview is not ready yet." : u.error, "error");
      setVoices((all) => all.map((x) => (x.id === w.voiceId ? { ...x, hasPreview: true } : x)));
      play(w.voiceId, u.data.url);
    },
    POLL_MS,
    Boolean(waiting),
  );

  usePoll(
    async () => {
      if (!refreshJob) return;
      const job = await fetchJob(refreshJob);
      if (!job || job.status === "queued" || job.status === "running") return;
      setRefreshJob(null);
      if (job.status === "done") {
        toast(typeof job.result?.summary === "string" ? job.result.summary : "Voice list updated.");
        router.refresh();
      } else toast(job.errorWhat ?? "Could not fetch the voice list. Try again.", "error");
    },
    POLL_MS,
    Boolean(refreshJob),
  );

  const favourite = async (v: VoiceCard) => {
    const on = !v.favourite;
    setVoices((all) =>
      all.map((x) => (x.id === v.id ? { ...x, favourite: on } : x)).sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name)),
    );
    const r = await favouriteAction(v.id, on);
    if (!r.ok) {
      setVoices((all) => all.map((x) => (x.id === v.id ? { ...x, favourite: !on } : x)));
      toast(r.error, "error");
    }
  };

  const refresh = async () => {
    const r = await refreshVoicesAction();
    if (!r.ok) return toast(r.error, "error");
    if (r.data) setRefreshJob(r.data.jobId);
  };

  const remove = async () => {
    if (!removing) return;
    setDeleting(true);
    const r = await deleteVoiceAction(removing.id);
    setDeleting(false);
    if (!r.ok) return toast(r.error, "error");
    if (playing === removing.id) audio.current?.pause();
    setVoices((all) => all.filter((x) => x.id !== removing.id));
    setRemoving(null);
    toast("Voice deleted.");
  };

  const previewCost = (v: VoiceCard) =>
    planVoiceCost({
      provider: v.provider,
      chars: PREVIEW_SENTENCE[v.language].length,
      prices: money.prices,
      freeCharsLeft: v.provider === "google_chirp" ? money.googleFreeLeft : 0,
      confirmOverInr: money.confirmOverInr,
    });

  const filters = (
    <div className={cn("flex-col gap-3 sm:flex", showFilters ? "flex" : "hidden")}>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <input className={inputClass} placeholder="Search voices" aria-label="Search voices" value={filter.q} onChange={(e) => set({ q: e.target.value })} />
        <select className={inputClass} aria-label="Language" value={filter.language} onChange={(e) => set({ language: e.target.value })}>
          <option value="">All languages</option>
          {Object.entries(LANGUAGE_LABELS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select className={inputClass} aria-label="Accent" value={filter.accent} onChange={(e) => set({ accent: e.target.value })}>
          <option value="">All accents</option>
          {accents.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Categories">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={filter.category === c}
            onClick={() => set({ category: filter.category === c ? "" : c })}
            className={cn(
              "min-h-11 rounded-full border px-3 text-sm",
              filter.category === c
                ? "border-indigo-600 bg-indigo-600/10 text-indigo-700 dark:text-indigo-300"
                : "border-zinc-200 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800",
            )}
          >
            {c}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Voice groups" items={TABS} active={filter.tab} onChange={(id) => set({ tab: id as VoiceTab })} />
        <div className="flex gap-2">
          <Button variant="secondary" className="sm:hidden" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden /> Filters
          </Button>
          {isOwner && connections.elevenlabs ? (
            <Button variant="secondary" onClick={refresh} loading={Boolean(refreshJob)}>
              <RefreshCw className="h-4 w-4" aria-hidden /> Refresh list
            </Button>
          ) : null}
        </div>
      </div>
      {filters}

      {list.length === 0 ? (
        <EmptyState
          text={isFiltered(filter) ? "No voice matches. Clear the filters." : "No voices yet."}
          action={
            isFiltered(filter) ? (
              <Button variant="secondary" onClick={() => setFilter(NO_FILTER)}>
                Clear the filters
              </Button>
            ) : null
          }
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Voices">
          {list.map((v) => {
            const cost = previewCost(v);
            const making = waiting?.voiceId === v.id;
            return (
              <li key={v.id} className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-start gap-3">
                  <VoiceOrb name={v.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{v.name}</p>
                    <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {[v.style, v.accent].filter(Boolean).join(" • ") || PROVIDERS[v.provider].label}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => favourite(v)}
                    aria-pressed={v.favourite}
                    aria-label={v.favourite ? `Remove ${v.name} from favourites` : `Mark ${v.name} as favourite`}
                    className="-m-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Star className={cn("h-5 w-5", v.favourite ? "fill-amber-500 text-amber-500" : "text-zinc-400")} aria-hidden />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill>{LANGUAGE_LABELS[v.language]}</Pill>
                  <ProviderBadge paid={v.isPaid} />
                  {v.isClone ? <Pill tone="indigo">Your voice</Pill> : null}
                  {v.category ? <span className="text-xs text-zinc-500 dark:text-zinc-400">{v.category}</span> : null}
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => preview(v)} disabled={busy === v.id || making} aria-label={`Preview ${v.name}`}>
                    {busy === v.id || making ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : playing === v.id ? (
                      <Pause className="h-4 w-4" aria-hidden />
                    ) : (
                      <Play className="h-4 w-4" aria-hidden />
                    )}
                    {making ? "Making preview…" : playing === v.id ? "Stop" : "Preview"}
                  </Button>
                  {cost.paid && !v.hasPreview ? <CostTag inr={cost.estimateInr} /> : null}
                  {isOwner && v.isClone ? (
                    <Button variant="ghost" size="sm" onClick={() => setRemoving(v)} aria-label={`Delete ${v.name}`}>
                      <Trash2 className="h-4 w-4" aria-hidden /> Delete voice
                    </Button>
                  ) : null}
                  <Link
                    href={`/voice?voice=${v.id}`}
                    className="ml-auto inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
                  >
                    Use
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {missing.length && filter.tab !== "free" && filter.tab !== "mine" ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {missing.map((p) => (
            <NotConnected key={p} isOwner={isOwner} what={PROVIDERS[p].label} />
          ))}
        </div>
      ) : null}

      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title="Delete this voice?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove} loading={deleting}>
              Delete voice
            </Button>
          </>
        }
      >
        <p className="text-sm">
          This removes {removing?.name ?? "the voice"}, its recording and its preview. Voiceovers already made with it stay until they are cleaned up.
        </p>
      </Dialog>
      <Dialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title="Confirm the cost"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const run = confirm?.run;
                setConfirm(null);
                run?.();
              }}
            >
              Yes, spend about {formatINR(confirm?.inr ?? 0)}
            </Button>
          </>
        }
      >
        <p className="text-sm">This preview costs about {formatINR(confirm?.inr ?? 0)} from this month&apos;s limit. It is made once and kept.</p>
      </Dialog>
    </div>
  );
}
