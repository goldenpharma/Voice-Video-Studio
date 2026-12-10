"use server";

import { requireOwner, ForbiddenError } from "@/lib/auth";
import { getWorkerConfig, workerUrlProblem } from "@/lib/worker-config";
import { workerHealth } from "@/lib/worker-client";
import { startJob } from "@/lib/jobs";
import type { ServerTestResult } from "@/lib/worker-test";

/**
 * Settings → Worker → Test: checks the address answers (/health), then sends a tiny system.ping job.
 * The browser then follows the job until it is Done. Owner only. Never returns the secret.
 */
export async function testWorkerAction(): Promise<ServerTestResult | { state: "forbidden" }> {
  let me;
  try {
    me = await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return { state: "forbidden" };
    throw e;
  }
  const cfg = await getWorkerConfig();
  if (!cfg) return { state: "not_connected" };
  const problem = workerUrlProblem(cfg.url);
  if (problem) return { state: "bad_address", message: problem };

  const health = await workerHealth(cfg.url);
  if (!health.ok) return health.reason === "waking" ? { state: "waking" } : { state: "unreachable" };

  const r = await startJob({ type: "system.ping", title: "Testing the worker", actor: { id: me.id, name: me.display_name || me.email } });
  if (!r.ok) return r.reason === "not_connected" ? { state: "not_connected" } : { state: "unreachable" };
  // A send that failed (wrong secret, no answer) is already recorded on the job; the browser reads it from there.
  return { state: "sent", jobId: r.jobId };
}
