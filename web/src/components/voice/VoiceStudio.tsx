"use client";

import { LimitLine } from "@/components/ui/LimitLine";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { History, Mic, Settings2, Trash2 } from "lucide-react";
import { Button, Card, CostTag, Dialog, ErrorState, NotConnected, ProgressBar, Slider, Tabs, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobButton } from "@/components/jobs/JobButton";
import { usePoll } from "@/components/jobs/usePoll";
import { POLL_MS } from "@/lib/jobs-core";
import { formatDate, formatDuration, formatExpiresIn, formatINR } from "@/lib/format";
import { splitParagraphs } from "@/lib/voice-chunking";
import {
  DEFAULT_VOICE_SETTINGS,
  LANGUAGE_LABELS,
  MAX_SCRIPT_CHARS,
  PROVIDERS,
  SLIDERS,
  applyPronunciations,
  planVoiceCost,
  scriptStats,
  type VoiceLanguage,
  type VoiceSettings,
} from "@/lib/voice-core";
import type { VoiceCard } from "@/lib/voices";
import type { VoiceMoneyInfo } from "@/lib/voice-money";
import type { TakeSummary, TakeView } from "@/lib/voice-takes";
import {
  deleteTakeAction,
  generateVoiceAction,
  listTakesAction,
  redoChunkAction,
  retryTakeAction,
  type PronunciationRow,
} from "@/app/(app)/voice/actions";
import { VoiceOrb } from "./VoiceOrb";
import { ProviderBadge, VoicePickerDialog } from "./VoicePickerDialog";
import { ParagraphList } from "./ParagraphList";
import { TakePlayer } from "./TakePlayer";
import { PronunciationsDialog } from "./PronunciationsDialog";

export type VoiceStudioProps = {
  isOwner: boolean;
  workerOn: boolean;
  voices: VoiceCard[];
  initialVoiceId: string | null;
  initialLanguage: VoiceLanguage;
  initialText: string;
  projectId: string | null;
  channelId: string | null;
  brandTerms: string[];
  pronunciations: PronunciationRow[];
  money: VoiceMoneyInfo;
  history: TakeSummary[];
  initialTake: TakeView | null;
  wpm: number;
};

const grouped = new Intl.NumberFormat("en-IN");

async function fetchTake(id: string): Promise<TakeView | null> {
  const res = await fetch(`/api/voice/takes/${id}`, { cache: "no-store" });
  if (!res.ok) return null;
  const data = (await res.json()) as { ok: boolean; take?: TakeView };
  return data.ok && data.take ? data.take : null;
}

function pickDefault(voices: VoiceCard[], id: string | null, language: VoiceLanguage): VoiceCard | null {
  const usable = voices.filter((v) => v.connected && v.language === language);
  return usable.find((v) => v.id === id) ?? usable.find((v) => !v.isPaid) ?? usable[0] ?? null;
}

export function VoiceStudio(props: VoiceStudioProps) {
  const toast = useToast();
  const [text, setText] = useState(props.initialText);
  const [language, setLanguage] = useState<VoiceLanguage>(props.initialLanguage);
  const [voice, setVoice] = useState<VoiceCard | null>(() => pickDefault(props.voices, props.initialVoiceId, props.initialLanguage));
  const [settings, setSettings] = useState<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
  const [take, setTake] = useState<TakeView | null>(props.initialTake);
  const [history, setHistory] = useState<TakeSummary[]>(props.history);
  const [prons, setProns] = useState<PronunciationRow[]>(props.pronunciations);
  const [panel, setPanel] = useState<"settings" | "history">("settings");
  const [sheet, setSheet] = useState(false);
  const [picker, setPicker] = useState(false);
  const [pronDialog, setPronDialog] = useState(false);
  const [confirm, setConfirm] = useState<{ inr: number; run: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const paragraphs = useMemo(() => splitParagraphs(text), [text]);
  const stats = useMemo(() => scriptStats(text, props.wpm), [text, props.wpm]);
  const spokenChars = useMemo(() => {
    const body = paragraphs.join("\n\n");
    return (settings.fixPronunciations ? applyPronunciations(body, prons) : body).length;
  }, [paragraphs, settings.fixPronunciations, prons]);
  const plan = useMemo(
    () =>
      voice
        ? planVoiceCost({ provider: voice.provider, chars: spokenChars, prices: props.money.prices, freeCharsLeft: props.money.googleFreeLeft, confirmOverInr: props.money.confirmOverInr })
        : null,
    [voice, spokenChars, props.money],
  );

  // The job decides while there is one: a stopped or failed job never leaves the take looking busy.
  const active = takeBusy(take);
  // The job is Done a moment before the joined take is saved: keep checking until it is.
  const saving = takeSaving(take);
  const refresh = useCallback(async () => {
    if (!take) return;
    const t = await fetchTake(take.id);
    if (t) setTake(t);
  }, [take]);
  usePoll(refresh, POLL_MS, active || saving);

  // The open take is in the address, so a reload (or a shared link) opens it again.
  useEffect(() => {
    showTakeInAddress(take?.id ?? null);
  }, [take?.id]);

  const reloadHistory = useCallback(async () => {
    const r = await listTakesAction(props.projectId);
    if (r.ok && r.data) setHistory(r.data);
  }, [props.projectId]);

  // When a take finishes, the history list picks up its length and delete time.
  const done = take && !active && !saving;
  useEffect(() => {
    if (done) void reloadHistory();
  }, [done, reloadHistory]);

  const tooLong = text.length > MAX_SCRIPT_CHARS;
  const paidBlocked = Boolean(voice?.isPaid && props.money.paidBlocked);

  const withConfirm = (inr: number, needs: boolean, run: () => void) => {
    if (needs) setConfirm({ inr, run });
    else run();
  };

  const generate = (confirmed = false) =>
    start(async () => {
      if (!voice) return;
      setError(null);
      const r = await generateVoiceAction({ script: text, voiceId: voice.id, language, settings: { ...settings }, projectId: props.projectId, confirmed });
      if (!r.ok) {
        if (r.reason === "confirm" && typeof r.confirmInr === "number") {
          setConfirm({ inr: r.confirmInr, run: () => generate(true) });
          return;
        }
        setError(r.error);
        return;
      }
      const t = await fetchTake(r.data!.takeId);
      setTake(t);
      setSheet(false);
      void reloadHistory();
    });

  const redo = (idx: number, confirmed = false) =>
    start(async () => {
      if (!take) return;
      const r = await redoChunkAction({ takeId: take.id, idx, confirmed });
      if (!r.ok) {
        if (r.reason === "confirm" && typeof r.confirmInr === "number") {
          setConfirm({ inr: r.confirmInr, run: () => redo(idx, true) });
          return;
        }
        toast(r.error, "error");
        return;
      }
      await refresh();
    });

  const retry = () =>
    start(async () => {
      if (!take) return;
      const r = await retryTakeAction(take.id);
      if (!r.ok) toast(r.error, "error");
      await refresh();
    });

  const openTake = (id: string) =>
    start(async () => {
      const t = await fetchTake(id);
      if (!t) {
        toast("That voiceover is not here.", "error");
        return;
      }
      setTake(t);
      setSheet(false);
    });

  const removeTake = (id: string) =>
    start(async () => {
      if (!window.confirm("Delete this take? Its audio files are deleted too.")) return;
      const r = await deleteTakeAction(id);
      if (!r.ok) {
        toast(r.error, "error");
        return;
      }
      if (take?.id === id) setTake(null);
      await reloadHistory();
    });

  const backToScript = () => {
    if (take) {
      setText(splitJoin(take));
      setLanguage(take.language);
      setSettings(take.settings);
      const v = props.voices.find((x) => x.id === take.voice?.id);
      if (v) setVoice(v);
    }
    setTake(null);
  };

  const redoCost = (chars: number): number | null => {
    const v = take?.voice ? props.voices.find((x) => x.id === take.voice!.id) : voice;
    if (!v || !v.isPaid) return null;
    return planVoiceCost({ provider: v.provider, chars, prices: props.money.prices, freeCharsLeft: props.money.googleFreeLeft, confirmOverInr: props.money.confirmOverInr }).estimateInr;
  };

  const settingsPanel = (
    <SettingsPanel
      voices={props.voices}
      voice={voice}
      language={language}
      settings={settings}
      onLanguage={(l) => {
        setLanguage(l);
        setVoice(pickDefault(props.voices, voice?.id ?? null, l));
      }}
      onSettings={setSettings}
      onPick={() => setPicker(true)}
      onPronunciations={() => setPronDialog(true)}
    />
  );
  const historyPanel = <HistoryPanel rows={history} openId={take?.id ?? null} onOpen={openTake} onDelete={removeTake} disabled={pending} />;
  const tabs = [
    { id: "settings", label: "Settings" },
    { id: "history", label: `History (${history.length})` },
  ];

  // ------------------------------------------------------------------ main area
  let main: React.ReactNode;
  if (take) {
    const job = take.job;
    const failed = job && (job.status === "failed" || job.status === "cancelled") && take.status !== "ready";
    main = (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1 text-sm text-zinc-500 dark:text-zinc-400">
            {take.voice ? `${take.voice.name} · ` : ""}
            {take.chunks.length} paragraphs{take.costInr > 0 ? ` · cost ${formatINR(take.costInr)}` : ""}
          </p>
          <Button variant="secondary" onClick={backToScript} disabled={active}>
            Edit script
          </Button>
        </div>
        {active && job ? (
          <ProgressBar value={job.percent} label={job.message ?? "Waiting for the worker…"} />
        ) : saving ? (
          <ProgressBar value={99} label="Saving the full voiceover…" />
        ) : null}
        {failed && job?.status === "cancelled" ? (
          <ErrorState
            reason="This voiceover was stopped before it finished."
            fix="Press Start again to make the unfinished paragraphs, or Edit script to change it first."
            onRetry={retry}
            retryLabel="Start again"
          />
        ) : failed && job ? (
          <ErrorState reason={job.errorWhat ?? "The voiceover did not finish."} fix={job.errorTry ?? undefined} onRetry={retry} />
        ) : null}
        {take.status === "ready" && take.hasFull ? <TakePlayer take={take} inProject={Boolean(props.projectId)} onChosen={refresh} /> : null}
        {take.status === "review" && !active ? (
          <p className="text-sm text-amber-700 dark:text-amber-400">Look at the paragraphs marked below. Accept them or press Redo to finish the voiceover.</p>
        ) : null}
        <ParagraphList takeId={take.id} chunks={take.chunks} busy={active || pending} redoCost={redoCost} onRedo={(i) => redo(i)} onChanged={refresh} />
      </div>
    );
  } else {
    main = (
      <div className="space-y-2">
        <label htmlFor="voice-script" className="sr-only">
          Script
        </label>
        <textarea
          id="voice-script"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste your script here…"
          className="min-h-[50vh] w-full resize-y rounded-xl border-0 bg-transparent p-2 text-base leading-relaxed outline-none ring-1 ring-zinc-200 focus:ring-2 focus:ring-indigo-500 dark:ring-zinc-800"
        />
        {!text.trim() ? <p className="text-sm text-zinc-500 dark:text-zinc-400">Tip: one blank line between paragraphs.</p> : null}
      </div>
    );
  }

  const bar = !take ? (
    <div className="sticky bottom-0 z-10 -mx-4 border-t border-zinc-200 bg-zinc-50/95 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 sm:mx-0 sm:rounded-xl sm:border">
      {tooLong ? <p className="mb-2 text-sm font-medium text-accent">This is very long. Split it into two takes.</p> : null}
      {voice?.isPaid && props.money.line ? (
        <LimitLine className="mb-2" tone={props.money.line.tone} text={props.money.line.text} />
      ) : null}
      {error ? (
        <p role="alert" className="mb-2 text-sm font-medium text-accent">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-zinc-600 dark:text-zinc-400" data-testid="script-stats">
          {grouped.format(stats.chars)} characters · {paragraphs.length} paragraph{paragraphs.length === 1 ? "" : "s"} · about {formatDuration(stats.seconds)}
        </p>
        {plan ? <CostTag inr={plan.estimateInr} free={!plan.paid} /> : null}
        {voice && !voice.connected ? (
          <NotConnected isOwner={props.isOwner} what={PROVIDERS[voice.provider].label} />
        ) : (
          <JobButton
            connected={props.workerOn}
            isOwner={props.isOwner}
            onClick={() => withConfirm(plan?.estimateInr ?? 0, Boolean(plan?.needsConfirm), () => generate(Boolean(plan?.needsConfirm)))}
            disabled={!voice || !text.trim() || tooLong || paidBlocked}
            loading={pending}
          >
            <Mic className="h-4 w-4" aria-hidden /> Generate voice
          </JobButton>
        )}
      </div>
    </div>
  ) : null;

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-4">
      <div className="min-w-0 space-y-3">
        <div className="lg:hidden">
          <Button variant="secondary" onClick={() => setSheet(true)} className="w-full">
            <Settings2 className="h-4 w-4" aria-hidden /> Voice settings{voice ? ` · ${voice.name}` : ""}
          </Button>
        </div>
        {main}
        {bar}
      </div>
      <aside className="hidden lg:block" aria-label="Voice settings and history">
        <Card className="sticky top-4 space-y-4">
          <Tabs label="Voice panel" items={tabs} active={panel} onChange={(id) => setPanel(id as "settings" | "history")} />
          {panel === "settings" ? settingsPanel : historyPanel}
        </Card>
      </aside>

      <Dialog open={sheet} onClose={() => setSheet(false)} title="Voice settings">
        <Tabs label="Voice panel" items={tabs} active={panel} onChange={(id) => setPanel(id as "settings" | "history")} />
        {panel === "settings" ? settingsPanel : historyPanel}
      </Dialog>
      <VoicePickerDialog open={picker} onClose={() => setPicker(false)} voices={props.voices} language={language} selectedId={voice?.id ?? null} onPick={setVoice} />
      <PronunciationsDialog open={pronDialog} onClose={() => setPronDialog(false)} channelId={props.channelId} rows={prons} brandTerms={props.brandTerms} onRows={setProns} />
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
        <p className="text-sm">This paid voice costs about {formatINR(confirm?.inr ?? 0)} from this month&apos;s limit. Go ahead?</p>
      </Dialog>
    </div>
  );
}

/** A voice job is still making this take. */
export function takeBusy(take: Pick<TakeView, "status" | "job"> | null): boolean {
  if (!take) return false;
  return take.job ? take.job.status === "queued" || take.job.status === "running" : take.status === "making";
}

/**
 * The job has finished but the joined take is not saved on the take yet (the app saves it right after the job
 * is marked Done). The screen keeps checking until it is, or the server gives up waiting (SAVE_GRACE_MS).
 */
export function takeSaving(take: Pick<TakeView, "status" | "job"> | null): boolean {
  return Boolean(take && take.job?.status === "done" && take.status === "making");
}

function showTakeInAddress(takeId: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if ((url.searchParams.get("take") ?? null) === takeId) return;
  if (takeId) url.searchParams.set("take", takeId);
  else url.searchParams.delete("take");
  window.history.replaceState(window.history.state, "", url.toString());
}

function splitJoin(take: TakeView): string {
  const out: string[] = [];
  let last = -1;
  for (const c of take.chunks) {
    if (c.paragraph === last) out[out.length - 1] += ` ${c.text}`;
    else out.push(c.text);
    last = c.paragraph;
  }
  return out.join("\n\n");
}

function SettingsPanel({
  voices,
  voice,
  language,
  settings,
  onLanguage,
  onSettings,
  onPick,
  onPronunciations,
}: {
  voices: VoiceCard[];
  voice: VoiceCard | null;
  language: VoiceLanguage;
  settings: VoiceSettings;
  onLanguage: (l: VoiceLanguage) => void;
  onSettings: (s: VoiceSettings) => void;
  onPick: () => void;
  onPronunciations: () => void;
}) {
  const sliders = voice ? PROVIDERS[voice.provider].sliders : [];
  const anyForLanguage = voices.some((v) => v.language === language && v.connected);
  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onPick}
        className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
        aria-label="Change voice"
      >
        {voice ? (
          <>
            <VoiceOrb name={voice.name} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{voice.name}</span>
              <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">{[voice.style, voice.accent].filter(Boolean).join(" • ") || PROVIDERS[voice.provider].label}</span>
            </span>
            <ProviderBadge paid={voice.isPaid} />
          </>
        ) : (
          <span className="text-sm text-zinc-500">{anyForLanguage ? "Pick a voice" : "No voice for this language yet. The owner can add the key in Settings."}</span>
        )}
      </button>
      <div>
        <label htmlFor="voice-language" className="mb-1 block text-sm font-medium">
          Language
        </label>
        <select
          id="voice-language"
          value={language}
          onChange={(e) => onLanguage(e.target.value as VoiceLanguage)}
          className="min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-700 dark:bg-zinc-950"
        >
          {(Object.keys(LANGUAGE_LABELS) as VoiceLanguage[]).map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_LABELS[l]}
            </option>
          ))}
        </select>
      </div>
      {sliders.map((s) => {
        const meta = SLIDERS[s];
        return (
          <Slider
            key={s}
            label={meta.label}
            min={meta.min}
            max={meta.max}
            step={meta.step}
            value={settings[s]}
            format={s === "speed" ? (v) => (v < 0.97 ? `Slower · ${v.toFixed(2)}` : v > 1.03 ? `Faster · ${v.toFixed(2)}` : "Normal") : undefined}
            onChange={(v) => onSettings({ ...settings, [s]: v })}
          />
        );
      })}
      <div className="flex items-center justify-between gap-2">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={settings.fixPronunciations} onChange={(e) => onSettings({ ...settings, fixPronunciations: e.target.checked })} />
          Fix pronunciations
        </label>
        <Button size="sm" variant="ghost" onClick={onPronunciations}>
          Edit list
        </Button>
      </div>
      <Slider label="Pause between paragraphs" min={0.2} max={0.8} step={0.05} value={settings.pause} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => onSettings({ ...settings, pause: v })} />
      <Button variant="ghost" onClick={() => onSettings(DEFAULT_VOICE_SETTINGS)}>
        Reset to defaults
      </Button>
    </div>
  );
}

function HistoryPanel({ rows, openId, onOpen, onDelete, disabled }: { rows: TakeSummary[]; openId: string | null; onOpen: (id: string) => void; onDelete: (id: string) => void; disabled: boolean }) {
  if (!rows.length) return <p className="text-sm text-zinc-500 dark:text-zinc-400">No takes yet. Your voiceovers appear here, newest first.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((t) => {
        const exp = t.keptUntilDownloaded ? { text: "Kept until you download it", soon: false } : formatExpiresIn(t.expiresAt);
        return (
          <li key={t.id} className={cn("flex items-start gap-2 rounded-lg p-2", t.id === openId && "bg-indigo-600/10")}>
            <button type="button" className="min-h-11 min-w-0 flex-1 text-left" onClick={() => onOpen(t.id)} disabled={disabled}>
              <span className="block truncate text-sm font-medium">
                <History className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                {t.firstWords || "Empty take"}
              </span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                {t.voiceName} · {formatDate(t.createdAt)}
                {t.duration ? ` · ${formatDuration(t.duration)}` : ""}
                {t.chosen ? " · Chosen" : ""}
              </span>
              {exp ? <span className={cn("block text-xs", exp.soon ? "text-amber-600 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400")}>{exp.text}</span> : null}
            </button>
            <Button size="sm" variant="ghost" aria-label="Delete take" onClick={() => onDelete(t.id)} disabled={disabled} className="w-11 px-0">
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

