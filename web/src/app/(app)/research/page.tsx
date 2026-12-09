import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { ResearchView, type ResearchData } from "@/components/research/ResearchView";
import { listChannels } from "@/lib/channels";
import { claudeMeter } from "@/lib/claude-money";
import { CLAUDE_MAX_TOKENS, estimateClaudeInr, scriptPartMaxTokens } from "@/lib/claude-core";
import { claudeConnected, getSession, listSessions, listVideos } from "@/lib/research";
import { minWordsFor, readState, researchCosts } from "@/lib/research-core";
import { youtubeConnected, youtubeSearchesLeft } from "@/lib/youtube";
import { workerConnected } from "@/lib/worker-config";
import { loadJob } from "@/lib/jobs";
import type { ResearchKind } from "@/lib/research-core";

export const metadata: Metadata = { title: "Research" };
export const dynamic = "force-dynamic";

export default async function ResearchPage({ searchParams }: { searchParams: Promise<{ channel?: string; session?: string }> }) {
  const member = await requireMember();
  const isOwner = member.role === "owner";
  const { channel: channelSlug, session: sessionId } = await searchParams;
  let data: ResearchData;
  try {
    const channels = await listChannels();
    const session = sessionId ? await getSession(sessionId) : null;
    const channel = (session ? channels.find((c) => c.id === session.channel_id) : channels.find((c) => c.slug === channelSlug)) ?? channels[0] ?? null;
    if (!channel) return <RetryError reason="No channels are set up yet." fix="Add the channel profiles in Channels first." />;
    const [meter, claudeOn, ytOn, left, worker, history, videos] = await Promise.all([
      claudeMeter(),
      claudeConnected(),
      youtubeConnected(),
      youtubeSearchesLeft(),
      workerConnected(),
      listSessions(channel.id),
      session ? listVideos(session.id) : Promise.resolve([]),
    ]);
    const state = session?.state ?? readState({});
    const activeJobs: Partial<Record<ResearchKind, string>> = {};
    for (const [kind, id] of Object.entries(state.jobs) as [ResearchKind, string][]) {
      const j = await loadJob(id).catch(() => null);
      if (j && (j.status === "queued" || j.status === "running" || j.status === "failed")) activeJobs[kind] = id;
    }
    const transcriptChars = videos.filter((v) => v.picked && v.transcript).reduce((a, v) => a + Math.min((v.transcript ?? "").length, 8000), 0);
    const costs = researchCosts(state, channel, transcriptChars, meter.prices, estimateClaudeInr, {
      angles: CLAUDE_MAX_TOKENS["llm.angles"],
      titles: CLAUDE_MAX_TOKENS["llm.titles"],
      rewrite: CLAUDE_MAX_TOKENS["llm.rewrite_line"],
      part: scriptPartMaxTokens,
    });
    data = {
      channels: channels.map((c) => ({ id: c.id, slug: c.slug, name: c.name })),
      channel: { id: channel.id, slug: channel.slug, name: channel.name, titleMax: channel.title_max_chars, wpm: channel.words_per_minute || 179, minWords: minWordsFor(channel) },
      session: session
        ? { id: session.id, topic: session.topic, projectId: session.project_id, totalUsd: Number(session.total_cost_usd) || 0, state, createdAt: session.created_at }
        : null,
      videos: videos.map((v) => ({ id: v.youtube_video_id, title: v.title, picked: v.picked, hasTranscript: Boolean(v.transcript), source: v.transcript_source, dropReason: v.drop_reason })),
      history: history.map((h) => ({ id: h.id, topic: h.topic, createdAt: h.created_at, totalUsd: Number(h.total_cost_usd) || 0, madeVideo: Boolean(h.project_id) })),
      claude: { connected: claudeOn, pill: meter.pill, line: meter.line, stopped: meter.level === "stopped", costs },
      youtube: { connected: ytOn, searchesLeft: left },
      worker,
      isOwner,
      activeJobs,
    };
  } catch {
    return <RetryError reason="Could not load Research." fix="Reload the page. If it keeps happening, check the database settings on the server." />;
  }
  return (
    <div>
      <PageHeader title="Research" line="Each step shows its cost before it runs." />
      <ResearchView key={`${data.channel.id}-${data.session?.id ?? "new"}`} data={data} />
    </div>
  );
}
