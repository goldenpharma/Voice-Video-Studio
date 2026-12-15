import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { listRuns, type RunCard } from "@/lib/auto/engine";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState, ErrorState } from "@/components/ui";
import { RunList } from "@/components/auto/RunList";

export const metadata: Metadata = { title: "Videos from a prompt" };
export const dynamic = "force-dynamic";

export default async function AutoRunsPage() {
  const member = await requireMember();
  const isOwner = member.role === "owner";
  let runs: RunCard[] | null | "error";
  try {
    runs = await listRuns({ limit: 50 });
  } catch {
    runs = "error";
  }
  const startButton = isOwner ? (
    <Link href="/auto/new" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
      New video from prompt
    </Link>
  ) : undefined;
  return (
    <div>
      <PageHeader title="Videos from a prompt" line="Videos the studio is making by itself from one idea, newest first." action={startButton} />
      {runs === "error" ? (
        <ErrorState reason="Could not load the runs." fix="Check your internet and reload the page." />
      ) : runs === null ? (
        <EmptyState text="Videos from a prompt are not set up yet. The database update is waiting for the owner." />
      ) : runs.length === 0 ? (
        <EmptyState text={isOwner ? "No videos from a prompt yet. Press New video from prompt to start one." : "No videos from a prompt yet. The owner starts them."} />
      ) : (
        <RunList runs={runs} />
      )}
    </div>
  );
}
