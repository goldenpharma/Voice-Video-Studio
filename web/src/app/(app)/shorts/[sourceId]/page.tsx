import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { shortsPageData } from "@/lib/shorts";
import { workerConnected } from "@/lib/worker-config";
import { Card } from "@/components/ui";
import { RetryError } from "@/components/projects/RetryError";
import { ShortsStudio } from "@/components/shorts/ShortsStudio";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shorts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Phase 14 — the moments of one finished video, the Look, and the made Shorts. Every member. */
export default async function ShortsSourcePage({ params, searchParams }: { params: Promise<{ sourceId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const me = await requireMember();
  const { sourceId } = await params;
  const { tab } = await searchParams;
  if (!UUID.test(sourceId)) return <Missing />;
  let data: Awaited<ReturnType<typeof shortsPageData>>;
  let workerOn = false;
  try {
    [data, workerOn] = await Promise.all([shortsPageData(sourceId), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load these Shorts." fix="Reload the page." />;
  }
  if (!data) return <Missing />;
  return <ShortsStudio data={data} workerOn={workerOn} isOwner={me.role === "owner"} initialTab={tab === "made" ? "made" : "moments"} />;
}

function Missing() {
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 text-center">
      <p className="font-medium">Those Shorts are not here any more.</p>
      <Link href="/shorts" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
        Open Shorts
      </Link>
    </Card>
  );
}
