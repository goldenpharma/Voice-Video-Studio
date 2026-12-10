import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { SourcePicker } from "@/components/shorts/SourcePicker";
import { listSourceCards, type SourceCard } from "@/lib/shorts";
import { workerConnected } from "@/lib/worker-config";

export const metadata: Metadata = { title: "Shorts" };
export const dynamic = "force-dynamic";

/** Phase 14 — pick a finished video to cut Shorts from. Every member. */
export default async function ShortsPage() {
  const member = await requireMember();
  let cards: SourceCard[];
  let workerOn: boolean;
  try {
    [cards, workerOn] = await Promise.all([listSourceCards(), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load your videos." fix="Check your internet and reload the page." />;
  }
  return (
    <>
      <PageHeader title="Shorts" line="Find the best 30–60 second moments in a finished video and make tall Shorts with big captions." />
      <SourcePicker cards={cards} workerOn={workerOn} isOwner={member.role === "owner"} />
    </>
  );
}
