/**
 * Phase 12 — the timeline's arithmetic (pure; tested): zoom between "fit" and 1 s = 120 px, which items are inside
 * the visible window (only those are drawn, so a 600-scene video scrolls smoothly), and where a dragged cut snaps.
 */
import { cutPoints } from "@/lib/timings-core";

export const MAX_PX_PER_SEC = 120;
export const MIN_PX_PER_SEC = 0.5;

/** Pixels per second for the zoom slider (0 = whole video fits, 100 = 120 px per second), on a log scale. */
export function zoomToPx(value: number, fit: number): number {
  const lo = Math.max(MIN_PX_PER_SEC, Math.min(fit, MAX_PX_PER_SEC));
  const v = Math.min(100, Math.max(0, value)) / 100;
  return lo * Math.pow(MAX_PX_PER_SEC / lo, v);
}

export function pxToZoom(px: number, fit: number): number {
  const lo = Math.max(MIN_PX_PER_SEC, Math.min(fit, MAX_PX_PER_SEC));
  if (MAX_PX_PER_SEC <= lo) return 100;
  return Math.round((Math.log(Math.max(lo, Math.min(px, MAX_PX_PER_SEC)) / lo) / Math.log(MAX_PX_PER_SEC / lo)) * 100);
}

/** The time window on screen (with a margin either side so fast scrolling never shows a blank). */
export function visibleWindow(scrollLeft: number, width: number, pxPerSec: number, margin = 300): { t0: number; t1: number } {
  return { t0: Math.max(0, (scrollLeft - margin) / pxPerSec), t1: (scrollLeft + width + margin) / pxPerSec };
}

/** First index whose end is after `t` (items sorted by start, not overlapping). */
function firstAfter<T>(items: T[], t: number, end: (x: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (end(items[mid]!) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The items overlapping [t0, t1] — a binary search, then a short walk (items in time order). */
export function inWindow<T>(items: T[], t0: number, t1: number, start: (x: T) => number, end: (x: T) => number): T[] {
  const out: T[] = [];
  for (let k = firstAfter(items, t0, end); k < items.length; k++) {
    const x = items[k]!;
    if (start(x) > t1) break;
    out.push(x);
  }
  return out;
}

/** The cut a drag drops on: the nearest pause's cut point within `reachSec`, or null (cuts only go on pauses). */
export function nearestCut(t: number, pauses: [number, number][], reachSec: number): number | null {
  let best: number | null = null;
  for (const c of cutPoints(pauses)) if (Math.abs(c - t) <= reachSec && (best === null || Math.abs(c - t) < Math.abs(best - t))) best = c;
  return best;
}

/** The scene playing at `t`. */
export function sceneAt<T extends { t0: number; t1: number }>(scenes: T[], t: number): T | null {
  return scenes.find((s) => t >= s.t0 && t < s.t1) ?? (scenes.length && t >= scenes[scenes.length - 1]!.t1 ? scenes[scenes.length - 1]! : null);
}

/** "1:14" or "1:14.3" when zoomed in. */
export function timeText(t: number, tenths = false): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return tenths ? `${m}:${r.toFixed(1).padStart(4, "0")}` : `${m}:${String(Math.floor(r)).padStart(2, "0")}`;
}
