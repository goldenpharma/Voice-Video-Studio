import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SEARCH_COST,
  addUsage,
  coverageLine,
  coversClosely,
  parseIsoDuration,
  pickResults,
  quotaDay,
  readChannels,
  readVideos,
  searchIds,
  searchesLeft,
  DEFAULT_COMPETITOR_RULES,
} from "@/lib/youtube-core";

const FIX = path.join(__dirname, "fixtures/youtube");
const load = (n: string) => JSON.parse(readFileSync(path.join(FIX, n), "utf8"));
const NOW = new Date("2026-12-09T06:00:00Z");

let key: string | null = "g-test-not-real-0002";
let settings: Record<string, unknown> = { youtube_quota_today: { day: "", used: 0 } };
const saved: Record<string, unknown>[] = [];
vi.mock("@/lib/secrets", () => ({ getSecret: vi.fn(async () => key) }));
vi.mock("@/lib/settings", () => ({
  getSettings: vi.fn(async () => settings),
  saveSettings: vi.fn(async (v: Record<string, unknown>) => {
    saved.push(v);
    settings = { ...settings, ...v };
  }),
}));
const { searchYouTube, testYouTubeKey } = await import("@/lib/youtube");

function recorder(answers: Record<string, { status?: number; body: unknown }>) {
  const urls: URL[] = [];
  const fn = vi.fn(async (input: URL | string) => {
    const url = new URL(String(input));
    urls.push(url);
    const name = url.pathname.split("/").pop()!;
    const a = answers[name] ?? { status: 404, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
  });
  return { fn: fn as unknown as typeof fetch, urls };
}

beforeEach(() => {
  key = "g-test-not-real-0002";
  settings = { youtube_quota_today: { day: "", used: 0 } };
  saved.length = 0;
});

describe("reading YouTube answers", () => {
  it("reads ISO lengths", () => {
    expect(parseIsoDuration("PT12M30S")).toBe(750);
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("P0D")).toBeNull();
    expect(parseIsoDuration("junk")).toBeNull();
  });

  it("keeps the search order and the language", () => {
    const ids = searchIds(load("search.json"));
    expect(ids).toHaveLength(6);
    const v = readVideos(ids, load("videos.json"));
    expect(v[0]).toMatchObject({ id: "vid00000001", channelTitle: "Sticky Tech", views: 1240000, durationSeconds: 750, language: "en" });
    expect(v[0]!.thumbnail).toBe("https://i.ytimg.com/vi/vid00000001/mqdefault.jpg");
  });
});

describe("the owner's competitor picking rules", () => {
  const rows = () => {
    const ids = searchIds(load("search.json"));
    return pickResults("failed phones", readVideos(ids, load("videos.json")), readChannels(load("channels.json")), {
      rules: { ...DEFAULT_COMPETITOR_RULES, face_channels: ["@facetechreviews"] },
      competitors: ["Sticky Tech"],
      now: NOW,
    });
  };

  it("drops channels that show a face, are older than 15 months, not English or not aimed at the US, with the reason", () => {
    const r = Object.fromEntries(rows().map((x) => [x.id, x]));
    expect(r.vid00000003!.dropReason).toBe("Dropped: this channel shows a person on camera (not faceless).");
    expect(r.vid00000004!.dropReason).toBe("Dropped: the channel is 7 years old (your rule: no older than 15 months).");
    expect(r.vid00000005!.dropReason).toBe("Dropped: the video is not in English.");
    expect(r.vid00000006!.dropReason).toBe("Dropped: the channel is aimed at India, not the US.");
    expect(r.vid00000001!.dropReason).toBeNull();
    expect(r.vid00000002!.dropReason).toBeNull();
  });

  it("orders by views, ticks up to 3 allowed videos and never ticks a content-rule hit", () => {
    const list = rows();
    expect(list.map((x) => x.views)).toEqual([...list.map((x) => x.views)].sort((a, b) => (b ?? 0) - (a ?? 0)));
    expect(list.filter((x) => x.picked).map((x) => x.id)).toEqual(["vid00000001", "vid00000002"]);
    const casino = list.find((x) => x.id === "vid00000004")!;
    expect(casino.contentLabels).toEqual(["gambling"]);
    expect(casino.picked).toBe(false);
  });

  it("tags videos from the profile's competitor list and counts close coverage", () => {
    const list = rows();
    expect(list.find((x) => x.id === "vid00000001")!.competitor).toBe(true);
    expect(list.find((x) => x.id === "vid00000002")!.competitor).toBe(false);
    expect(coversClosely("failed phones", "Every FAILED Phone Explained")).toBe(true);
    expect(coversClosely("failed phones", "Dead phone brands")).toBe(false);
    expect(coverageLine(list)).toBe("3 videos already cover this closely.");
    expect(coverageLine([])).toBe("No video covers this closely yet.");
  });
});

describe("quota", () => {
  it("counts per Pacific day and says about how many searches are left", () => {
    expect(quotaDay(NOW)).toBe("2026-12-08");
    expect(searchesLeft({ day: "", used: 0 }, NOW)).toBe(98);
    const q = addUsage({ day: "2026-12-08", used: 500 }, SEARCH_COST, NOW);
    expect(q).toEqual({ day: "2026-12-08", used: 602 });
    expect(addUsage({ day: "2026-12-01", used: 9000 }, 1, NOW)).toEqual({ day: "2026-12-08", used: 1 });
    expect(searchesLeft({ day: "2026-12-08", used: 9950 }, NOW)).toBe(0);
  });
});

describe("searchYouTube against recorded answers", () => {
  it("says Not connected when there is no Google key, and calls nothing", async () => {
    key = null;
    const rec = recorder({});
    expect(await searchYouTube("failed phones", rec.fn, NOW)).toEqual({ ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" });
    expect(rec.urls).toHaveLength(0);
  });

  it("searches English US videos, reads stats and channels, and counts 102 units", async () => {
    const rec = recorder({ search: { body: load("search.json") }, videos: { body: load("videos.json") }, channels: { body: load("channels.json") } });
    const r = await searchYouTube("failed phones", rec.fn, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.videos).toHaveLength(6);
    expect(r.channels.size).toBe(6);
    const s = rec.urls[0]!;
    expect(s.pathname).toBe("/youtube/v3/search");
    expect(Object.fromEntries(s.searchParams)).toMatchObject({ type: "video", maxResults: "25", relevanceLanguage: "en", regionCode: "US", q: "failed phones" });
    expect(rec.urls.map((u) => u.pathname.split("/").pop())).toEqual(["search", "videos", "channels"]);
    expect(settings.youtube_quota_today).toEqual({ day: "2026-12-08", used: 102 });
  });

  it("stops before calling when the day's quota is used, and maps YouTube's quota and key errors", async () => {
    settings = { youtube_quota_today: { day: "2026-12-08", used: 9990 } };
    const none = recorder({});
    expect((await searchYouTube("x", none.fn, NOW)) as { reason: string }).toMatchObject({ reason: "quota" });
    expect(none.urls).toHaveLength(0);

    settings = { youtube_quota_today: { day: "", used: 0 } };
    const quota = recorder({ search: { status: 403, body: load("quota-exceeded.json") } });
    expect(await searchYouTube("x", quota.fn, NOW)).toMatchObject({ reason: "quota", message: "YouTube's free searches for today are used up. Try again tomorrow." });
    const bad = recorder({ search: { status: 400, body: load("bad-key.json") } });
    const r = await searchYouTube("x", bad.fn, NOW);
    expect(r).toMatchObject({ reason: "bad_key" });
    expect(JSON.stringify(r)).not.toContain("g-test-not-real");
  });

  it("Test on the Google card makes one videos.list call", async () => {
    const rec = recorder({ videos: { body: { items: [{ id: "jNQXAC9IVRw" }] } } });
    expect(await testYouTubeKey(rec.fn)).toEqual({ ok: true, message: "YouTube search is working with this key." });
    expect(rec.urls).toHaveLength(1);
  });
});
