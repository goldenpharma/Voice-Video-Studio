import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getRunView, type RunView } from "@/lib/auto/engine";
import { PageHeader } from "@/components/shell/PageHeader";
import { ErrorState } from "@/components/ui";
import { RunPanel } from "@/components/auto/RunPanel";

export const metadata: Metadata = { title: "Video from a prompt" };
export const dynamic = "force-dynamic";

export default async function RunPage({ params }: { params: Promise<{ runId: string }> }) {
  const member = await requireMember();
  const { runId } = await params;
  let run: RunView | null;
  try {
    run = await getRunView(runId);
  } catch {
    return (
      <div>
        <PageHeader title="Video from a prompt" line="The studio is making this video step by step." />
        <ErrorState reason="Could not load this run." fix="Check your internet and reload the page." />
      </div>
    );
  }
  if (!run) notFound();
  return (
    <div>
      <PageHeader title={run.projectTitle} line="The studio is making this video step by step. You can close this page; the work carries on." />
      <RunPanel initial={run} isOwner={member.role === "owner"} />
    </div>
  );
}
