import type { Metadata } from "next";
import Link from "next/link";
import { Lock } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { listChannels } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { loadClaudePrices } from "@/lib/claude-money";
import type { ClaudePrices } from "@/lib/claude-core";
import { listVoiceCards, usableVoices } from "@/lib/voices";
import { defaultTargetMinutes } from "@/lib/auto/engine-core";
import type { Channel } from "@/lib/channels-core";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, EmptyState, ErrorState } from "@/components/ui";
import { AutoNewForm, type ChannelChoice, type VoiceChoice } from "@/components/auto/AutoNewForm";

export const metadata: Metadata = { title: "New video from prompt" };
export const dynamic = "force-dynamic";

const LINE = "Type one idea and pick a channel. The studio writes, voices, builds and checks the video by itself, and stops at Ready to schedule.";

export default async function NewFromPromptPage() {
  const member = await requireMember();
  if (member.role !== "owner") {
    return (
      <div>
        <PageHeader title="New video from prompt" line={LINE} />
        <Card className="mx-auto mt-6 flex max-w-md flex-col items-center gap-3 text-center">
          <Lock className="h-6 w-6 text-zinc-400" aria-hidden />
          <p className="font-medium">Only the owner can start an automatic video.</p>
          <Link href="/auto" className="inline-flex min-h-11 items-center text-sm text-indigo-600 hover:underline dark:text-indigo-400">
            Watch the videos being made
          </Link>
        </Card>
      </div>
    );
  }

  let channels: Channel[] | null = null;
  let voices: VoiceChoice[] = [];
  let capInr = 500;
  let prices: ClaudePrices | null = null;
  try {
    const [c, v, s, p] = await Promise.all([listChannels(), listVoiceCards(member.id).catch(() => []), getSettings(), loadClaudePrices().catch(() => null)]);
    channels = c;
    prices = p;
    capInr = s.per_video_cap_inr;
    voices = usableVoices(v).map((x) => ({ id: x.id, name: x.name, provider: x.provider, language: x.language, isPaid: x.isPaid }));
  } catch {
    channels = null;
  }

  const choices: ChannelChoice[] = (channels ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    language: c.language,
    look: c.default_look,
    voiceId: c.default_voice_id,
    minutes: defaultTargetMinutes(c),
    wordsPerMinute: c.words_per_minute || 179,
  }));

  return (
    <div>
      <PageHeader title="New video from prompt" line={LINE} />
      {channels === null ? (
        <ErrorState reason="Could not load your channels." fix="Check your internet and reload the page." />
      ) : channels.length === 0 ? (
        <EmptyState text="No channels yet. The five channels appear once the database is set up." />
      ) : (
        <AutoNewForm channels={choices} voices={voices} capInr={capInr} claudePrices={prices} />
      )}
    </div>
  );
}
