"use client";

/** Simple waveform from the worker's peaks; the played part is coloured. Click to jump. */
export function Waveform({ peaks, progress, onSeek }: { peaks: number[]; progress: number; onSeek?: (fraction: number) => void }) {
  const n = Math.max(1, peaks.length);
  return (
    <svg
      viewBox={`0 0 ${n} 100`}
      preserveAspectRatio="none"
      className="h-16 w-full cursor-pointer"
      role="img"
      aria-label="Waveform of the voiceover"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek?.(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
      }}
    >
      {peaks.map((p, i) => {
        const h = Math.max(2, p * 96);
        return <rect key={i} x={i + 0.15} y={50 - h / 2} width={0.7} height={h} className={i / n <= progress ? "fill-indigo-500" : "fill-zinc-300 dark:fill-zinc-700"} />;
      })}
    </svg>
  );
}
