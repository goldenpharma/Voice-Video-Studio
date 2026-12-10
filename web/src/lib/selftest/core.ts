/** Self-test (Phase 17): the 13-row result list and run shape. Pure (browser, server, tests). */
import { STEPS } from "@/lib/steps-core";
import type { SelftestLook } from "@/lib/selftest/fixtures/scripts";

export type RowState = "todo" | "running" | "done" | "failed" | "skipped";
export type StepRow = { no: number; name: string; state: RowState; line: string; fix?: string };
export type SelftestStatus = "running" | "passed" | "failed";

export type RunRow = {
  id: string;
  look: SelftestLook;
  mode: "pretend" | "real";
  project_id: string | null;
  steps: StepRow[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the runner's own cursor (runner.ts Cursor)
  cursor: any;
  status: SelftestStatus;
  cost_inr: number;
  claude_cost_usd: number;
  started_by: string | null;
  started_at: string;
  finished_at: string | null;
};

export const ROW_NAMES: string[] = STEPS.map((s) => s.name);

export function freshRows(): StepRow[] {
  return STEPS.map((s) => ({ no: s.no, name: s.name, state: "todo" as RowState, line: s.no >= 12 ? "Skipped for test videos" : "Waiting" }));
}

/** "13 of 13 green", "Failed at step 6 — Full video", "Running — step 5 of 13". */
export function summaryOf(run: Pick<RunRow, "status" | "steps">): string {
  const done = run.steps.filter((s) => s.state === "done" || s.state === "skipped").length;
  if (run.status === "passed") return `Passed — ${done} of ${run.steps.length} steps green or skipped`;
  const failed = run.steps.find((s) => s.state === "failed");
  if (run.status === "failed") return failed ? `Failed at step ${failed.no} — ${failed.name}` : "Failed";
  const now = run.steps.find((s) => s.state === "running") ?? run.steps.find((s) => s.state === "todo");
  return now ? `Running — step ${now.no} of ${run.steps.length}: ${now.name}` : "Running";
}

/** The cost line on each card in real mode (rough: Kokoro is free; Claude plans and checks; painted pays for pictures). */
export function realCostLine(look: SelftestLook): string {
  if (look === "painted") return "About ₹6 paid + ₹12 Claude";
  return "Free + about ₹12 Claude";
}
