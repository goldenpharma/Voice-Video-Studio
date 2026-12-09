import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { listChannels } from "@/lib/channels";
import { ALTERED_LABELS, LANGUAGE_LABELS, LOOK_LABELS, type Channel } from "@/lib/channels-core";
import { formatDuration } from "@/lib/format";
import { PageHeader } from "@/components/shell/PageHeader";
import { ChannelBadge } from "@/components/channels/ChannelBadge";
import { Card, EmptyState, ErrorState, Pill } from "@/components/ui";
import { studioDb } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Channels" };
export const dynamic = "force-dynamic";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <dt className="text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className="min-w-0 truncate text-right">{value}</dd>
    </div>
  );
}

/** Names of the channels' default voices (empty when the voices table cannot be read yet). */
async function defaultVoiceNames(channels: Channel[]): Promise<Map<string, string>> {
  const ids = [...new Set(channels.map((c) => c.default_voice_id).filter((v): v is string => Boolean(v)))];
  if (!ids.length) return new Map();
  const { data } = await studioDb().from("voices").select("id, name").in("id", ids);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((v) => [v.id, v.name]));
}

export default async function ChannelsPage() {
  await requireMember();
  let channels: Channel[] | null = null;
  try {
    channels = await listChannels();
  } catch {
    channels = null;
  }
  const voiceNames = await defaultVoiceNames(channels ?? []);

  return (
    <div>
      <PageHeader title="Channels" line="The rules and upload defaults for each of your channels." />
      {channels === null ? (
        <ErrorState reason="Could not load your channels." fix="Check your internet and reload the page." />
      ) : channels.length === 0 ? (
        <EmptyState text="No channels yet. The owner's five channels appear here once the database is set up." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {channels.map((c) => (
            <Link key={c.id} href={`/channels/${c.slug}`} className="group">
              <Card className="h-full transition-colors group-hover:border-indigo-500">
                <div className="mb-3 flex items-center gap-3">
                  <ChannelBadge slug={c.slug} name={c.name} />
                  <div className="min-w-0">
                    <h2 className="truncate font-heading text-xl leading-tight">{c.name}</h2>
                    <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{c.handle || "No handle yet"}</p>
                  </div>
                </div>
                <dl className="space-y-1">
                  <Row label="Look" value={LOOK_LABELS[c.default_look]} />
                  <Row label="Language" value={LANGUAGE_LABELS[c.language]} />
                  <Row label="Altered content" value={ALTERED_LABELS[c.altered_content]} />
                  <Row label="Minimum length" value={formatDuration(c.min_length_seconds)} />
                  <Row label="Default voice" value={(c.default_voice_id && voiceNames.get(c.default_voice_id)) || c.default_voice_note || "Not set"} />
                </dl>
                <div className="mt-3">
                  <Pill tone="grey">YouTube: Not connected</Pill>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
