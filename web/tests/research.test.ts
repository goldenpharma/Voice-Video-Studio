import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import {
  createVideoCheck,
  hasRecentSearch,
  minWordsFor,
  readState,
  replaceLine,
  scriptWords,
  similarityLine,
  topicKey,
} from "@/lib/research-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const startJob = vi.fn();
const jobs = new Map<string, Record<string, unknown>>();
vi.mock("@/lib/jobs", () => ({ startJob: (...a: unknown[]) => startJob(...a), loadJob: async (id: string) => jobs.get(id) ?? null }));
let claudeKey: string | null = "sk-test";
vi.mock("@/lib/secrets", () => ({ getSecret: async () => claudeKey }));
vi.mock("@/lib/settings", () => ({ getSettings: async () => ({ usd_inr_rate: 95 }) }));
const quoteClaude = vi.fn();
vi.mock("@/lib/claude-money", () => ({ quoteClaude: (...a: unknown[]) => quoteClaude(...a) }));
const searchYouTube = vi.fn();
vi.mock("@/lib/youtube", () => ({ searchYouTube: (...a: unknown[]) => searchYouTube(...a) }));
const createProject = vi.fn(async () => PROJECT);
vi.mock("@/lib/projects", () => ({ createProject: (...a: unknown[]) => createProject(...(a as [])) }));
vi.mock("@/lib/steps", () => ({ addActivity: async () => undefined }));

const CH = "c0000000-0000-4000-8000-000000000001";
const PROJECT = "9e000000-0000-4000-8000-000000000001";
const channel = {
  id: CH,
  slug: "handset-graveyard",
  name: "Handset Graveyard",
  default_look: "doodle",
  script_rules: "Short lines.",
  title_pattern: "Why X failed",
  title_max_chars: 90,
  title_must_include: [],
  chapter_rules: "",
  min_length_seconds: 60,
  target_min_seconds: 480,
  target_max_seconds: 720,
  min_words: null,
  words_per_minute: 120,
  brand_terms: [],
  competitors: [{ name: "Phone Ghosts", handle: "@phoneghosts", note: "" }],
};
vi.mock("@/lib/channels", () => ({ getChannelById: async (id: string) => (id === CH ? channel : null) }));

const research = await import("@/lib/research");

const me = { id: "m1", display_name: "Faizan", email: "f@example.com", role: "editor" } as never;
const NOW = new Date("2026-12-09T10:00:00Z");

function video(id: string, title: string, views: number, channelId = "UCa", channelTitle = "Phone Ghosts") {
  return { id, title, channelTitle, channelId, views, publishedAt: "2026-08-01T00:00:00Z", durationSeconds: 600, thumbnail: null, language: "en" };
}

function seedSession(topic = "BlackBerry Storm", state: Record<string, unknown> = {}) {
  const id = "5e550000-0000-4000-8000-000000000001";
  db.rows("research_sessions").push({ id, channel_id: CH, project_id: null, topic, state: readState(state), total_cost_usd: 0, created_by: "m1", created_at: NOW.toISOString(), updated_at: NOW.toISOString() });
  return id;
}

function seedSearch(sessionId: string, topic: string, at: Date) {
  db.rows("research_runs").push({ id: crypto.randomUUID(), session_id: sessionId, kind: "search", status: "done", input: { topic, topic_key: topicKey(topic) }, cost_usd: 0, created_at: at.toISOString() });
}

describe("research rules (pure)", () => {
  it("matches a search to the same topic text within 24 hours only", () => {
    const run = (topic: string, hoursAgo: number) => ({ kind: "search", status: "done", created_at: new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString(), input: { topic_key: topicKey(topic) } });
    expect(topicKey("  The BlackBerry   STORM? ")).toBe("the blackberry storm");
    expect(hasRecentSearch([run("The BlackBerry Storm", 2)], "the blackberry storm!", NOW)).toBe(true);
    expect(hasRecentSearch([run("The BlackBerry Storm", 25)], "the blackberry storm", NOW)).toBe(false);
    expect(hasRecentSearch([run("Nokia N-Gage", 1)], "the blackberry storm", NOW)).toBe(false);
    expect(hasRecentSearch([], "anything", NOW)).toBe(false);
  });

  it("counts spoken words and checks the channel minimum with the numbers", () => {
    expect(scriptWords("# Chapter one\nThe phone died.\n\nIt was 2008.")).toBe(6);
    expect(minWordsFor({ min_length_seconds: 480, min_words: null, words_per_minute: 179 })).toBe(1432);
    expect(minWordsFor({ min_length_seconds: 60, min_words: 1500, words_per_minute: 179 })).toBe(1500);
    const titles = [{ slot: "A" as const, title: "Why it failed", content_labels: [] }];
    expect(createVideoCheck("one two three", { min_length_seconds: 60, min_words: null, words_per_minute: 120 }, titles)).toEqual({
      ok: false,
      reason: "The script has 3 words; this channel needs at least 120.",
    });
    expect(createVideoCheck(Array(130).fill("word").join(" "), { min_length_seconds: 60, min_words: null, words_per_minute: 120 }, titles)).toEqual({ ok: true });
  });

  it("says how many lines are too close, minus the ignored ones, and swaps a rewritten line", () => {
    const m = (i: number) => ({ line_index: i, line: `l${i}`, competitor_line: "c", video_id: "v", title: "t", percent: 80, run: 6 });
    expect(similarityLine({ matches: [], ignored: [], compared: 2, checkedAt: null })).toEqual({ tone: "green", text: "0 lines are too close" });
    expect(similarityLine({ matches: [m(0), m(1), m(2)], ignored: [], compared: 2, checkedAt: null })).toEqual({ tone: "amber", text: "3 lines are too close to a competitor" });
    expect(similarityLine({ matches: [m(0), m(1)], ignored: [0], compared: 2, checkedAt: null })?.text).toBe("1 line is too close to a competitor");
    expect(replaceLine("A. Old line here. C.", "Old line here.", "New line.")).toBe("A. New line. C.");
  });
});

describe("research (server)", () => {
  beforeEach(() => {
    db = new FakeDb();
    db.rows("channels").push({ id: CH, slug: "handset-graveyard", competitor_rules: { faceless_only: true, max_channel_age_months: 15, english_us_only: true, face_channels: [] } });
    startJob.mockReset();
    startJob.mockImplementation(async () => ({ ok: true, jobId: crypto.randomUUID(), sent: true }));
    quoteClaude.mockReset();
    quoteClaude.mockImplementation(async (action: string) => ({
      ok: true,
      usd: 0.05,
      inr: 4.75,
      line: "About ₹4.75 from your Claude credit",
      spend: { meter: "claude", provider: "anthropic", action, amountInr: 4.75, amountUsd: 0.05 },
      prices: { model: "claude-sonnet-4-5", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 },
    }));
    searchYouTube.mockReset();
    createProject.mockClear();
    jobs.clear();
    claudeKey = "sk-test";
  });

  it("refuses llm.angles without a YouTube search for the same topic in the last 24 hours", async () => {
    const sid = seedSession("BlackBerry Storm");
    const r = await research.startResearchClaude(me, sid, { kind: "angles" }, NOW);
    expect(r).toEqual({ ok: false, error: "Search YouTube first: no YouTube search for this topic in the last 24 hours." });
    expect(startJob).not.toHaveBeenCalled();

    seedSearch(sid, "BlackBerry Storm", new Date(NOW.getTime() - 25 * 3600_000));
    expect((await research.startResearchClaude(me, sid, { kind: "angles" }, NOW)).ok).toBe(false);
    seedSearch(sid, "Nokia N-Gage", new Date(NOW.getTime() - 3600_000));
    expect((await research.startResearchClaude(me, sid, { kind: "titles" }, NOW)).ok).toBe(false);
    expect((await research.startResearchClaude(me, sid, { kind: "script_part", part: 1 }, NOW)).ok).toBe(false);
    expect(startJob).not.toHaveBeenCalled();
  });

  it("with a fresh search, starts llm.angles on the Claude meter with the key, the profile and the search results", async () => {
    const sid = seedSession("BlackBerry Storm", { results: [{ ...video("abcdefghijk", "BlackBerry Storm failure", 900000), competitor: true, close: true, dropReason: null, contentLabels: [], picked: true }] });
    seedSearch(sid, "blackberry storm", new Date(NOW.getTime() - 3600_000));
    const r = await research.startResearchClaude(me, sid, { kind: "angles" }, NOW);
    expect(r.ok).toBe(true);
    const req = startJob.mock.calls[0]![0] as Record<string, unknown> & { input: Record<string, unknown> };
    expect(req).toMatchObject({ type: "llm.angles", keys: ["anthropic_api_key"], spend: { meter: "claude", action: "llm.angles" } });
    expect(req.input).toMatchObject({ searched: true, topic: "BlackBerry Storm", model: "claude-sonnet-4-5", prices: { in_per_mtok: 3, out_per_mtok: 15, search_per_1000: 10 }, usd_inr_rate: 95 });
    expect((req.input.channel as Record<string, unknown>).title_pattern).toBe("Why X failed");
    expect((req.input.results as unknown[]).length).toBe(1);
    expect(db.rows("research_runs").find((x) => x.kind === "angles")).toMatchObject({ status: "running", session_id: sid });
  });

  it("shows Not connected without a Claude key, and stops at the credit limit", async () => {
    const sid = seedSession("BlackBerry Storm");
    seedSearch(sid, "BlackBerry Storm", NOW);
    claudeKey = null;
    expect(await research.startResearchClaude(me, sid, { kind: "titles" }, NOW)).toEqual({ ok: false, error: "Not connected yet — add your key in Settings" });
    claudeKey = "sk-test";
    quoteClaude.mockResolvedValueOnce({ ok: false, reason: "cap_reached", message: "Claude credit limit reached. The owner can raise it in Settings." });
    expect(await research.startResearchClaude(me, sid, { kind: "titles" }, NOW)).toEqual({ ok: false, error: "Claude credit limit reached. The owner can raise it in Settings." });
    expect(startJob).not.toHaveBeenCalled();
  });

  it("search saves the results, drops what breaks the rules and records a search run", async () => {
    searchYouTube.mockResolvedValue({
      ok: true,
      videos: [video("aaaaaaaaaaa", "BlackBerry Storm: the failure", 500000), video("bbbbbbbbbbb", "Old channel storm video", 900000, "UCold", "Old Phones")],
      channels: new Map([
        ["UCa", { id: "UCa", createdAt: "2026-03-01T00:00:00Z", country: "US", title: "Phone Ghosts" }],
        ["UCold", { id: "UCold", createdAt: "2015-01-01T00:00:00Z", country: "US", title: "Old Phones" }],
      ]),
      unitsUsed: 102,
    });
    const r = await research.runSearch(me, { channelId: CH, topic: "BlackBerry Storm" }, fetch, NOW);
    expect(r.ok).toBe(true);
    const sid = (r as { data: { sessionId: string } }).data.sessionId;
    const s = await research.getSession(sid);
    expect(s?.state.results.map((x) => [x.id, x.picked, Boolean(x.dropReason)])).toEqual([
      ["bbbbbbbbbbb", false, true],
      ["aaaaaaaaaaa", true, false],
    ]);
    expect(s?.state.results[1]!.competitor).toBe(true);
    expect(db.rows("competitor_videos")).toHaveLength(2);
    expect(await research.requireRecentSearch(s!, NOW)).toBe(true);
  });

  it("saves a finished titles job into the session once, even when called twice", async () => {
    const sid = seedSession("BlackBerry Storm");
    const jobId = crypto.randomUUID();
    db.rows("research_runs").push({ id: "r1", session_id: sid, project_id: null, kind: "titles", status: "running", input: {}, job_id: jobId, cost_usd: 0 });
    const result = {
      titles: [
        { slot: "A", title: "Why the BlackBerry Storm Failed", content_labels: [] },
        { slot: "B", title: "The Touchscreen That Sank BlackBerry", content_labels: [] },
        { slot: "C", title: "BlackBerry Storm: A Phone Too Soon", content_labels: [] },
      ],
      preferred: "B",
      why: "B makes people curious.",
      usage: { tokens_in: 1200, tokens_out: 300, searches: 0, cost_usd: 0.0081 },
    };
    jobs.set(jobId, { id: jobId, type: "llm.titles", status: "done", input: { session_id: sid }, result, project_id: null, created_by: "m1" });
    expect(await research.applyResearchJob(jobId)).toBe(true);
    expect(await research.applyResearchJob(jobId)).toBe(false);
    const s = await research.getSession(sid);
    expect(s?.state.titles.map((t) => t.slot)).toEqual(["A", "B", "C"]);
    expect(s?.state.preferred).toBe("B");
    expect(Number(s?.total_cost_usd)).toBeCloseTo(0.0081, 6);
    expect(db.rows("research_runs")[0]).toMatchObject({ status: "done", tokens_in: 1200, tokens_out: 300, cost_usd: 0.0081 });
  });

  it("Create video is refused under the channel minimum and makes the project, 3 titles and the facts once it is long enough", async () => {
    const titles = [
      { slot: "A", title: "Why the BlackBerry Storm Failed", content_labels: [] },
      { slot: "B", title: "The Touchscreen That Sank BlackBerry", content_labels: [] },
      { slot: "C", title: "", content_labels: [] },
    ];
    const sid = seedSession("BlackBerry Storm", { script: "Too short.", titles, preferred: "A", facts: [{ claim: "Launched in 2008", line: "It came out in 2008." }] });
    expect(await research.createVideoFromResearch(me, sid)).toEqual({ ok: false, error: "The script has 2 words; this channel needs at least 120." });
    expect(createProject).not.toHaveBeenCalled();

    const long = Array(130).fill("word").join(" ");
    db.rows("research_sessions")[0]!.state = readState({ script: long, titles, preferred: "A", facts: [{ claim: "Launched in 2008", line: "It came out in 2008." }] });
    const r = await research.createVideoFromResearch(me, sid);
    expect(r).toMatchObject({ ok: true, data: { projectId: PROJECT } });
    expect(createProject).toHaveBeenCalledWith(expect.objectContaining({ channelId: CH, title: "Why the BlackBerry Storm Failed", startMode: "research", scriptText: long }), { id: "m1", name: "Faizan" });
    expect(db.rows("project_titles").map((t) => t.slot)).toEqual(["A", "B"]);
    expect(db.rows("fact_items")).toMatchObject([{ project_id: PROJECT, idx: 1, claim: "Launched in 2008", status: "unchecked" }]);
    expect(db.rows("research_sessions")[0]!.project_id).toBe(PROJECT);
    // Made a video → read-only.
    expect((await research.startResearchClaude(me, sid, { kind: "titles" }, NOW)).ok).toBe(false);
  });

  it("Settings → Claude → Test runs a 5-token llm.key_test on the Claude meter", async () => {
    const r = await research.startClaudeKeyTest(me);
    expect(r).toMatchObject({ ok: true, message: "About ₹4.75 from your Claude credit" });
    expect(quoteClaude).toHaveBeenCalledWith("llm.key_test", { promptChars: 200, maxTokens: 5 });
    expect(startJob.mock.calls[0]![0]).toMatchObject({ type: "llm.key_test", keys: ["anthropic_api_key"], spend: { meter: "claude" }, input: { max_tokens: 5 } });
    claudeKey = null;
    expect(await research.startClaudeKeyTest(me)).toEqual({ ok: false, error: "Not connected yet — add your key in Settings" });
  });
});
