/**
 * YouTube research rules without any wiring (pure, safe for tests and the browser):
 * reading search/videos/channels answers, the owner's competitor picking rules, the "already covered"
 * count and the daily free quota.
 */
import { findContentHits } from "@/lib/content-rules";

export type YtVideo = {
  id: string;
  title: string;
  channelTitle: string;
  channelId: string;
  views: number | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  thumbnail: string | null;
  /** defaultAudioLanguage or defaultLanguage, when the uploader set one. */
  language: string | null;
};

export type YtChannelInfo = { id: string; createdAt: string | null; country: string | null; title: string };

/** The owner's competitor picking rules, stored per channel profile (replace assumption A6.2). */
export type CompetitorRules = {
  faceless_only: boolean;
  max_channel_age_months: number;
  english_us_only: boolean;
  /** Channels known to show a real person on camera (names, handles or channel ids). */
  face_channels: string[];
};

export const DEFAULT_COMPETITOR_RULES: CompetitorRules = { faceless_only: true, max_channel_age_months: 15, english_us_only: true, face_channels: [] };

export function readCompetitorRules(v: unknown): CompetitorRules {
  const o = (v && typeof v === "object" ? v : {}) as Partial<CompetitorRules>;
  return {
    faceless_only: typeof o.faceless_only === "boolean" ? o.faceless_only : true,
    max_channel_age_months: Number.isFinite(Number(o.max_channel_age_months)) && Number(o.max_channel_age_months) > 0 ? Math.round(Number(o.max_channel_age_months)) : 15,
    english_us_only: typeof o.english_us_only === "boolean" ? o.english_us_only : true,
    face_channels: Array.isArray(o.face_channels) ? o.face_channels.map(String).filter(Boolean).slice(0, 200) : [],
  };
}

// ---------------------------------------------------------------- reading answers

/** "PT1H2M3S" → 3723. Null for live streams or bad values. */
export function parseIsoDuration(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return null;
  const [, d, h, min, s] = m;
  const total = Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
  return total > 0 ? total : null;
}

type SearchItem = { id?: { videoId?: string } };
type VideoItem = {
  id?: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    channelId?: string;
    publishedAt?: string;
    defaultAudioLanguage?: string;
    defaultLanguage?: string;
    thumbnails?: Record<string, { url?: string }>;
  };
  statistics?: { viewCount?: string };
  contentDetails?: { duration?: string };
};
type ChannelItem = { id?: string; snippet?: { title?: string; publishedAt?: string; country?: string } };

export function searchIds(search: unknown): string[] {
  const items = ((search as { items?: SearchItem[] })?.items ?? []) as SearchItem[];
  return [...new Set(items.map((i) => i.id?.videoId).filter((x): x is string => typeof x === "string" && /^[\w-]{6,20}$/.test(x)))].slice(0, 25);
}

/** Video rows in the order of the search answer. */
export function readVideos(ids: string[], videos: unknown): YtVideo[] {
  const items = ((videos as { items?: VideoItem[] })?.items ?? []) as VideoItem[];
  const byId = new Map(items.filter((v) => v.id).map((v) => [v.id!, v]));
  const out: YtVideo[] = [];
  for (const id of ids) {
    const v = byId.get(id);
    if (!v) continue;
    const sn = v.snippet ?? {};
    const views = Number(v.statistics?.viewCount);
    const thumb = sn.thumbnails?.medium?.url ?? sn.thumbnails?.default?.url ?? null;
    out.push({
      id,
      title: (sn.title ?? "").slice(0, 300),
      channelTitle: (sn.channelTitle ?? "").slice(0, 200),
      channelId: sn.channelId ?? "",
      views: Number.isFinite(views) ? views : null,
      publishedAt: sn.publishedAt ?? null,
      durationSeconds: parseIsoDuration(v.contentDetails?.duration),
      thumbnail: thumb && /^https:\/\/i\.ytimg\.com\//.test(thumb) ? thumb : null,
      language: sn.defaultAudioLanguage ?? sn.defaultLanguage ?? null,
    });
  }
  return out;
}

export function readChannels(channels: unknown): Map<string, YtChannelInfo> {
  const items = ((channels as { items?: ChannelItem[] })?.items ?? []) as ChannelItem[];
  return new Map(
    items
      .filter((c) => c.id)
      .map((c) => [c.id!, { id: c.id!, createdAt: c.snippet?.publishedAt ?? null, country: c.snippet?.country ?? null, title: c.snippet?.title ?? "" }]),
  );
}

// ---------------------------------------------------------------- picking rules

const norm = (s: string) => s.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9]/g, "");

/** True when a channel name or handle in the list matches this video's channel (spaces, case and "@" ignored). */
export function channelInList(video: Pick<YtVideo, "channelTitle" | "channelId">, list: string[]): boolean {
  const title = norm(video.channelTitle);
  return list.some((x) => {
    const n = norm(x);
    return n.length > 0 && (n === title || x === video.channelId);
  });
}

export function monthsBetween(fromIso: string, now: Date): number {
  const from = new Date(fromIso);
  return (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + (now.getUTCMonth() - from.getUTCMonth()) - (now.getUTCDate() < from.getUTCDate() ? 1 : 0);
}

function ageWords(months: number): string {
  if (months < 24) return `${months} months old`;
  const years = Math.floor(months / 12);
  return `${years} years old`;
}

/** Mostly Latin letters (a rough check for English when the uploader set no language). */
function looksEnglish(title: string): boolean {
  const letters = [...title].filter((c) => /\p{L}/u.test(c));
  if (letters.length === 0) return true;
  const latin = letters.filter((c) => /[a-z]/i.test(c)).length;
  return latin / letters.length >= 0.85;
}

const COUNTRY_NAMES: Record<string, string> = { IN: "India", GB: "the United Kingdom", CA: "Canada", AU: "Australia", PK: "Pakistan", PH: "the Philippines", NG: "Nigeria", DE: "Germany", BR: "Brazil" };

/** Why the owner's rules drop this video, or null when it may be learned from. */
export function dropReason(video: YtVideo, channel: YtChannelInfo | undefined, rules: CompetitorRules, now: Date): string | null {
  if (rules.faceless_only && channelInList(video, rules.face_channels)) return "Dropped: this channel shows a person on camera (not faceless).";
  if (channel?.createdAt && rules.max_channel_age_months > 0) {
    const months = monthsBetween(channel.createdAt, now);
    if (months > rules.max_channel_age_months) return `Dropped: the channel is ${ageWords(months)} (your rule: no older than ${rules.max_channel_age_months} months).`;
  }
  if (rules.english_us_only) {
    if (video.language && !video.language.toLowerCase().startsWith("en")) return "Dropped: the video is not in English.";
    if (!video.language && !looksEnglish(video.title)) return "Dropped: the video is not in English.";
    const c = channel?.country?.toUpperCase();
    if (c && c !== "US") return `Dropped: the channel is aimed at ${COUNTRY_NAMES[c] ?? c}, not the US.`;
  }
  return null;
}

export type ResultRow = YtVideo & {
  /** The channel is in this profile's competitor list. */
  competitor: boolean;
  /** Title covers the topic closely. */
  close: boolean;
  dropReason: string | null;
  /** Content rules hit by the title (never ticked by default). */
  contentLabels: string[];
  picked: boolean;
};

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "how", "why", "what", "when", "who", "are", "was", "were", "you", "your", "its", "into", "about", "every", "all", "of", "in", "on", "a", "an", "to", "is", "vs", "explained", "minutes"]);

function keyWords(s: string): string[] {
  return [
    ...new Set(
      s
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOP.has(w))
        .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w)),
    ),
  ];
}

/** A title covers a topic "closely" when it has at least 60% of the topic's key words. */
export function coversClosely(topic: string, title: string): boolean {
  const want = keyWords(topic);
  if (want.length === 0) return false;
  const have = new Set(keyWords(title));
  const found = want.filter((w) => have.has(w)).length;
  return found / want.length >= 0.6;
}

export const DEFAULT_TICKS = 3;
export const MAX_PICKS = 5;

/**
 * Applies the owner's picking rules: drop what breaks them (with the reason), never tick a title that hits the
 * content rules, order by views and tick the top 3.
 */
export function pickResults(
  topic: string,
  videos: YtVideo[],
  channels: Map<string, YtChannelInfo>,
  opts: { rules: CompetitorRules; competitors: string[]; now: Date },
): ResultRow[] {
  const rows: ResultRow[] = videos.map((v) => ({
    ...v,
    competitor: channelInList(v, opts.competitors),
    close: coversClosely(topic, v.title),
    dropReason: dropReason(v, channels.get(v.channelId), opts.rules, opts.now),
    contentLabels: [...new Set(findContentHits(v.title).map((h) => h.label))],
    picked: false,
  }));
  rows.sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
  let ticks = 0;
  for (const r of rows) {
    if (ticks >= DEFAULT_TICKS) break;
    if (r.dropReason || r.contentLabels.length) continue;
    r.picked = true;
    ticks++;
  }
  return rows;
}

export function coverageLine(rows: Pick<ResultRow, "close">[]): string {
  const n = rows.filter((r) => r.close).length;
  if (n === 0) return "No video covers this closely yet.";
  return n === 1 ? "1 video already covers this closely." : `${n} videos already cover this closely.`;
}

// ---------------------------------------------------------------- quota

/** YouTube Data API daily free quota (units) and what each call costs. */
export const QUOTA = { daily: 10_000, search: 100, list: 1 } as const;
/** One research search = search.list + videos.list + channels.list. */
export const SEARCH_COST = QUOTA.search + 2 * QUOTA.list;

/** YouTube's quota day starts at midnight Pacific time. */
export function quotaDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export type QuotaState = { day: string; used: number };

export function usedToday(q: QuotaState | null | undefined, now: Date): number {
  return q && q.day === quotaDay(now) ? Math.max(0, q.used) : 0;
}

export function searchesLeft(q: QuotaState | null | undefined, now: Date): number {
  return Math.max(0, Math.floor((QUOTA.daily - usedToday(q, now)) / SEARCH_COST));
}

export function addUsage(q: QuotaState | null | undefined, units: number, now: Date): QuotaState {
  return { day: quotaDay(now), used: usedToday(q, now) + units };
}

/** "12,40,000" (Indian grouping). */
export function formatViews(n: number | null): string {
  if (n === null) return "—";
  return `${n.toLocaleString("en-IN")} views`;
}
