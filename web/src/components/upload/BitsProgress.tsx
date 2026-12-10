"use client";

import { useRouter } from "next/navigation";
import { JobProgress } from "@/components/jobs/JobProgress";
import type { PackView, Want } from "@/lib/upload-pack";

/** The Claude run for the hook, tags or pinned comment, shown under the section it was asked from. */
export type BitsRun = { jobId: string; want: Want | null };

export function BitsProgress({ data, bits, want, fallback = false }: { data: PackView; bits: BitsRun | null; want: Want; fallback?: boolean }) {
  const router = useRouter();
  if (!bits) return null;
  // A run found on page load does not say what it was for: it is shown under the hook.
  if (bits.want !== want && !(bits.want === null && fallback)) return null;
  return <JobProgress jobId={bits.jobId} initial={data.bitsJob?.id === bits.jobId ? data.bitsJob : null} onFinished={() => router.refresh()} />;
}
