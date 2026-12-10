import "server-only";
import { pretendScope } from "@/lib/selftest/pretend";
import { studioDb } from "@/lib/supabase/service";
import { startJob, loadJob } from "@/lib/jobs";
import { getSecret } from "@/lib/secrets";
import { getSettings } from "@/lib/settings";
import { getChannelById } from "@/lib/channels";
import { createProject } from "@/lib/projects";
import { addActivity, type Actor } from "@/lib/steps";
import { quoteClaude } from "@/lib/claude-money";
import { CLAUDE_MAX_TOKENS, scriptPartMaxTokens } from "@/lib/claude-core";
import { searchYouTube, type YtFailure } from "@/lib/youtube";
import { coverageLine, MAX_PICKS, pickResults, readCompetitorRules, type ResultRow } from "@/lib/youtube-core";
import { findContentHits } from "@/lib/content-rules";
import type { Channel } from "@/lib/channels-core";
import type { JobRow } from "@/lib/jobs-core";
import type { Member } from "@/lib/members";
import {
  createVideoCheck,
  hasRecentSearch,
  joinParts,
  readState,
  replaceLine,
  SEARCH_FIRST_MESSAGE,
  SEARCH_FRESH_MS,
  topicKey,
  type Angle,
  type FactDraft,
  type ResearchKind,
  type ResearchState,
  type SimilarityMatch,
  type TitleRow,
} from "@/lib/research-core";

/** Research section (Phase 6): sessions, the YouTube search, competitor transcripts and the Claude jobs. */

export type Result<T = undefined> = { ok: true; data: T; message?: string } | { ok: false; error: string };

const SESSION_COLUMNS = "id, channel_id, project_id, topic, state, total_cost_usd, created_by, created_at, updated_at";
const VIDEO_COLUMNS = "id, youtube_video_id, title, channel_title, views, published_at, duration_seconds, picked, transcript, transcript_source, drop_reason";

export type SessionRow = {
  id: string;
  channel_id: string;
  project_id: string | null;
  topic: string;
  state: unknown;
  total_cost_usd: number | string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type CompetitorVideo = {
  id: string;
  youtube_video_id: string;
  title: string;
  channel_title: string;
  views: number | null;
  published_at: string | null;
  duration_seconds: number | null;
  picked: boolean;
  transcript: string | null;
  transcript_source: "auto" | "pasted" | null;
  drop_reason: string | null;
};

export type Session = Omit<SessionRow, "state"> & { state: ResearchState };

function actorOf(me: Pick<Member, "id" | "display_name">): Actor {
  return { id: me.id, name: me.display_name };
}

export async function claudeConnected(): Promise<boolean> {
  // Self-test in pretend mode: the worker answers with its free mock, no key needed (Phase 17).
  if (pretendScope()) return true;
  return Boolean(await getSecret("anthropic_api_key").catch(() => null));
}

export async function getSession(id: string): Promise<Session | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("research_sessions").select(SESSION_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the research");
  if (!data) return null;
  const row = data as SessionRow;
  return { ...row, state: readState(row.state) };
}

export async function listSessions(channelId: string, limit = 30): Promise<Session[]> {
  const { data, error } = await studioDb().from("research_sessions").select(SESSION_COLUMNS).eq("channel_id", channelId).order("updated_at", { ascending: false }).limit(limit);
  if (error) throw new Error("Could not read past research");
  return ((data ?? []) as SessionRow[]).map((r) => ({ ...r, state: readState(r.state) }));
}

export async function listVideos(sessionId: string): Promise<CompetitorVideo[]> {
  const { data, error } = await studioDb().from("competitor_videos").select(VIDEO_COLUMNS).eq("session_id", sessionId).order("views", { ascending: false });
  if (error) throw new Error("Could not read the competitor videos");
  return (data ?? []) as CompetitorVideo[];
}

async function saveState(id: string, state: ResearchState, extra: Record<string, unknown> = {}): Promise<void> {
  const { error } = await studioDb()
    .from("research_sessions")
    .update({ state, updated_at: new Date().toISOString(), ...extra })
    .eq("id", id);
  if (error) throw new Error("Could not save the research");
}

/** Sessions that made a video are kept read-only. */
function editable(s: Session): string | null {
  return s.project_id ? "This research already made a video. Start a new search to research again." : null;
}

async function competitorRules(channelId: string) {
  const { data } = await studioDb().from("channels").select("competitor_rules").eq("id", channelId).maybeSingle();
  return readCompetitorRules((data as { competitor_rules?: unknown } | null)?.competitor_rules);
}

// ---------------------------------------------------------------- step 1: search

/** Searches YouTube (free quota), saves the rows and ticks the default picks. Makes a new session when needed. */
export async function runSearch(
  me: Member,
  req: { channelId: string; sessionId?: string | null; topic: string },
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<Result<{ sessionId: string }>> {
  const topic = req.topic.trim().slice(0, 300);
  if (topic.length < 3) return { ok: false, error: "Type a topic of at least 3 letters." };
  const channel = await getChannelById(req.channelId);
  if (!channel) return { ok: false, error: "Pick a channel first." };

  let session = req.sessionId ? await getSession(req.sessionId) : null;
  if (session && (session.channel_id !== channel.id || session.project_id)) session = null;

  const found = await searchYouTube(topic, fetchImpl, now);
  if (!found.ok) return { ok: false, error: (found as YtFailure).message };

  const rules = await competitorRules(channel.id);
  const competitors = channel.competitors.flatMap((c) => [c.name, c.handle]).filter(Boolean);
  const rows = pickResults(topic, found.videos, found.channels, { rules, competitors, now });

  const db = studioDb();
  if (!session) {
    const { data, error } = await db
      .from("research_sessions")
      .insert({ channel_id: channel.id, topic, state: readState({}), total_cost_usd: 0, created_by: me.id })
      .select(SESSION_COLUMNS)
      .single();
    if (error || !data) return { ok: false, error: "Could not start the research. Try again." };
    session = { ...(data as SessionRow), state: readState((data as SessionRow).state) };
  }

  await db.from("research_runs").insert({
    session_id: session.id,
    kind: "search",
    input: { topic, topic_key: topicKey(topic) },
    output: { count: rows.length, units: found.unitsUsed, close: rows.filter((r) => r.close).length },
    tokens_in: 0,
    tokens_out: 0,
    searches: 0,
    cost_usd: 0,
    status: "done",
    created_by: me.id,
    created_at: now.toISOString(),
  });

  // Fresh rows for this topic (pasted or fetched transcripts of a video that is still listed are kept).
  const old = await listVideos(session.id);
  const keep = new Map(old.filter((v) => v.transcript).map((v) => [v.youtube_video_id, v]));
  await db.from("competitor_videos").delete().eq("session_id", session.id);
  if (rows.length) {
    await db.from("competitor_videos").insert(
      rows.map((r) => ({
        channel_id: channel.id,
        session_id: session!.id,
        youtube_video_id: r.id,
        youtube_channel_id: r.channelId || null,
        title: r.title.slice(0, 300),
        channel_title: r.channelTitle.slice(0, 200),
        thumbnail_url: r.thumbnail,
        views: r.views,
        published_at: r.publishedAt,
        duration_seconds: r.durationSeconds,
        picked: r.picked,
        drop_reason: r.dropReason,
        transcript: keep.get(r.id)?.transcript ?? null,
        transcript_source: keep.get(r.id)?.transcript_source ?? null,
      })),
    );
  }

  const state: ResearchState = { ...session.state, results: rows, coverage: coverageLine(rows), searchedTopic: topicKey(topic), searchedAt: now.toISOString(), step: Math.max(session.state.step, 2) };
  await saveState(session.id, state, { topic });
  return { ok: true, data: { sessionId: session.id }, message: coverageLine(rows) };
}

// ---------------------------------------------------------------- step 2: picks and transcripts

export async function setPicks(sessionId: string, videoIds: string[]): Promise<Result> {
  const s = await getSession(sessionId);
  if (!s) return { ok: false, error: "That research is not here." };
  const ro = editable(s);
  if (ro) return { ok: false, error: ro };
  const ids = [...new Set(videoIds)];
  if (ids.length > MAX_PICKS) return { ok: false, error: `Pick up to ${MAX_PICKS} videos.` };
  const videos = await listVideos(sessionId);
  const allowed = new Set(videos.filter((v) => !v.drop_reason).map((v) => v.youtube_video_id));
  if (ids.some((id) => !allowed.has(id))) return { ok: false, error: "One of those videos breaks your competitor rules." };
  const db = studioDb();
  for (const v of videos) {
    const picked = ids.includes(v.youtube_video_id);
    if (picked !== v.picked) await db.from("competitor_videos").update({ picked }).eq("id", v.id);
  }
  const results = s.state.results.map((r) => ({ ...r, picked: ids.includes(r.id) }));
  await saveState(sessionId, { ...s.state, results });
  return { ok: true, data: undefined, message: `${ids.length} picked.` };
}

export async function startTranscripts(me: Member, sessionId: string): Promise<Result<{ jobId: string }>> {
  const s = await getSession(sessionId);
  if (!s) return { ok: false, error: "That research is not here." };
  const ro = editable(s);
  if (ro) return { ok: false, error: ro };
  const videos = (await listVideos(sessionId)).filter((v) => v.picked && !v.transcript);
  if (videos.length === 0) return { ok: false, error: "Tick at least one video without a transcript first." };
  const r = await startJob({
    type: "research.transcripts",
    title: `Competitor transcripts — ${s.topic}`.slice(0, 200),
    input: { session_id: s.id, videos: videos.map((v) => ({ id: v.youtube_video_id, title: v.title })) },
    keys: [],
    actor: actorOf(me),
  });
  if (!r.ok) return { ok: false, error: r.message };
  await recordRun(s, null, "transcripts", r.jobId, { videos: videos.map((v) => v.youtube_video_id) }, me.id);
  await saveState(s.id, { ...s.state, jobs: { ...s.state.jobs, transcripts: r.jobId } });
  return { ok: true, data: { jobId: r.jobId } };
}

export async function pasteTranscript(sessionId: string, videoId: string, text: string): Promise<Result> {
  const s = await getSession(sessionId);
  if (!s) return { ok: false, error: "That research is not here." };
  const ro = editable(s);
  if (ro) return { ok: false, error: ro };
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 60_000);
  if (clean.length < 40) return { ok: false, error: "Paste the whole transcript (it is too short)." };
  const { data } = await studioDb()
    .from("competitor_videos")
    .update({ transcript: clean, transcript_source: "pasted" })
    .eq("session_id", sessionId)
    .eq("youtube_video_id", videoId)
    .select("id");
  if (!data || (data as unknown[]).length === 0) return { ok: false, error: "That video is not in this research." };
  return { ok: true, data: undefined, message: "Transcript saved." };
}

// ---------------------------------------------------------------- Claude jobs (steps 3–6)

function profile(ch: Channel): Record<string, unknown> {
  return {
    name: ch.name,
    script_rules: ch.script_rules,
    title_pattern: ch.title_pattern,
    title_max_chars: ch.title_max_chars,
    title_must_include: ch.title_must_include,
    chapter_rules: ch.chapter_rules,
    min_length_seconds: ch.min_length_seconds,
    target_min_seconds: ch.target_min_seconds,
    target_max_seconds: ch.target_max_seconds,
    min_words: ch.min_words,
    words_per_minute: ch.words_per_minute,
    brand_terms: ch.brand_terms,
  };
}

function resultsForWorker(rows: ResultRow[]): Record<string, unknown>[] {
  return rows.slice(0, 25).map((r) => ({
    id: r.id,
    title: r.title,
    channel: r.channelTitle,
    views: r.views,
    published: r.publishedAt ? r.publishedAt.slice(0, 10) : null,
    competitor: r.competitor,
    close: r.close,
  }));
}

async function transcriptsFor(sessionId: string): Promise<{ id: string; video_id: string; title: string; text: string }[]> {
  return (await listVideos(sessionId))
    .filter((v) => v.picked && v.transcript)
    .map((v) => ({ id: v.youtube_video_id, video_id: v.youtube_video_id, title: v.title, text: v.transcript ?? "" }));
}

/** The plan's server rule: angles, titles and script parts need a YouTube search for the same topic in the last 24 hours. */
export async function requireRecentSearch(s: Pick<Session, "id" | "topic">, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - SEARCH_FRESH_MS).toISOString();
  const { data, error } = await studioDb()
    .from("research_runs")
    .select("kind, status, created_at, input")
    .eq("session_id", s.id)
    .eq("kind", "search")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return false;
  return hasRecentSearch((data ?? []) as never[], s.topic, now);
}

async function recordRun(s: Pick<Session, "id"> | null, projectId: string | null, kind: ResearchKind, jobId: string, input: Record<string, unknown>, userId: string | null): Promise<void> {
  await studioDb()
    .from("research_runs")
    .insert({ session_id: s?.id ?? null, project_id: projectId, kind, input, job_id: jobId, status: "running", tokens_in: 0, tokens_out: 0, searches: 0, cost_usd: 0, created_by: userId });
}

type ClaudeType = "llm.angles" | "llm.titles" | "llm.script_part" | "llm.rewrite_line";

/** Quote → refuse over the limit → start the job with the spend reserved on the Claude meter. */
export async function startClaudeJob(
  me: Member | null,
  opts: { type: ClaudeType | "llm.fact_list" | "llm.fact_check"; kind: ResearchKind; session: Session | null; projectId: string | null; title: string; input: Record<string, unknown>; maxTokens: number; searches?: number },
): Promise<Result<{ jobId: string }>> {
  if (!(await claudeConnected())) return { ok: false, error: "Not connected yet — add your key in Settings" };
  const promptChars = JSON.stringify(opts.input).length + 6000; // the job input plus the rules and prompt text
  const quote = await quoteClaude(opts.type, { promptChars, maxTokens: opts.maxTokens, searches: opts.searches ?? 0 });
  if (!quote.ok) return { ok: false, error: quote.message };
  const s = await getSettings();
  const r = await startJob({
    type: opts.type,
    projectId: opts.projectId,
    title: opts.title.slice(0, 200),
    input: {
      ...opts.input,
      session_id: opts.session?.id ?? null,
      model: quote.prices.model,
      prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
      usd_inr_rate: s.usd_inr_rate,
      max_tokens: opts.maxTokens,
    },
    keys: ["anthropic_api_key"],
    spend: quote.spend,
    actor: me ? actorOf(me) : null,
  });
  if (!r.ok) return { ok: false, error: r.message };
  await recordRun(opts.session, opts.projectId, opts.kind, r.jobId, { type: opts.type, estimate_usd: quote.usd }, me?.id ?? null);
  return { ok: true, data: { jobId: r.jobId }, message: quote.line };
}

async function researchContext(sessionId: string): Promise<{ s: Session; ch: Channel } | { error: string }> {
  const s = await getSession(sessionId);
  if (!s) return { error: "That research is not here." };
  const ro = editable(s);
  if (ro) return { error: ro };
  const ch = await getChannelById(s.channel_id);
  if (!ch) return { error: "The channel for this research is gone." };
  return { s, ch };
}

/** Steps 3, 4 and 5 all start here so the search-first rule is checked in one place. */
export async function startResearchClaude(
  me: Member,
  sessionId: string,
  what: { kind: "angles" } | { kind: "titles" } | { kind: "script_part"; part: 1 | 2 } | { kind: "rewrite_line"; lineIndex: number; reason: "similar" | "content"; line?: string },
  now = new Date(),
): Promise<Result<{ jobId: string }>> {
  const ctx = await researchContext(sessionId);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const { s, ch } = ctx;
  if (!(await requireRecentSearch(s, now))) return { ok: false, error: `${SEARCH_FIRST_MESSAGE}: no YouTube search for this topic in the last 24 hours.` };

  const base = { channel: profile(ch), topic: s.topic, searched: true, results: resultsForWorker(s.state.results) };
  const transcripts = await transcriptsFor(s.id);
  let r: Result<{ jobId: string }>;
  if (what.kind === "angles") {
    r = await startClaudeJob(me, { type: "llm.angles", kind: "angles", session: s, projectId: null, title: `Angles — ${s.topic}`, input: { ...base, transcripts }, maxTokens: CLAUDE_MAX_TOKENS["llm.angles"] });
  } else if (what.kind === "titles") {
    r = await startClaudeJob(me, { type: "llm.titles", kind: "titles", session: s, projectId: null, title: `Titles — ${s.topic}`, input: { ...base, angle: s.state.angle }, maxTokens: CLAUDE_MAX_TOKENS["llm.titles"] });
  } else if (what.kind === "script_part") {
    if (what.part === 2 && !s.state.part1.trim()) return { ok: false, error: "Write Part 1 first." };
    const words = Math.round(s.state.targetMinutes * (ch.words_per_minute || 179));
    const title = s.state.titles.find((t) => t.slot === (s.state.preferred ?? "A"))?.title ?? "";
    r = await startClaudeJob(me, {
      type: "llm.script_part",
      kind: "script_part",
      session: s,
      projectId: null,
      title: `Script part ${what.part} — ${s.topic}`,
      input: { ...base, transcripts, part: what.part, part1: what.part === 2 ? s.state.part1 : "", angle: s.state.angle, title, target_minutes: s.state.targetMinutes },
      maxTokens: scriptPartMaxTokens(words),
    });
  } else {
    const match = s.state.similarity?.matches.find((m) => m.line_index === what.lineIndex);
    const line = (what.reason === "similar" ? match?.line : what.line)?.trim();
    if (!line) return { ok: false, error: "That line is not in the script any more." };
    r = await startClaudeJob(me, {
      type: "llm.rewrite_line",
      kind: "rewrite_line",
      session: s,
      projectId: null,
      title: `Rewrite a line — ${s.topic}`,
      input: { channel: profile(ch), line, reason: what.reason, competitor_line: what.reason === "similar" ? match?.competitor_line ?? "" : "", context: s.state.script.slice(0, 3000) },
      maxTokens: CLAUDE_MAX_TOKENS["llm.rewrite_line"],
    });
  }
  if (r.ok) {
    const fresh = (await getSession(s.id)) ?? s;
    await saveState(s.id, { ...fresh.state, jobs: { ...fresh.state.jobs, [what.kind]: r.data.jobId } });
  }
  return r;
}

// ---------------------------------------------------------------- choices the member makes

export async function updateChoices(
  sessionId: string,
  patch: { step?: number; angle?: string; titles?: TitleRow[]; preferred?: "A" | "B" | "C" | null; targetMinutes?: number },
): Promise<Result> {
  const s = await getSession(sessionId);
  if (!s) return { ok: false, error: "That research is not here." };
  const ro = editable(s);
  if (ro && (patch.angle !== undefined || patch.titles || patch.preferred !== undefined || patch.targetMinutes !== undefined)) return { ok: false, error: ro };
  const ch = await getChannelById(s.channel_id);
  const max = ch?.title_max_chars ?? 90;
  const next: ResearchState = { ...s.state };
  if (patch.step !== undefined) next.step = Math.min(7, Math.max(1, Math.round(patch.step)));
  if (patch.angle !== undefined) next.angle = patch.angle.trim().slice(0, 500);
  if (patch.titles) {
    const bad = patch.titles.find((t) => t.title.length >= max + 1);
    if (bad) return { ok: false, error: `Title ${bad.slot} is ${bad.title.length} characters; keep it under ${max}.` };
    next.titles = (["A", "B", "C"] as const).map((slot) => {
      const t = patch.titles!.find((x) => x.slot === slot);
      const title = (t?.title ?? "").trim().slice(0, max);
      return { slot, title, content_labels: [...new Set(findContentHits(title).map((h) => h.label))] };
    });
  }
  if (patch.preferred !== undefined) next.preferred = patch.preferred;
  if (patch.targetMinutes !== undefined) next.targetMinutes = Math.min(60, Math.max(1, Number(patch.targetMinutes) || 10));
  await saveState(sessionId, next);
  return { ok: true, data: undefined, message: "Saved." };
}

/** Similarity (free, worker): the script against the picked competitors' transcripts. */
export async function startSimilarity(me: Member | null, s: Session, script: string, projectId: string | null = null): Promise<Result<{ jobId: string } | null>> {
  const transcripts = await transcriptsFor(s.id);
  if (!script.trim() || transcripts.length === 0) return { ok: true, data: null };
  const r = await startJob({
    type: "research.similarity",
    projectId,
    title: `Similarity check — ${s.topic}`.slice(0, 200),
    input: { session_id: s.id, script, transcripts },
    keys: [],
    actor: me ? actorOf(me) : null,
  });
  if (!r.ok) return { ok: false, error: r.message };
  await recordRun(s, projectId, "similarity", r.jobId, { chars: script.length }, me?.id ?? null);
  const fresh = (await getSession(s.id)) ?? s;
  await saveState(s.id, { ...fresh.state, jobs: { ...fresh.state.jobs, similarity: r.jobId } });
  return { ok: true, data: { jobId: r.jobId } };
}

export async function saveResearchScript(me: Member, sessionId: string, text: string): Promise<Result<{ jobId: string } | null>> {
  const s = await getSession(sessionId);
  if (!s) return { ok: false, error: "That research is not here." };
  const ro = editable(s);
  if (ro) return { ok: false, error: ro };
  if (text.length > 120_000) return { ok: false, error: "This script is too long." };
  await saveState(sessionId, { ...s.state, script: text, similarity: s.state.similarity ? { ...s.state.similarity, ignored: [] } : null });
  const fresh = (await getSession(sessionId))!;
  const sim = await startSimilarity(me, fresh, text);
  return sim.ok ? { ok: true, data: sim.data, message: "Script saved." } : { ok: true, data: null, message: `Script saved. ${sim.error}` };
}

export async function ignoreMatch(sessionId: string, lineIndex: number): Promise<Result> {
  const s = await getSession(sessionId);
  if (!s?.state.similarity) return { ok: false, error: "Nothing to ignore." };
  const ignored = [...new Set([...s.state.similarity.ignored, lineIndex])];
  await saveState(sessionId, { ...s.state, similarity: { ...s.state.similarity, ignored } });
  return { ok: true, data: undefined };
}

// ---------------------------------------------------------------- step 7: create video

export async function createVideoFromResearch(me: Member, sessionId: string): Promise<Result<{ projectId: string }>> {
  const ctx = await researchContext(sessionId);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const { s, ch } = ctx;
  const script = s.state.script.trim() ? s.state.script : joinParts(s.state.part1, s.state.part2);
  const check = createVideoCheck(script, ch, s.state.titles);
  if (!check.ok) return { ok: false, error: check.reason };
  const preferred = s.state.preferred ?? "A";
  const main = s.state.titles.find((t) => t.slot === preferred && t.title.trim()) ?? s.state.titles.find((t) => t.title.trim())!;

  const projectId = await createProject(
    { channelId: ch.id, title: main.title.slice(0, 200), startMode: "research", look: ch.default_look, scriptText: script, factsAlreadyFixed: "", plannedPublishAt: null },
    { id: me.id, name: me.display_name },
  );
  const db = studioDb();
  const titles = s.state.titles.filter((t) => t.title.trim());
  if (titles.length) {
    await db.from("project_titles").insert(titles.map((t) => ({ project_id: projectId, slot: t.slot, title: t.title.slice(0, 100), preferred: t.slot === main.slot, why: t.slot === main.slot ? s.state.why.slice(0, 500) : "" })));
  }
  const facts = s.state.facts.filter((f) => f.claim.trim());
  if (facts.length) {
    await db.from("fact_items").insert(facts.map((f, i) => ({ project_id: projectId, idx: i + 1, claim: f.claim.slice(0, 1000), script_line: f.line.slice(0, 2000), status: "unchecked", source_urls: [] })));
  }
  await saveState(s.id, { ...s.state, script, step: 7 }, { project_id: projectId });
  await addActivity(projectId, me.id, `Made from Research ("${s.topic}") with ${titles.length} title${titles.length === 1 ? "" : "s"} and ${facts.length} fact${facts.length === 1 ? "" : "s"} to check.`);
  return { ok: true, data: { projectId }, message: "Video created." };
}

/** Project → Script saved: run the similarity check again when the project came from Research. */
export async function onProjectScriptSaved(projectId: string, script: string): Promise<void> {
  const { data } = await studioDb().from("research_sessions").select(SESSION_COLUMNS).eq("project_id", projectId).limit(1);
  const row = ((data ?? []) as SessionRow[])[0];
  if (!row) return;
  const s = { ...row, state: readState(row.state) };
  await saveState(s.id, { ...s.state, script });
  await startSimilarity(null, { ...s, state: { ...s.state, script } }, script, projectId).catch(() => null);
}

// ---------------------------------------------------------------- results back from the worker

/** Job type → research run kind. */
export const KIND_OF_TYPE: Record<string, ResearchKind> = {
  "research.transcripts": "transcripts",
  "research.similarity": "similarity",
  "llm.angles": "angles",
  "llm.titles": "titles",
  "llm.script_part": "script_part",
  "llm.rewrite_line": "rewrite_line",
  "llm.fact_list": "fact_list",
  "llm.fact_check": "fact_check",
};

type Usage = { tokens_in?: number; tokens_out?: number; searches?: number; cost_usd?: number };

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Saves a finished research job into its run row and the session state. Safe to call twice (the worker callback and
 * the page both call it; the second call does nothing).
 */
export async function applyResearchJob(jobId: string, jobIn?: JobRow, resultIn?: Record<string, unknown>): Promise<boolean> {
  const db = studioDb();
  const { data: runData } = await db.from("research_runs").select("id, session_id, project_id, kind, status, input").eq("job_id", jobId).maybeSingle();
  let run = runData as { id: string; session_id: string | null; project_id: string | null; kind: ResearchKind; status: string; input: Record<string, unknown> } | null;
  if (run?.status === "done") return false;
  const job = jobIn ?? (await loadJob(jobId));
  if (!job) return false;
  if (!run) {
    // A job started again from its progress card (Try again) has a new id: give it its own run row.
    const kind = KIND_OF_TYPE[job.type];
    if (!kind) return false;
    const sessionId = typeof job.input?.session_id === "string" ? job.input.session_id : null;
    const { data: made } = await db
      .from("research_runs")
      .insert({ session_id: sessionId, project_id: job.project_id ?? null, kind, input: { type: job.type, retry: true }, job_id: job.id, status: "running", tokens_in: 0, tokens_out: 0, searches: 0, cost_usd: 0, created_by: job.created_by ?? null })
      .select("id, session_id, project_id, kind, status, input")
      .single();
    if (!made) return false;
    run = made as NonNullable<typeof run>;
  }
  if (job.status === "failed" || job.status === "cancelled") {
    await db.from("research_runs").update({ status: "failed" }).eq("id", run.id);
    return false;
  }
  if (job.status !== "done") return false;
  const result = (resultIn ?? job.result ?? {}) as Record<string, unknown>;
  const usage = (result.usage ?? {}) as Usage;

  // Claim the run first so a second caller stops here.
  const { data: claimed } = await db
    .from("research_runs")
    .update({ status: "done", output: stripUsage(result), tokens_in: Math.round(num(usage.tokens_in)), tokens_out: Math.round(num(usage.tokens_out)), searches: Math.round(num(usage.searches)), cost_usd: num(usage.cost_usd) })
    .eq("id", run.id)
    .eq("status", "running")
    .select("id");
  if (!claimed || (claimed as unknown[]).length === 0) return false;

  if (run.project_id && !run.session_id) return true; // fact jobs: the Fact check panel reads them (lib/facts.ts)
  if (!run.session_id) return true;
  const s = await getSession(run.session_id);
  if (!s) return true;
  const state = { ...s.state };

  switch (run.kind) {
    case "transcripts": {
      const rows = Array.isArray(result.transcripts) ? (result.transcripts as { id: string; status: string; text: string }[]) : [];
      for (const t of rows) {
        if (t.status === "ok" && t.text) await db.from("competitor_videos").update({ transcript: t.text, transcript_source: "auto" }).eq("session_id", s.id).eq("youtube_video_id", t.id);
      }
      break;
    }
    case "angles":
      state.angles = (Array.isArray(result.angles) ? (result.angles as Angle[]) : []).slice(0, 5);
      state.step = Math.max(state.step, 3);
      break;
    case "titles": {
      const rows = Array.isArray(result.titles) ? (result.titles as TitleRow[]) : [];
      state.titles = rows;
      state.preferred = (["A", "B", "C"] as const).find((x) => x === result.preferred) ?? "A";
      state.why = String(result.why ?? "");
      state.step = Math.max(state.step, 4);
      break;
    }
    case "script_part": {
      const part = num(result.part) === 2 ? 2 : 1;
      const text = String(result.script ?? "");
      const facts = Array.isArray(result.facts) ? (result.facts as FactDraft[]) : [];
      if (part === 1) {
        state.part1 = text;
        state.part2 = "";
        state.facts = facts;
      } else {
        state.part2 = text;
        state.facts = [...state.facts, ...facts];
      }
      state.script = joinParts(state.part1, state.part2);
      state.step = Math.max(state.step, 5);
      break;
    }
    case "rewrite_line": {
      const newLine = String(result.line ?? "").trim();
      const job = jobIn ?? (await loadJob(jobId));
      const oldLine = String((job?.input as Record<string, unknown> | undefined)?.line ?? "");
      if (newLine && oldLine) state.script = replaceLine(state.script, oldLine, newLine);
      break;
    }
    case "similarity": {
      const matches = Array.isArray(result.matches) ? (result.matches as SimilarityMatch[]) : [];
      state.similarity = { matches, ignored: [], compared: num(result.compared), checkedAt: new Date().toISOString() };
      break;
    }
    default:
      break;
  }
  const { data: costs } = await db.from("research_runs").select("cost_usd").eq("session_id", s.id);
  const total = ((costs ?? []) as { cost_usd: number | string | null }[]).reduce((a, r) => a + num(r.cost_usd), 0);
  await saveState(s.id, state, { total_cost_usd: Math.round(total * 1e6) / 1e6 });

  // A finished script or a rewritten line is compared with the competitors again (free).
  if ((run.kind === "script_part" || run.kind === "rewrite_line") && !s.project_id) {
    const fresh = await getSession(s.id);
    if (fresh) await startSimilarity(null, fresh, fresh.state.script).catch(() => null);
  }
  return true;
}

function stripUsage(result: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...result };
  delete rest.usage;
  return rest;
}

export async function onResearchJobComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  await applyResearchJob(job.id, job, result);
}

/** Settings → Claude → Test: a 5-token call on the Claude meter (cost shown first, under ₹1). */
export async function startClaudeKeyTest(me: Member): Promise<Result<{ jobId: string }>> {
  if (!(await claudeConnected())) return { ok: false, error: "Not connected yet — add your key in Settings" };
  const quote = await quoteClaude("llm.key_test", { promptChars: 200, maxTokens: CLAUDE_MAX_TOKENS["llm.key_test"] });
  if (!quote.ok) return { ok: false, error: quote.message };
  const s = await getSettings();
  const r = await startJob({
    type: "llm.key_test",
    title: "Test the Claude key",
    input: {
      model: quote.prices.model,
      prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
      usd_inr_rate: s.usd_inr_rate,
      max_tokens: CLAUDE_MAX_TOKENS["llm.key_test"],
    },
    keys: ["anthropic_api_key"],
    spend: quote.spend,
    actor: actorOf(me),
  });
  return r.ok ? { ok: true, data: { jobId: r.jobId }, message: quote.line } : { ok: false, error: r.message };
}

// ---------------------------------------------------------------- Phase 16: wrap-up "next topic" (search first)

export type NextTopicResult = { id: string; title: string; channel: string; views: number | null; competitor: boolean; close: boolean };
export type NextTopicSearch = { runId: string; topic: string; coverage: string; results: NextTopicResult[] };

/**
 * Step 13's "Search YouTube first": the same free YouTube search as Research, saved as a `search` run on the video
 * (no session). The wrap-up can only save a next-topic idea that has such a run for the same topic (server rule).
 */
export async function searchNextTopic(me: Member, projectId: string, channelId: string, topicIn: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<Result<NextTopicSearch>> {
  const topic = topicIn.trim().slice(0, 300);
  if (topic.length < 3) return { ok: false, error: "Type a topic of at least 3 letters." };
  const channel = await getChannelById(channelId);
  if (!channel) return { ok: false, error: "The channel for this video is gone." };
  const found = await searchYouTube(topic, fetchImpl, now);
  if (!found.ok) return { ok: false, error: (found as YtFailure).message };
  const rules = await competitorRules(channel.id);
  const competitors = channel.competitors.flatMap((c) => [c.name, c.handle]).filter(Boolean);
  const rows = pickResults(topic, found.videos, found.channels, { rules, competitors, now });
  const results: NextTopicResult[] = rows.slice(0, 10).map((r) => ({ id: r.id, title: r.title.slice(0, 200), channel: r.channelTitle.slice(0, 120), views: r.views, competitor: r.competitor, close: r.close }));
  const coverage = coverageLine(rows);
  const { data, error } = await studioDb()
    .from("research_runs")
    .insert({
      session_id: null,
      project_id: projectId,
      kind: "search",
      input: { topic, topic_key: topicKey(topic), for: "wrap_up" },
      output: { count: rows.length, units: found.unitsUsed, coverage, results, worker_results: resultsForWorker(rows) },
      tokens_in: 0,
      tokens_out: 0,
      searches: 0,
      cost_usd: 0,
      status: "done",
      created_by: me.id,
      created_at: now.toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: "Could not save the search. Try again." };
  return { ok: true, data: { runId: (data as { id: string }).id, topic, coverage, results }, message: coverage };
}

/** The wrap-up search run for this video, if it is for the same topic and less than 24 hours old. */
export async function wrapUpSearchRun(projectId: string, runId: string, topic: string, now = new Date()): Promise<{ id: string; output: Record<string, unknown> } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return null;
  const { data } = await studioDb().from("research_runs").select("id, project_id, kind, status, created_at, input, output").eq("id", runId).maybeSingle();
  const r = data as { id: string; project_id: string | null; kind: string; status: string; created_at: string; input: unknown; output: Record<string, unknown> | null } | null;
  if (!r || r.project_id !== projectId) return null;
  return hasRecentSearch([r], topic, now) ? { id: r.id, output: r.output ?? {} } : null;
}

/** "Suggest next topic with Claude": up to 5 angles from the wrap-up search's results (Claude meter, cost first). */
export async function startNextTopicIdeas(me: Member, projectId: string, channelId: string, runId: string, topic: string): Promise<Result<{ jobId: string }>> {
  const run = await wrapUpSearchRun(projectId, runId, topic);
  if (!run) return { ok: false, error: `${SEARCH_FIRST_MESSAGE}: no YouTube search for this topic in the last 24 hours.` };
  const channel = await getChannelById(channelId);
  if (!channel) return { ok: false, error: "The channel for this video is gone." };
  const results = Array.isArray(run.output.worker_results) ? run.output.worker_results : [];
  return startClaudeJob(me, {
    type: "llm.angles",
    kind: "angles",
    session: null,
    projectId,
    title: `Next topic ideas — ${topic}`.slice(0, 200),
    input: { channel: profile(channel), topic, searched: true, results, transcripts: [], for: "wrap_up" },
    maxTokens: CLAUDE_MAX_TOKENS["llm.angles"],
  });
}
