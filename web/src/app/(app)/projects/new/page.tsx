import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { listChannels } from "@/lib/channels";
import type { Channel } from "@/lib/channels-core";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState, ErrorState } from "@/components/ui";
import { NewVideoForm } from "./NewVideoForm";

export const metadata: Metadata = { title: "New video" };
export const dynamic = "force-dynamic";

export default async function NewVideoPage({ searchParams }: { searchParams: Promise<{ start?: string; channel?: string }> }) {
  await requireMember();
  const { start, channel } = await searchParams;
  let channels: Channel[] | null;
  try {
    channels = await listChannels();
  } catch {
    channels = null;
  }
  const mode = start === "voiceover" || start === "research" ? start : "script";

  return (
    <div>
      <PageHeader title="New video" line="Pick a channel, choose how to start, and give the video a working title." />
      {channels === null ? (
        <ErrorState reason="Could not load your channels." fix="Check your internet and reload the page." />
      ) : channels.length === 0 ? (
        <EmptyState text="No channels yet. The five channels appear once the database is set up." />
      ) : (
        <NewVideoForm channels={channels} initialMode={mode} initialChannel={channels.find((c) => c.slug === channel)?.id ?? null} />
      )}
    </div>
  );
}
