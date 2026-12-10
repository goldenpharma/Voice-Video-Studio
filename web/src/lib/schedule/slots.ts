/**
 * Publish times and the 6-hour rule (CLAUDE.md rule 11). Pure — safe for the browser and tests.
 *
 * - Default publish time 12:00 AM IST (rule 11). IST is UTC+5:30 all year (no daylight saving).
 * - Two videos on the same channel must be at least 6 hours apart; a clash names the other video and offers the
 *   next free slot, stepping forward in 6-hour blocks of the IST day: 12:00 AM, 6:00 AM, 12:00 PM, 6:00 PM (A16.1).
 * - A time in the past, or less than 30 minutes ahead, is refused (A16.2).
 * The server checks all of this again at approval, inside one database call per channel (race-safe).
 */

export const IST_OFFSET_MS = 330 * 60_000;
export const GAP_MS = 6 * 3600_000;
export const MIN_AHEAD_MS = 30 * 60_000;
const DAY_MS = 24 * 3600_000;

export type IstParts = { year: number; month: number; day: number; hour24: number; minute: number };

/** The IST calendar date and clock time of an instant. */
export function toIst(d: Date): IstParts {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), hour24: t.getUTCHours(), minute: t.getUTCMinutes() };
}

/** The instant for an IST date and time. Null for an impossible date (31/02) or time. */
export function fromIst(p: IstParts): Date | null {
  const { year, month, day, hour24, minute } = p;
  if (![year, month, day, hour24, minute].every(Number.isInteger)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour24 < 0 || hour24 > 23 || minute < 0 || minute > 59 || year < 2000 || year > 2100) return null;
  const ms = Date.UTC(year, month - 1, day, hour24, minute) - IST_OFFSET_MS;
  const back = toIst(new Date(ms));
  if (back.day !== day || back.month !== month || back.year !== year) return null;
  return new Date(ms);
}

/** 12-hour clock → 24-hour. */
export function to24(hour12: number, ampm: "AM" | "PM"): number {
  const h = hour12 % 12;
  return ampm === "PM" ? h + 12 : h;
}

export function to12(hour24: number): { hour12: number; ampm: "AM" | "PM" } {
  return { hour12: hour24 % 12 === 0 ? 12 : hour24 % 12, ampm: hour24 < 12 ? "AM" : "PM" };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "12/12/2026" (DD/MM/YYYY) → its parts, or null. */
export function parseDdMmYyyy(s: string): { year: number; month: number; day: number } | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(s);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  return fromIst({ year, month, day, hour24: 0, minute: 0 }) ? { year, month, day } : null;
}

export function ddMmYyyy(p: { year: number; month: number; day: number }): string {
  return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
}

/** "12:00 AM" (IST clock, no zone). */
export function clock12(d: Date): string {
  const p = toIst(d);
  const { hour12, ampm } = to12(p.hour24);
  return `${hour12}:${pad(p.minute)} ${ampm}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The date the way YouTube Studio's schedule box wants it: "Dec 12, 2026" (IST day). */
export function studioDate(d: Date): string {
  const p = toIst(d);
  return `${MONTHS[p.month - 1]} ${p.day}, ${p.year}`;
}

/** "12/12/2026 at 12:00 AM IST" */
export function istLine(d: Date): string {
  return `${ddMmYyyy(toIst(d))} at ${clock12(d)} IST`;
}

/** "That is 6:30 PM UTC the day before" */
export function utcLine(d: Date): string {
  const ist = toIst(d);
  const h = d.getUTCHours();
  const { hour12, ampm } = to12(h);
  const utcDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const istDay = Date.UTC(ist.year, ist.month - 1, ist.day);
  const when = utcDay < istDay ? " the day before" : utcDay > istDay ? " the day after" : " the same day";
  return `That is ${hour12}:${pad(d.getUTCMinutes())} ${ampm} UTC${when}`;
}

/** The default suggestion: the next 12:00 AM IST at least 30 minutes away. */
export function defaultPublishAt(now: Date): Date {
  const p = toIst(now);
  let at = fromIst({ ...p, hour24: 0, minute: 0 })!;
  while (at.getTime() < now.getTime() + MIN_AHEAD_MS) at = new Date(at.getTime() + DAY_MS);
  return at;
}

/** Refused times, in plain words (null when fine). */
export function timeProblem(at: Date, now: Date): string | null {
  if (!Number.isFinite(at.getTime())) return "Pick a date and time.";
  if (at.getTime() <= now.getTime()) return "That time has passed. Pick a time in the future.";
  if (at.getTime() < now.getTime() + MIN_AHEAD_MS) return "Pick a time at least 30 minutes from now.";
  return null;
}

export type Busy = { at: Date; title: string; projectId?: string | null; source: "studio" | "youtube" };

/** The nearest other video less than 6 hours away (either side), or null. */
export function findClash(at: Date, busy: Busy[], ownProjectId?: string | null): Busy | null {
  let best: Busy | null = null;
  for (const b of busy) {
    if (ownProjectId && b.projectId === ownProjectId) continue;
    const d = Math.abs(b.at.getTime() - at.getTime());
    if (d < GAP_MS && (!best || d < Math.abs(best.at.getTime() - at.getTime()))) best = b;
  }
  return best;
}

/** The next 6-hour block boundary of the IST day strictly after `at` (12:00 AM, 6:00 AM, 12:00 PM, 6:00 PM). */
export function nextBlock(at: Date): Date {
  const local = at.getTime() + IST_OFFSET_MS;
  const next = (Math.floor(local / GAP_MS) + 1) * GAP_MS;
  return new Date(next - IST_OFFSET_MS);
}

/** First free time from `at` on: `at` itself if it is free and allowed, else the next free 6-hour block. */
export function nextFreeSlot(at: Date, busy: Busy[], now: Date, ownProjectId?: string | null): Date {
  let t = at;
  for (let i = 0; i < 4 * 366; i++) {
    if (!timeProblem(t, now) && !findClash(t, busy, ownProjectId)) return t;
    t = nextBlock(t);
  }
  return t;
}

export type ClashInfo = { other: { title: string; at: string; source: "studio" | "youtube" }; next: string; text: string };

/** The red box text: "Another video on Handset Graveyard is set for … Next free slot: …" */
export function clashInfo(at: Date, busy: Busy[], now: Date, channelName: string, ownProjectId?: string | null): ClashInfo | null {
  const c = findClash(at, busy, ownProjectId);
  if (!c) return null;
  const next = nextFreeSlot(at, busy, now, ownProjectId);
  const short = c.title.length > 32 ? `${c.title.slice(0, 30).trimEnd()}…` : c.title;
  return {
    other: { title: c.title, at: c.at.toISOString(), source: c.source },
    next: next.toISOString(),
    text: `Another video on ${channelName} is set for ${istLine(c.at)} ('${short}'). Videos must be at least 6 hours apart. Next free slot: ${istLine(next)}.`,
  };
}

/** "Goes live in 2 days 4 h." / "Goes live in 3 h 10 min." */
export function goesLiveIn(at: Date, now: Date): string {
  const mins = Math.max(0, Math.floor((at.getTime() - now.getTime()) / 60000));
  const days = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (days > 0) return `Goes live in ${days} day${days === 1 ? "" : "s"} ${h} h.`;
  if (h > 0) return `Goes live in ${h} h ${m} min.`;
  return `Goes live in ${m} min.`;
}

/** "went live 40 minutes ago" */
export function wentLiveAgo(at: Date, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60000));
  if (mins < 60) return `went live ${mins} minute${mins === 1 ? "" : "s"} ago`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `went live ${h} hour${h === 1 ? "" : "s"} ago`;
  return `went live ${Math.floor(h / 24)} days ago`;
}

/** Gaps under 6 hours in one channel's list (sorted by time): the ids of the items that are too close. */
export function tooClose(items: { id: string; at: Date | null }[]): Set<string> {
  const timed = items.filter((i): i is { id: string; at: Date } => Boolean(i.at)).sort((a, b) => a.at.getTime() - b.at.getTime());
  const out = new Set<string>();
  for (let i = 1; i < timed.length; i++) {
    if (timed[i]!.at.getTime() - timed[i - 1]!.at.getTime() < GAP_MS) {
      out.add(timed[i]!.id);
      out.add(timed[i - 1]!.id);
    }
  }
  return out;
}
