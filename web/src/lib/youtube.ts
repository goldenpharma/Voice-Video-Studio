import "server-only";
import { getSecret } from "@/lib/secrets";
import { getSettings, saveSettings } from "@/lib/settings";
import { QUOTA, SEARCH_COST, addUsage, readChannels, readVideos, searchIds, searchesLeft, type YtChannelInfo, type YtVideo } from "@/lib/youtube-core";

/**
 * YouTube Data API v3 search/list on Vercel (short metadata calls are allowed there, conventions C6).
 * Uses the owner's Google Cloud key (the same one as Google voice, Assumed A6.6). The key is never logged,
 * never put in an error and never sent to the browser.
 */

const API = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 12_000;

export type YtFailure = { ok: false; reason: "not_connected" | "quota" | "bad_key" | "failed"; message: string };

const NOT_CONNECTED: YtFailure = { ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" };
const QUOTA_USED: YtFailure = { ok: false, reason: "quota", message: "YouTube's free searches for today are used up. Try again tomorrow." };
const BAD_KEY: YtFailure = {
  ok: false,
  reason: "bad_key",
  message: "YouTube refused the Google key. Check the YouTube Data API is switched on for this key in Google Cloud, then press Test in Settings.",
};
const FAILED: YtFailure = { ok: false, reason: "failed", message: "YouTube did not answer. Try again in a minute." };

type Fetch = typeof fetch;

async function call(path: string, params: Record<string, string>, key: string, fetchImpl: Fetch): Promise<{ ok: true; json: unknown } | YtFailure> {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("key", key);
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch {
    return FAILED;
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, json };
  const reasons = (((json as { error?: { errors?: { reason?: string }[] } })?.error?.errors ?? []) as { reason?: string }[]).map((e) => e.reason ?? "");
  if (reasons.some((r) => r === "quotaExceeded" || r === "dailyLimitExceeded")) return QUOTA_USED;
  if (res.status === 400 || res.status === 401 || res.status === 403) return BAD_KEY;
  return FAILED;
}

/** Adds YouTube Data API units to today's counter (a guide only; never throws). */
export async function countUnits(units: number, now = new Date()): Promise<void> {
  try {
    const s = await getSettings();
    await saveSettings({ youtube_quota_today: addUsage(s.youtube_quota_today, units, now) }, null);
  } catch {
    // The counter is a guide only; a failed write never blocks research.
  }
}

export async function youtubeConnected(): Promise<boolean> {
  return Boolean(await getSecret("google_api_key").catch(() => null));
}

/** About how many research searches are left today (YouTube's free daily quota). */
export async function youtubeSearchesLeft(now = new Date()): Promise<number> {
  const s = await getSettings();
  return searchesLeft(s.youtube_quota_today, now);
}

export type YtSearchResult = { ok: true; videos: YtVideo[]; channels: Map<string, YtChannelInfo>; unitsUsed: number };

/** search.list (25 videos, English, US) + videos.list (stats, length) + channels.list (age, country). */
export async function searchYouTube(topic: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<YtSearchResult | YtFailure> {
  const q = topic.trim().slice(0, 200);
  if (!q) return { ok: false, reason: "failed", message: "Type a topic first." };
  const key = await getSecret("google_api_key").catch(() => null);
  if (!key) return NOT_CONNECTED;
  const settings = await getSettings();
  if (searchesLeft(settings.youtube_quota_today, now) < 1) return QUOTA_USED;

  let units = 0;
  try {
    const search = await call("search", { part: "snippet", type: "video", maxResults: "25", q, relevanceLanguage: "en", regionCode: "US" }, key, fetchImpl);
    units += QUOTA.search;
    if (!search.ok) return search;
    const ids = searchIds(search.json);
    if (ids.length === 0) return { ok: true, videos: [], channels: new Map(), unitsUsed: units };

    const vids = await call("videos", { part: "snippet,statistics,contentDetails", id: ids.join(","), maxResults: "50" }, key, fetchImpl);
    units += QUOTA.list;
    if (!vids.ok) return vids;
    const videos = readVideos(ids, vids.json);

    const channelIds = [...new Set(videos.map((v) => v.channelId).filter(Boolean))].slice(0, 50);
    let channels = new Map<string, YtChannelInfo>();
    if (channelIds.length) {
      const ch = await call("channels", { part: "snippet", id: channelIds.join(","), maxResults: "50" }, key, fetchImpl);
      units += QUOTA.list;
      if (ch.ok) channels = readChannels(ch.json);
    }
    return { ok: true, videos, channels, unitsUsed: units };
  } finally {
    await countUnits(units, now);
  }
}

/** Settings → Test on the Google card: one videos.list call (1 unit). */
export async function testYouTubeKey(fetchImpl: Fetch = fetch): Promise<{ ok: true; message: string } | YtFailure> {
  const key = await getSecret("google_api_key").catch(() => null);
  if (!key) return NOT_CONNECTED;
  const r = await call("videos", { part: "id", id: "jNQXAC9IVRw" }, key, fetchImpl);
  await countUnits(QUOTA.list);
  if (!r.ok) return r;
  return { ok: true, message: "YouTube search is working with this key." };
}

export { SEARCH_COST };
