"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The voice's wavy line (and the music's, thin, with its fades) drawn on a canvas from the precomputed peaks file
 * (20 points a second) — the browser never downloads the WAV for drawing (keeps Supabase data transfer low).
 * Only the part on screen is drawn; pauses in the voice are shaded (cuts may only go there, rule 17).
 */

export type Peaks = { perSecond: number; peaks: number[] };

/** Loads the peaks file once; falls back to the 400 points kept with the voiceover. */
export function usePeaks(url: string | null, inline: number[] | null, duration: number): Peaks | null {
  const [peaks, setPeaks] = useState<Peaks | null>(() => (inline && inline.length && duration > 0 ? { perSecond: inline.length / duration, peaks: inline } : null));
  useEffect(() => {
    if (!url) return;
    let gone = false;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { per_second?: number; peaks?: number[] } | null) => {
        if (!gone && j && Array.isArray(j.peaks) && Number(j.per_second) > 0) setPeaks({ perSecond: Number(j.per_second), peaks: j.peaks.map(Number) });
      })
      .catch(() => null);
    return () => {
      gone = true;
    };
  }, [url]);
  return peaks;
}

type Props = {
  scrollLeft: number;
  width: number;
  height: number;
  pxPerSec: number;
  duration: number;
  pauses: [number, number][];
  voice: Peaks | null;
  music: { on: boolean; peaks: Peaks | null; fadeIn: number; fadeOut: number; underDb: number } | null;
};

export function Waveform({ scrollLeft, width, height, pxPerSec, duration, pauses, voice, music }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || width <= 0) return;
    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const dark = document.documentElement.classList.contains("dark");
    const t0 = scrollLeft / pxPerSec;
    const t1 = (scrollLeft + width) / pxPerSec;
    const x = (t: number) => (t - t0) * pxPerSec;
    // Pause bands.
    g.fillStyle = dark ? "rgba(99,102,241,0.22)" : "rgba(79,70,229,0.12)";
    for (const [a, b] of pauses) if (b >= t0 && a <= t1) g.fillRect(x(a), 0, Math.max(1, (b - a) * pxPerSec), height);
    const mid = music?.on ? height * 0.42 : height / 2;
    const amp = mid - 2;
    if (voice && voice.peaks.length) {
      g.fillStyle = dark ? "#a5b4fc" : "#4f46e5";
      const step = Math.max(1, Math.floor(voice.perSecond / Math.max(1, pxPerSec)));
      const from = Math.max(0, Math.floor(t0 * voice.perSecond));
      const to = Math.min(voice.peaks.length, Math.ceil(Math.min(t1, duration) * voice.perSecond));
      for (let k = from; k < to; k += step) {
        let v = 0;
        for (let j = k; j < Math.min(to, k + step); j++) v = Math.max(v, voice.peaks[j]!);
        const h = Math.max(1, v * amp);
        g.fillRect(x(k / voice.perSecond), mid - h, Math.max(1, (step / voice.perSecond) * pxPerSec - (pxPerSec > 20 ? 1 : 0)), h * 2);
      }
    } else {
      g.fillStyle = dark ? "#52525b" : "#d4d4d8";
      g.fillRect(0, mid - 0.5, width, 1);
    }
    if (music?.on) {
      // The music sits under the voice: a thin line whose height follows its level and fades.
      const base = height - 6;
      const level = Math.max(0.15, Math.min(1, (music.underDb + 30) / 20));
      g.strokeStyle = dark ? "#fbbf24" : "#d97706";
      g.lineWidth = 1;
      g.beginPath();
      const pts = Math.max(2, Math.ceil(width / 3));
      for (let k = 0; k <= pts; k++) {
        const t = t0 + ((t1 - t0) * k) / pts;
        if (t > duration) break;
        const fade = Math.min(1, music.fadeIn > 0 ? t / music.fadeIn : 1, music.fadeOut > 0 ? (duration - t) / music.fadeOut : 1);
        const p = music.peaks ? (music.peaks.peaks[Math.floor((t * music.peaks.perSecond) % Math.max(1, music.peaks.peaks.length))] ?? 0.5) : 0.6;
        const y = base - Math.max(0, fade) * level * p * 8;
        if (k === 0) g.moveTo(x(t), y);
        else g.lineTo(x(t), y);
      }
      g.stroke();
    }
  }, [scrollLeft, width, height, pxPerSec, duration, pauses, voice, music]);
  return <canvas ref={ref} aria-hidden className="block" style={{ width, height }} data-testid="waveform" />;
}
