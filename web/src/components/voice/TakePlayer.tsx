"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Check, Download, Pause, Play } from "lucide-react";
import { Button, Card, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatDuration, formatExpiresIn } from "@/lib/format";
import type { TakeView } from "@/lib/voice-takes";
import { chooseTakeAction, takeAudioAction } from "@/app/(app)/voice/actions";
import { Waveform } from "./Waveform";

/** Full-take player with waveform, downloads and (in a project) "Use this voiceover". */
export function TakePlayer({ take, inProject, onChosen }: { take: TakeView; inProject: boolean; onChosen: () => void }) {
  const toast = useToast();
  const audio = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [pending, start] = useTransition();

  useEffect(() => {
    setUrl(null);
    setPlaying(false);
    setProgress(0);
  }, [take.id, take.duration]);

  const ensureUrl = async (): Promise<string | null> => {
    if (url) return url;
    const r = await takeAudioAction({ takeId: take.id, which: "mp3" });
    if (!r.ok || !r.data) {
      toast(r.ok ? "This file is gone." : r.error, "error");
      return null;
    }
    setUrl(r.data.url);
    return r.data.url;
  };

  const toggle = () =>
    start(async () => {
      const a = audio.current;
      if (!a) return;
      if (playing) {
        a.pause();
        return;
      }
      const u = await ensureUrl();
      if (!u) return;
      if (a.src !== u) a.src = u;
      await a.play().catch(() => toast("Could not play the audio.", "error"));
    });

  const [downloaded, setDownloaded] = useState(Boolean(take.downloadedAt));
  useEffect(() => setDownloaded(Boolean(take.downloadedAt)), [take.id, take.downloadedAt]);

  const download = (which: "mp3" | "wav") =>
    start(async () => {
      const r = await takeAudioAction({ takeId: take.id, which, download: true });
      if (r.ok && r.data) {
        saveFile(r.data.url);
        setDownloaded(true);
      } else if (!r.ok) toast(r.error, "error");
    });

  const choose = () =>
    start(async () => {
      const r = await chooseTakeAction(take.id);
      if (r.ok) {
        toast(r.message ?? "Chosen.", "ok");
        onChosen();
      } else toast(r.error, "error");
    });

  const exp = downloaded ? formatExpiresIn(take.expiresAt) : { text: "Kept until you download it", soon: false };
  return (
    <Card className="space-y-3" data-testid="take-player">
      <div className="flex items-center gap-3">
        <Button variant="primary" aria-label={playing ? "Pause" : "Play the full voiceover"} onClick={toggle} disabled={pending} className="w-11 px-0">
          {playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="h-5 w-5" aria-hidden />}
        </Button>
        <div className="min-w-0 flex-1">
          <Waveform
            peaks={take.peaks}
            progress={progress}
            onSeek={(f) => {
              const a = audio.current;
              if (a && a.duration) a.currentTime = f * a.duration;
            }}
          />
        </div>
        <span className="tabular-nums text-sm text-zinc-500 dark:text-zinc-400">{formatDuration(take.duration ?? 0)}</span>
      </div>
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setProgress(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => download("mp3")} disabled={pending}>
          <Download className="h-4 w-4" aria-hidden /> Download MP3
        </Button>
        <Button variant="secondary" onClick={() => download("wav")} disabled={pending}>
          <Download className="h-4 w-4" aria-hidden /> Download WAV
        </Button>
        {inProject ? (
          take.chosen ? (
            <span className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-green-700 dark:text-green-400">
              <Check className="h-4 w-4" aria-hidden /> Chosen for this video
            </span>
          ) : (
            <Button onClick={choose} disabled={pending}>
              Use this voiceover
            </Button>
          )
        ) : null}
        {exp ? <span className={cn("text-xs", exp.soon ? "text-amber-600 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400")}>{exp.text}</span> : null}
      </div>
    </Card>
  );
}

/** Saves the file through a link (a pop-up opened after a wait is often blocked, and an MP3 would just play). */
function saveFile(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
