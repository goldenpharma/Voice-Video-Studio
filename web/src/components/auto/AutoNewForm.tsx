"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import { Button, Card, CardHint, CardTitle, TextField, inputClass } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { LOOK_LABELS, LOOKS, type Look } from "@/lib/channels-core";
import { PROMPT_MAX, PROMPT_MIN } from "@/lib/auto/engine-core";
import { formatINR } from "@/lib/format";
import { autoScriptMaxTokens, claudeCostLine, estimateClaudeInr, type ClaudePrices } from "@/lib/claude-core";
import { targetWords } from "@/lib/auto/voice-check-core";
import { startAutoRunAction } from "@/app/(app)/auto/actions";

export type ChannelChoice = { id: string; name: string; slug: string; language: string; look: Look; voiceId: string | null; minutes: number; wordsPerMinute: number };
export type VoiceChoice = { id: string; name: string; provider: string; language: string; isPaid: boolean };

/** The voices that speak the channel's language (a Tamil video read by an English voice can never pass the check). */
export function voicesFor(channel: ChannelChoice | null, voices: VoiceChoice[]): VoiceChoice[] {
  const lang = channel?.language === "ta" ? "ta" : "en-US";
  return voices.filter((v) => v.language === lang);
}

/**
 * Channel default voice if it can be used, else the first free Kokoro voice, else the first free voice — always in
 * the channel's language. Tamil has no free voice, so a Tamil channel gets its first Tamil voice (Sarvam first, the
 * owner's usual Tamil voice), shown as paid.
 */
export function defaultVoiceFor(channel: ChannelChoice | null, voices: VoiceChoice[]): string | null {
  const own = voicesFor(channel, voices);
  if (channel?.voiceId && own.some((v) => v.id === channel.voiceId)) return channel.voiceId;
  return (
    own.find((v) => v.provider === "kokoro")?.id ??
    own.find((v) => !v.isPaid)?.id ??
    own.find((v) => v.provider === "sarvam")?.id ??
    own[0]?.id ??
    null
  );
}

export function AutoNewForm({ channels, voices, capInr, claudePrices }: { channels: ChannelChoice[]; voices: VoiceChoice[]; capInr: number; claudePrices: ClaudePrices | null }) {
  const ids = { prompt: useId(), voice: useId(), look: useId() };
  const [prompt, setPrompt] = useState("");
  const [channelId, setChannelId] = useState<string>(channels[0]?.id ?? "");
  const channel = useMemo(() => channels.find((c) => c.id === channelId) ?? null, [channels, channelId]);
  const [minutes, setMinutes] = useState(String(channels[0]?.minutes ?? 8));
  const [voiceId, setVoiceId] = useState<string | null>(() => defaultVoiceFor(channels[0] ?? null, voices));
  const [look, setLook] = useState<Look>(channels[0]?.look ?? "doodle");
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [pending, start] = useTransition();

  const pickChannel = (c: ChannelChoice) => {
    setChannelId(c.id);
    setMinutes(String(c.minutes));
    setVoiceId(defaultVoiceFor(c, voices));
    setLook(c.look);
  };
  const voice = voices.find((v) => v.id === voiceId) ?? null;
  const chars = prompt.trim().length;
  // The script is written by Claude in one call: its cost before the run starts (conventions C8).
  const scriptInr = claudePrices
    ? estimateClaudeInr({ promptChars: chars + 8000, maxTokens: autoScriptMaxTokens(targetWords(Number(minutes) || 1, channel?.wordsPerMinute ?? 179)) }, claudePrices)
    : null;

  const submit = () =>
    start(async () => {
      setError(null);
      if (chars < PROMPT_MIN) return setError({ field: "prompt", text: `Describe the video in at least ${PROMPT_MIN} characters.` });
      try {
        const r = await startAutoRunAction({ prompt, channelId, targetMinutes: Number(minutes), voiceId, look });
        // On success the action opens the run page; only a refusal comes back here.
        if (r && !r.ok) setError({ field: r.field, text: r.error });
      } catch (e) {
        // The run page opens by a redirect, which arrives here as a thrown signal: let it through.
        if (e && typeof e === "object" && "digest" in e && String((e as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
        setError({ text: "Could not start. Check your internet and try again; if a run did start, it is listed under Videos from a prompt." });
      }
    });

  return (
    <form
      className="grid gap-4 lg:grid-cols-[2fr_1fr]"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="space-y-4">
        <Card>
          <CardTitle>Your idea</CardTitle>
          <CardHint>One or two sentences are enough, for example “Every failed LG phone explained”.</CardHint>
          <label htmlFor={ids.prompt} className="sr-only">
            Your idea
          </label>
          <textarea
            id={ids.prompt}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={PROMPT_MAX}
            rows={5}
            required
            aria-invalid={error?.field === "prompt" ? true : undefined}
            className={cn(inputClass, "mt-3 min-h-32 py-2")}
            placeholder="What should the video be about?"
          />
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {chars.toLocaleString("en-IN")} of {PROMPT_MAX.toLocaleString("en-IN")} characters
          </p>
          {error?.field === "prompt" ? <p className="mt-1 text-sm text-accent">{error.text}</p> : null}
        </Card>

        <Card>
          <CardTitle>Channel</CardTitle>
          <CardHint>The video follows this channel&apos;s rules, length and look.</CardHint>
          <div role="radiogroup" aria-label="Channel" className="mt-3 grid gap-2 sm:grid-cols-2">
            {channels.map((c) => {
              const selected = c.id === channelId;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => pickChannel(c)}
                  className={cn(
                    "min-h-11 rounded-lg border px-3 py-2 text-left text-sm",
                    selected ? "border-indigo-500 bg-indigo-600/10" : "border-zinc-200 hover:border-indigo-400 dark:border-zinc-800",
                  )}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
          {error?.field === "channelId" ? <p className="mt-2 text-sm text-accent">{error.text}</p> : null}
        </Card>

        <Card className="grid gap-4 sm:grid-cols-3">
          <TextField
            label="Length (minutes)"
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            step={1}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            hint={channel ? `${channel.name} default` : undefined}
            error={error?.field === "targetMinutes" ? error.text : null}
          />
          <div>
            <label htmlFor={ids.voice} className="mb-1 block text-sm font-medium">
              Voice
            </label>
            <select id={ids.voice} className={inputClass} value={voiceId ?? ""} onChange={(e) => setVoiceId(e.target.value || null)}>
              {voicesFor(channel, voices).length === 0 ? <option value="">No voices in this channel&apos;s language yet</option> : null}
              {voicesFor(channel, voices).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.isPaid ? " (paid)" : " (free)"}
                </option>
              ))}
            </select>
            {error?.field === "voiceId" ? <p className="mt-1 text-sm text-accent">{error.text}</p> : null}
          </div>
          <div>
            <label htmlFor={ids.look} className="mb-1 block text-sm font-medium">
              Look
            </label>
            <select id={ids.look} className={inputClass} value={look} onChange={(e) => setLook(e.target.value as Look)}>
              {LOOKS.map((l) => (
                <option key={l} value={l}>
                  {LOOK_LABELS[l]}
                </option>
              ))}
            </select>
          </div>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardTitle>Cost</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            <li className="flex justify-between gap-2">
              <span>Spend limit for this video</span>
              <span className="tabular-nums font-medium">{formatINR(capInr)}</span>
            </li>
            <li className="flex justify-between gap-2">
              <span>Script by Claude</span>
              <span className="text-right tabular-nums font-medium">{scriptInr === null ? "Not known yet" : claudeCostLine(scriptInr)}</span>
            </li>
            <li className="flex justify-between gap-2">
              <span>{voice?.isPaid ? "Paid voice" : "Free voice"}</span>
              <span className="tabular-nums font-medium">{voice?.isPaid ? "Paid per character" : formatINR(0)}</span>
            </li>
          </ul>
          <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">
            Claude and any paid step count towards the limit. Anything that would go over it stops first. The owner can change the limit in Settings.
          </p>
        </Card>
        <Card>
          <CardTitle>What happens next</CardTitle>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            Each step is tried up to 3 times. If one still fails, the run stops and you get a message. Nothing is scheduled or published until you say yes.
          </p>
          {error && !error.field ? <p className="mt-3 text-sm text-accent">{error.text}</p> : null}
          <Button type="submit" loading={pending} className="mt-4 w-full">
            <Sparkles className="h-4 w-4" aria-hidden />
            Start
          </Button>
        </Card>
      </div>
    </form>
  );
}
