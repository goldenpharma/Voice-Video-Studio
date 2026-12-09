import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { NotConnected } from "@/components/ui";
import { listJobViews, type JobFilter } from "@/lib/jobs";
import { workerConnected } from "@/lib/worker-config";
import { JobsList } from "./JobsList";

export const metadata: Metadata = { title: "Jobs" };
export const dynamic = "force-dynamic";

const FILTERS: JobFilter[] = ["running", "failed", "all"];

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const member = await requireMember();
  const { filter: raw } = await searchParams;
  const filter: JobFilter = FILTERS.includes(raw as JobFilter) ? (raw as JobFilter) : "all";

  let body: React.ReactNode;
  try {
    const [jobs, connected] = await Promise.all([listJobViews(filter), workerConnected()]);
    body = (
      <>
        {connected ? null : <NotConnected isOwner={member.role === "owner"} what="Worker" className="mb-4" />}
        <JobsList filter={filter} initial={jobs} />
      </>
    );
  } catch {
    body = <RetryError reason="Could not read the jobs." fix="Reload the page. If it keeps happening, check the database settings on the server." />;
  }

  return (
    <div>
      <PageHeader title="Jobs" line="Work the worker is doing or has done in the last 7 days: voices, transcripts and videos." />
      {body}
    </div>
  );
}
