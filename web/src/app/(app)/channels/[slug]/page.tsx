import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { getChannelBySlug, getCompetitorRules } from "@/lib/channels";
import { CompetitorRulesCard } from "@/components/channels/CompetitorRulesCard";
import { DEFAULT_COMPETITOR_RULES } from "@/lib/youtube-core";
import { channelToForm, type Channel } from "@/lib/channels-core";
import { PageHeader } from "@/components/shell/PageHeader";
import { ErrorState, Tabs } from "@/components/ui";
import { ChannelNotes } from "@/components/channels/ChannelNotes";
import { channelNotes } from "@/lib/uploads";
import { ChannelForm, type VoiceChoice } from "./ChannelForm";
import { listVoiceCards } from "@/lib/voices";
import { PROVIDERS } from "@/lib/voice-core";
import { connectionView } from "@/lib/youtube-oauth";
import { CONNECT_MESSAGES, isConnectCode } from "@/lib/youtube-oauth-core";
import { YouTubeConnectionCard } from "@/components/channels/YouTubeConnectionCard";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
  };
}

export default async function ChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ yt?: string; tab?: string }>;
}) {
  const member = await requireMember();
  const { slug } = await params;
  const { yt, tab: rawTab } = await searchParams;
  const tab = rawTab === "notes" ? "notes" : "profile";
  let channel: Channel | null;
  try {
    channel = await getChannelBySlug(slug);
  } catch {
    return (
      <ErrorState
        reason="Could not load this channel."
        fix="Check your internet and reload the page."
      />
    );
  }
  if (!channel) notFound();
  const isOwner = member.role === "owner";
  // Voices that can be used now (paid services only once their key is saved). Empty if the list cannot be read.
  const voices: VoiceChoice[] = await listVoiceCards(member.id)
    .then((cards) =>
      cards
        .filter((c) => c.connected)
        .map((c) => ({
          id: c.id,
          name: c.name,
          language: c.language,
          line: `${c.isClone ? "Your voice" : PROVIDERS[c.provider].label}, ${c.isPaid ? "paid" : "free"}`,
        })),
    )
    .catch(() => []);
  const rules =
    (await getCompetitorRules(channel.slug).catch(() => null)) ??
    DEFAULT_COMPETITOR_RULES;
  // Phase 16: the YouTube connection is the owner's alone; editors never see it. No token ever reaches the page.
  const connection = isOwner
    ? await connectionView(channel.id).catch(() => null)
    : null;
  const ytMessage =
    isOwner && isConnectCode(yt)
      ? {
          text: CONNECT_MESSAGES[yt],
          bad: !["connected", "disconnected"].includes(yt),
        }
      : null;

  return (
    <div>
      <Link
        href="/channels"
        className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> All channels
      </Link>
      <PageHeader
        title={channel.name}
        line="This channel's script rules, look, voice and upload defaults."
      />
      <div className="mb-4">
        <Tabs
          label="Channel"
          active={tab}
          items={[
            {
              id: "profile",
              label: "Profile",
              href: `/channels/${channel.slug}`,
            },
            {
              id: "notes",
              label: "Notes",
              href: `/channels/${channel.slug}?tab=notes`,
            },
          ]}
        />
      </div>
      {tab === "notes" ? (
        <NotesTab channelId={channel.id} />
      ) : (
        <>
          <ChannelForm
            slug={channel.slug}
            initial={channelToForm(channel)}
            canEdit={isOwner}
            voices={voices}
          />
          <CompetitorRulesCard
            slug={channel.slug}
            initial={rules}
            canEdit={isOwner}
          />
          {isOwner ? (
            connection ? (
              <YouTubeConnectionCard
                slug={channel.slug}
                name={channel.name}
                data={connection}
                message={ytMessage}
              />
            ) : (
              <ErrorState
                reason="Could not load the YouTube connection."
                fix="Reload the page."
              />
            )
          ) : null}
        </>
      )}
    </div>
  );
}

async function NotesTab({ channelId }: { channelId: string }) {
  try {
    return <ChannelNotes notes={await channelNotes(channelId)} />;
  } catch {
    return (
      <ErrorState reason="Could not load the notes." fix="Reload the page." />
    );
  }
}
