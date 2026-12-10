/** What the Self-test page shows for one run (no cursor internals, no ids other than the run's and the video's). */
import { summaryOf, type RunRow, type StepRow } from "@/lib/selftest/core";

export type RunView = {
  id: string;
  look: RunRow["look"];
  mode: RunRow["mode"];
  projectId: string | null;
  status: RunRow["status"];
  summary: string;
  rows: StepRow[];
  costInr: number;
  claudeUsd: number;
  startedAt: string;
  finishedAt: string | null;
  /** STOP 3 by hand: the hand-off approval is waiting for the owner. */
  waitingForPack: boolean;
};

export function toRunView(run: RunRow): RunView {
  return {
    id: run.id,
    look: run.look,
    mode: run.mode,
    projectId: run.project_id,
    status: run.status,
    summary: summaryOf(run),
    rows: run.steps,
    costInr: Number(run.cost_inr) || 0,
    claudeUsd: Number(run.claude_cost_usd) || 0,
    startedAt: run.started_at,
    finishedAt: run.finished_at,
    waitingForPack: run.status === "running" && run.cursor?.stage === "stop3" && run.cursor?.autoApprove === false,
  };
}
