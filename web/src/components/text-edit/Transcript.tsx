"use client";

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui";
import type { TextPause, TextWord } from "@/lib/text-edit-ranges";

/**
 * The transcript as flowing text in paragraphs (Phase 13). Cut words stay visible, struck through in grey, so they can
 * be restored; fillers are tinted amber; long pauses show as a small chip. Long recordings (10,000+ words) are drawn in
 * blocks of about 300 words, and only the blocks near the screen hold their words.
 */

export const BLOCK_WORDS = 300;
/** Pauses at least this long get a chip. */
export const CHIP_PAUSE = 0.8;

export type WordMarks = {
  cut: Uint8Array;
  selected: [number, number] | null;
  current: number;
  revoiced: Map<number, string>;
  found: Set<number>;
};

export type Block = { first: number; last: number; paragraphs: [number, number][] };

export function blocksOf(paragraphs: [number, number][], size = BLOCK_WORDS): Block[] {
  const out: Block[] = [];
  let cur: Block | null = null;
  for (const p of paragraphs) {
    if (!cur || cur.last - cur.first + 1 >= size) {
      cur = { first: p[0], last: p[1], paragraphs: [] };
      out.push(cur);
    }
    cur.paragraphs.push(p);
    cur.last = p[1];
  }
  return out;
}

function LazyBlock({ index, words, children, forceShow }: { index: number; words: number; children: () => ReactNode; forceShow: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(index === 0);
  const [height, setHeight] = useState(() => Math.ceil(words / 11) * 28 + 24);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setNear(Boolean(e?.isIntersecting)), { rootMargin: "1200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const show = near || forceShow;
  // While drawn, its height is remembered so the space stays the same when it is put away again.
  useEffect(() => {
    const el = ref.current;
    if (!show || !el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [show]);
  return (
    <div ref={ref} data-block={index} style={show ? undefined : { height }}>
      {show ? children() : null}
    </div>
  );
}

const Word = memo(function Word({ i, text, cut, filler, selected, current, revoiced, found }: { i: number; text: string; cut: boolean; filler: boolean; selected: boolean; current: boolean; revoiced: boolean; found: boolean }) {
  return (
    <span
      data-i={i}
      className={cn(
        "inline-block min-h-11 cursor-pointer rounded px-0.5 py-0.5 leading-[2.25rem] md:inline md:min-h-0 md:leading-8",
        cut && "text-zinc-400 line-through decoration-zinc-400 dark:text-zinc-500",
        !cut && filler && "bg-amber-500/20 text-amber-900 dark:text-amber-200",
        revoiced && !cut && "underline decoration-indigo-500 decoration-2 underline-offset-4",
        found && "ring-1 ring-indigo-400",
        current && "bg-indigo-600/20",
        selected && "bg-indigo-600 text-white dark:text-white",
      )}
    >
      {text}
    </span>
  );
});

function PauseChip({ p, keep }: { p: TextPause; keep: number | undefined }) {
  const len = p.e - p.s;
  return (
    <span className="mx-1 inline-block rounded-full bg-zinc-100 px-2 text-xs text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400" title="Pause">
      · {len.toFixed(1)} s{keep !== undefined && keep < len ? ` → ${keep.toFixed(1)} s` : ""} ·
    </span>
  );
}

export function Transcript({
  words,
  pauses,
  fixes,
  short,
  blocks,
  marks,
  showBlock,
  onPointer,
  tapToPlay = false,
  className,
}: {
  words: TextWord[];
  pauses: TextPause[];
  fixes: Record<string, string>;
  short: Record<string, number>;
  blocks: Block[];
  marks: WordMarks;
  showBlock: number | null;
  onPointer: (i: number, how: "down" | "over" | "shift") => void;
  /** Phone (read and play): a finished tap plays from the word; a finger that scrolls never seeks. */
  tapToPlay?: boolean;
  className?: string;
}) {
  const pauseAfter = useMemo(() => new Map(pauses.filter((p) => p.e - p.s >= CHIP_PAUSE).map((p) => [p.i, p])), [pauses]);
  const down = useRef(false);
  useEffect(() => {
    const up = () => {
      down.current = false;
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);
  const indexOf = (t: EventTarget | null): number | null => {
    const el = (t as HTMLElement | null)?.closest?.("[data-i]");
    const v = el?.getAttribute("data-i");
    return v === null || v === undefined ? null : Number(v);
  };
  const [a, b] = marks.selected ? (marks.selected[0] <= marks.selected[1] ? marks.selected : [marks.selected[1], marks.selected[0]]) : [-1, -2];
  return (
    <div
      className={cn("select-none text-base leading-8", className)}
      data-testid="transcript"
      onClick={(e) => {
        if (!tapToPlay) return;
        const i = indexOf(e.target);
        if (i !== null) onPointer(i, "down");
      }}
      onMouseDown={(e) => {
        if (tapToPlay) return;
        const i = indexOf(e.target);
        if (i === null) return;
        e.preventDefault();
        down.current = true;
        onPointer(i, e.shiftKey ? "shift" : "down");
      }}
      onMouseOver={(e) => {
        if (tapToPlay || !down.current) return;
        const i = indexOf(e.target);
        if (i !== null) onPointer(i, "over");
      }}

    >
      {blocks.map((blk, k) => (
        <LazyBlock key={blk.first} index={k} words={blk.last - blk.first + 1} forceShow={showBlock === k}>
          {() =>
            blk.paragraphs.map(([p0, p1]) => (
              <p key={p0} className="mb-4 break-words">
                {Array.from({ length: p1 - p0 + 1 }, (_, n) => {
                  const i = p0 + n;
                  const w = words[i]!;
                  const pause = pauseAfter.get(i);
                  return (
                    <span key={i}>
                      <Word
                        i={i}
                        text={fixes[String(i)] ?? w.w}
                        cut={Boolean(marks.cut[i])}
                        filler={Boolean(w.f)}
                        selected={i >= a && i <= b}
                        current={marks.current === i}
                        revoiced={marks.revoiced.has(i)}
                        found={marks.found.has(i)}
                      />
                      {pause && i < p1 ? <PauseChip p={pause} keep={short[String(i)]} /> : " "}
                    </span>
                  );
                })}
                {pauseAfter.get(p1) ? <PauseChip p={pauseAfter.get(p1)!} keep={short[String(p1)]} /> : null}
              </p>
            ))
          }
        </LazyBlock>
      ))}
    </div>
  );
}

/** Brings a word into view: its block is drawn first if it was off screen. */
export function scrollToWord(i: number, blocks: Block[], show: (k: number) => void): void {
  const k = blocks.findIndex((b) => i >= b.first && i <= b.last);
  if (k < 0) return;
  show(k);
  const go = (tries: number) => {
    const el = document.querySelector<HTMLElement>(`[data-i="${i}"]`);
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
    else if (tries > 0) requestAnimationFrame(() => go(tries - 1));
  };
  requestAnimationFrame(() => go(10));
}
