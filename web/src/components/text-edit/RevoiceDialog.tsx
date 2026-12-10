"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, CostTag, Dialog, NotConnected, inputClass, useToast } from "@/components/ui";
import { JobProgress } from "@/components/jobs/JobProgress";
import { revoiceAction, putRevoiceInAction } from "@/app/(app)/edit-by-text/actions";
import { formatINR } from "@/lib/format";
import type { EditorData } from "@/lib/text-edits";
import type { TextEditState } from "@/lib/text-edit-ranges";
import { PROVIDERS, planVoiceCost, type VoiceProvider } from "@/lib/voice-core";
import { retimePlan } from "@/lib/text-edit-ranges";
import { scenesFor, textOf } from "@/lib/text-edits-core";

/**
 * Re-voice one sentence (Phase 13): the sentence in an editable box, a voice, its cost (Free or ₹, checked against the
 * month's limit on the server), Make new audio → listen → Use it. In a built video it goes into the project voiceover
 * (Phase 5 one-line replacement) and the scenes under it need a rebuild.
 */

function scenesText(n: number[]): string {
  if (!n.length) return "";
  return n.length === 1 ? `scene ${n[0]}` : `scenes ${n[0]}–${n[n.length - 1]}`;
}

export function RevoiceDialog({
  open,
  onClose,
  data,
  state,
  sentence,
  onUsed,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  data: EditorData;
  state: TextEditState;
  sentence: [number, number] | null;
  onUsed: (s?: TextEditState) => void;
  onRefresh: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [voiceId, setVoiceId] = useState(data.defaultVoiceId ?? "");
  const [job, setJob] = useState<{ revoiceId: string; jobId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);
  useEffect(() => {
    if (open && sentence) {
      setText(textOf(data.words, state.fixes, sentence[0], sentence[1]));
      setJob(null);
      setConfirm(null);
      setVoiceId((v) => v || data.defaultVoiceId || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sentence?.[0], sentence?.[1]]);

  const voices = data.voices.filter((v) => v.language === data.edit.language);
  const voice = voices.find((v) => v.id === voiceId) ?? null;
  const plan = useMemo(
    () =>
      voice
        ? planVoiceCost({
            provider: voice.provider as VoiceProvider,
            chars: text.trim().length,
            prices: data.money.prices,
            freeCharsLeft: voice.provider === "google_chirp" ? data.money.googleFreeLeft : 0,
            confirmOverInr: data.money.confirmOverInr,
          })
        : null,
    [voice, text, data.money],
  );
  const made = job ? data.revoices.find((r) => r.id === job.revoiceId) : null;
  const built = data.edit.source_kind === "render" && data.project;
  const span = sentence ? { s: data.words[sentence[0]]!.s, e: data.words[sentence[1]]!.e } : null;
  const scenes = built && span ? scenesFor(data.project!.scenes, span.s, span.e) : [];
  const blockedPaid = Boolean(plan?.paid && data.money.paidBlocked);

  const make = async (confirmed: boolean) => {
    if (!sentence || !voice) return;
    setBusy(true);
    const r = await revoiceAction(data.edit.id, { from: sentence[0], to: sentence[1], text: text.trim(), voiceId: voice.id, confirmed });
    setBusy(false);
    if (!r.ok) {
      if (r.reason === "confirm") return setConfirm(r.estimateInr ?? plan?.estimateInr ?? 0);
      toast(r.error, "error");
      return;
    }
    setConfirm(null);
    setJob(r.data);
    onRefresh();
  };

  const use = async () => {
    if (!job) return;
    setBusy(true);
    const r = await putRevoiceInAction(data.edit.id, job.revoiceId);
    setBusy(false);
    toast(r.ok ? (r.message ?? "Done.") : r.error, r.ok ? "ok" : "error");
    if (r.ok) {
      onUsed(r.data?.state);
      onClose();
    }
  };

  const fit = made && span && Number(made.duration_seconds) > 0 ? retimePlan(span.e - span.s, Number(made.duration_seconds)) : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Re-voice this sentence"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {made && (made.status === "ready" || made.status === "used") ? (
            <Button onClick={use} loading={busy} data-testid="revoice-use">
              Use it
            </Button>
          ) : (
            <Button onClick={() => void make(false)} loading={busy} disabled={!voice || !text.trim() || blockedPaid || Boolean(job && !made)} data-testid="revoice-make">
              Make new audio
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {built ? (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            This sentence belongs to a built video. Re-voicing it will re-time {scenesText(scenes) || "the scenes under it"} and rebuild them.
          </p>
        ) : null}
        <div>
          <label htmlFor="revoice-text" className="font-medium">
            Sentence to say
          </label>
          <textarea id="revoice-text" rows={3} maxLength={1000} className={`${inputClass} mt-1 w-full`} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        {voices.length === 0 ? (
          <NotConnected isOwner={false} what="Voices" />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="revoice-voice" className="font-medium">
              Voice
            </label>
            <select id="revoice-voice" className={inputClass} value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {PROVIDERS[v.provider as VoiceProvider]?.label ?? v.provider}
                  {v.isPaid ? " (paid)" : ""}
                </option>
              ))}
            </select>
            {plan ? <CostTag inr={plan.estimateInr} free={!plan.paid} /> : null}
          </div>
        )}
        {plan?.paid && data.money.line ? <p className={data.money.line.tone === "red" ? "text-accent" : "text-amber-600 dark:text-amber-400"}>{data.money.line.text}</p> : null}
        {confirm !== null ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            <p>This line costs about {formatINR(confirm)}. Make it?</p>
            <Button className="mt-2" variant="accent" onClick={() => void make(true)} loading={busy}>
              Yes, spend {formatINR(confirm)}
            </Button>
          </div>
        ) : null}
        {job && !made ? <p className="text-zinc-500">Starting…</p> : null}
        {job && made?.status === "making" ? <JobProgress jobId={job.jobId} initial={made.job} onFinished={onRefresh} /> : null}
        {made?.audioUrl ? (
          <div>
            <p className="font-medium">New line — {Number(made.duration_seconds).toFixed(1)} s</p>
            <audio controls src={made.audioUrl} className="mt-1 w-full" data-testid="revoice-audio" />
            {fit && !built ? (
              <p className="mt-1 text-zinc-500 dark:text-zinc-400">
                {fit.mode === "stretch"
                  ? "The picture under it is stretched or squeezed slightly to fit."
                  : fit.mode === "hold"
                    ? "The new line is longer: the last frame of the sentence is held."
                    : "The new line is shorter: the picture of the sentence is trimmed."}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
