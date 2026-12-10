"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui";
import type { Segment } from "@/lib/text-edit-ranges";

/**
 * Plays the preview copy as the edited version: removed parts are jumped over while it plays, and a re-voiced
 * sentence plays its new line (the picture waits on that sentence). Nothing is cut here — the export does that.
 */

export type PlayerHandle = { playFrom: (t: number) => void; pause: () => void };

/** The segment the source time is in, or the next one after it. */
export function whereIs(segments: Segment[], t: number): { inside: Segment | null; next: Segment | null } {
  for (const g of segments) {
    if (t >= g.s - 0.005 && t < g.e - 0.02) return { inside: g, next: null };
    if (g.s > t) return { inside: null, next: g };
  }
  return { inside: null, next: null };
}

export const Player = forwardRef<PlayerHandle, {
  src: string | null;
  poster: string | null;
  hasVideo: boolean;
  segments: Segment[];
  lines: Record<string, string | null>;
  onTime: (t: number) => void;
}>(function Player({ src, poster, hasVideo, segments, lines, onTime }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const line = useRef<HTMLAudioElement | null>(null);
  const inLine = useRef<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const segs = useRef(segments);
  segs.current = segments;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const timeCb = useRef(onTime);
  timeCb.current = onTime;

  const stopLine = useCallback(() => {
    if (line.current) {
      line.current.onended = null;
      line.current.pause();
    }
    inLine.current = null;
  }, []);

  const tick = useCallback(() => {
    const v = video.current;
    if (!v || inLine.current) return;
    const t = v.currentTime;
    const { inside, next } = whereIs(segs.current, t);
    if (inside?.kind === "revoice") {
      const url = linesRef.current[inside.id];
      if (!url) {
        v.currentTime = inside.e;
        return;
      }
      inLine.current = inside.id;
      v.pause();
      v.currentTime = inside.s;
      const a = line.current ?? new Audio();
      line.current = a;
      a.src = url;
      a.onended = () => {
        inLine.current = null;
        if (video.current) {
          video.current.currentTime = inside.e + 0.001;
          void video.current.play();
        }
      };
      void a.play().catch(() => {
        inLine.current = null;
        v.currentTime = inside.e;
        void v.play();
      });
      return;
    }
    if (!inside) {
      if (next) v.currentTime = next.s;
      else {
        v.pause();
        return;
      }
    }
    timeCb.current(v.currentTime);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const loop = () => {
      tick();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [playing, tick]);

  useEffect(() => () => stopLine(), [stopLine]);

  useImperativeHandle(ref, () => ({
    playFrom: (t: number) => {
      const v = video.current;
      if (!v) return;
      stopLine();
      v.currentTime = Math.max(0, t);
      void v.play();
    },
    pause: () => {
      stopLine();
      video.current?.pause();
    },
  }));

  if (!src) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-xl bg-zinc-100 p-4 text-center text-sm text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
        The preview copy is not ready.
      </div>
    );
  }
  return (
    <div>
      <video
        ref={video}
        src={src}
        poster={poster ?? undefined}
        controls
        playsInline
        preload="metadata"
        className={hasVideo ? "aspect-video w-full rounded-xl bg-black" : "h-24 w-full rounded-xl bg-[rgb(250,249,246)]"}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          if (!inLine.current) setPlaying(false);
        }}
        onSeeked={() => timeCb.current(video.current?.currentTime ?? 0)}
        data-testid="edit-player"
      />
      <Button
        variant="secondary"
        className="mt-2 min-w-11"
        aria-label={playing ? "Pause" : "Play the edit"}
        onClick={() => {
          const v = video.current;
          if (!v) return;
          if (playing) {
            stopLine();
            v.pause();
            setPlaying(false);
          } else void v.play();
        }}
      >
        {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
        {playing ? "Pause" : "Play the edit"}
      </Button>
    </div>
  );
});
