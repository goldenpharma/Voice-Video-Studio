"use client";

import type { JobView } from "@/lib/jobs-core";

/** Browser calls to the job routes. Every failure comes back as a plain sentence. */

export async function fetchJob(id: string): Promise<JobView | null> {
  const res = await fetch(`/api/jobs/${id}`, { cache: "no-store" });
  if (!res.ok) return null;
  const data = (await res.json()) as { ok: boolean; job?: JobView };
  return data.ok && data.job ? data.job : null;
}

export async function stopJob(id: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`/api/jobs/${id}/cancel`, { method: "POST" });
  return (await res.json().catch(() => ({ ok: false, error: "Could not stop the job. Try again." }))) as { ok: boolean; error?: string };
}

export async function retryJob(id: string): Promise<{ ok: boolean; jobId?: string; error?: string }> {
  const res = await fetch(`/api/jobs/${id}/retry`, { method: "POST" });
  return (await res.json().catch(() => ({ ok: false, error: "Could not start the job again. Try again." }))) as { ok: boolean; jobId?: string; error?: string };
}
