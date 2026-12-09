/** What the Settings → Worker → Test button says. Pure, so every message is unit-tested. */
import type { JobView } from "@/lib/jobs-core";

export type TestTone = "green" | "amber" | "red" | "grey";
export type TestVerdict = { tone: TestTone; text: string; final: boolean };

export const TEST_TEXT = {
  working: (seconds: number) => `Worker is working (answered in ${seconds.toFixed(1)} s)`,
  waking: "Worker is waking up… this can take a minute the first time",
  unreachable: "Address not reachable",
  secret: "Secret does not match",
  noCallback: "Worker answered but could not call the app back — check the app address on the worker",
  notConnected: "Not connected yet — add your key in Settings",
} as const;

/** After this long with no word from a sent test job, it is "waking"; after the second, the callback is broken. */
export const WAKING_AFTER_MS = 12_000;
export const NO_CALLBACK_AFTER_MS = 90_000;

export type ServerTestResult =
  | { state: "not_connected" }
  | { state: "bad_address"; message: string }
  | { state: "unreachable" }
  | { state: "waking" }
  | { state: "sent"; jobId: string };

export function serverVerdict(r: ServerTestResult): TestVerdict | null {
  switch (r.state) {
    case "not_connected":
      return { tone: "grey", text: TEST_TEXT.notConnected, final: true };
    case "bad_address":
      return { tone: "red", text: r.message, final: true };
    case "unreachable":
      return { tone: "red", text: TEST_TEXT.unreachable, final: true };
    case "waking":
      return { tone: "amber", text: TEST_TEXT.waking, final: false };
    case "sent":
      return null;
  }
}

/** Verdict for the test job while polling. `waitedMs` is how long the browser has waited since sending. */
export function jobVerdict(job: Pick<JobView, "status" | "percent" | "errorCode" | "errorWhat" | "createdAt" | "finishedAt" | "message">, waitedMs: number): TestVerdict {
  if (job.status === "done") {
    const ms = job.finishedAt ? new Date(job.finishedAt).getTime() - new Date(job.createdAt).getTime() : waitedMs;
    return { tone: "green", text: TEST_TEXT.working(Math.max(0, ms) / 1000), final: true };
  }
  if (job.status === "failed") {
    if (job.errorCode === "bad_signature") return { tone: "red", text: TEST_TEXT.secret, final: true };
    if (job.errorCode === "worker_unreachable") return { tone: "red", text: TEST_TEXT.unreachable, final: true };
    return { tone: "red", text: job.errorWhat ?? "The test did not finish.", final: true };
  }
  if (job.status === "cancelled") return { tone: "grey", text: "The test was stopped.", final: true };
  const heard = job.percent > 0;
  if (!heard && waitedMs >= NO_CALLBACK_AFTER_MS) return { tone: "red", text: TEST_TEXT.noCallback, final: true };
  if (!heard && waitedMs >= WAKING_AFTER_MS) return { tone: "amber", text: TEST_TEXT.waking, final: false };
  return { tone: "grey", text: job.message ?? "Testing…", final: false };
}
