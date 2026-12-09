import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { getChannelBySlug } from "@/lib/channels";
import { channelToForm, type Channel } from "@/lib/channels-core";
import { PageHeader } from "@/components/shell/PageHeader";
import { ErrorState } from "@/components/ui";
import { ChannelForm } from "./ChannelForm";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) };
}

export default async function ChannelPage({ params }: { params: Promise<{ slug: string }> }) {
  const member = await requireMember();
  const { slug } = await params;
  let channel: Channel | null;
  try {
    channel = await getChannelBySlug(slug);
  } catch {
    return <ErrorState reason="Could not load this channel." fix="Check your internet and reload the page." />;
  }
  if (!channel) notFound();
  const isOwner = member.role === "owner";

  return (
    <div>
      <Link href="/channels" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-zinc-500 hover:underline dark:text-zinc-400">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All channels
      </Link>
      <PageHeader title={channel.name} line="This channel's script rules, look, voice and upload defaults." />
      <ChannelForm slug={channel.slug} initial={channelToForm(channel)} canEdit={isOwner} />
    </div>
  );
}
