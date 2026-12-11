/** Job rules without any wiring (pure, safe for tests and the browser). */
import type { JobTypeDef } from "@/lib/job-types";

export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export type JobRow = {
  id: string;
  project_id: string | null;
  type: string;
  title: string;
  compute: "cpu" | "gpu";
  status: JobStatus;
  percent: number;
  message: string | null;
  input: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error_code: string | null;
  error_what: string | null;
  error_try: string | null;
  attempt: number;
  last_seq: number;
  compute_seconds: number | null;
  step_no: number | null;
  ledger_id: string | null;
  created_by: string | null;
  created_at: string;
  started_at: string | null;
  last_heard_at: string | null;
  finished_at: string | null;
};

/** What the browser may see about a job: no input, no keys, no storage paths of other jobs. */
export type JobView = {
  id: string;
  title: string;
  status: JobStatus;
  percent: number;
  message: string | null;
  /** Short code (e.g. "bad_signature"), never a message from outside. */
  errorCode: string | null;
  errorWhat: string | null;
  errorTry: string | null;
  projectId: string | null;
  projectTitle: string | null;
  startedBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  attempt: number;
  /** No news from the worker for 90 seconds while running. */
  quiet: boolean;
  result: Record<string, unknown> | null;
};

export const QUIET_AFTER_MS = 90_000;
export const SILENT_FAIL_AFTER_MS = 10 * 60_000;
/** The worker sends its first news before it loads any model, so this long with none means it never started. */
export const NOT_STARTED_FAIL_AFTER_MS = 6 * 60_000;
export const POLL_MS = 4_000;

export const STATE_LABELS: Record<JobStatus, string> = {
  queued: "Waiting",
  running: "Working",
  done: "Done",
  failed: "Failed",
  cancelled: "Stopped",
};

export function isActive(status: JobStatus): boolean {
  return status === "queued" || status === "running";
}

/** Last time the worker was heard from (or the job was sent). */
export function lastNews(job: Pick<JobRow, "last_heard_at" | "started_at" | "created_at">): number {
  return new Date(job.last_heard_at ?? job.started_at ?? job.created_at).getTime();
}

export function isQuiet(job: Pick<JobRow, "status" | "last_heard_at" | "started_at" | "created_at">, now = Date.now()): boolean {
  return isActive(job.status) && now - lastNews(job) >= QUIET_AFTER_MS;
}

type SilenceFields = Pick<JobRow, "status" | "last_heard_at" | "started_at" | "created_at">;

/** True while the worker has never reported on this job (it may not have started at all). */
export function neverHeard(job: SilenceFields): boolean {
  return job.status === "queued" && !job.last_heard_at && !job.started_at;
}

/**
 * Why a job should now be marked failed for silence, or null. Checked when the job is next looked at
 * (no extra scheduled job): 6 minutes with no word at all means the worker could not start;
 * 10 minutes with no news after it started means it went quiet.
 */
export function silentCode(job: SilenceFields, now = Date.now()): "worker_no_start" | "worker_quiet" | null {
  if (!isActive(job.status)) return null;
  const silentFor = now - lastNews(job);
  if (neverHeard(job) && silentFor >= NOT_STARTED_FAIL_AFTER_MS) return "worker_no_start";
  if (silentFor >= SILENT_FAIL_AFTER_MS) return "worker_quiet";
  return null;
}

export function isSilent(job: SilenceFields, now = Date.now()): boolean {
  return silentCode(job, now) !== null;
}

/** The storage folder a job may write to and read from: its project, else its tool folder. */
export function jobFolder(job: Pick<JobRow, "project_id">, def: Pick<JobTypeDef, "tool">): string {
  return job.project_id ? `projects/${job.project_id}/` : `tools/${def.tool}/`;
}

export function pathInFolder(path: string, folder: string): boolean {
  return path.startsWith(folder) && !path.includes("..") && !path.includes("//") && path.length > folder.length;
}

export type ModalPrices = { cpuCoreSecond: number; t4Second: number; memoryGbSecond: number };
export const DEFAULT_MODAL_PRICES: ModalPrices = { cpuCoreSecond: 0.0000131, t4Second: 0.000164, memoryGbSecond: 0.00000222 };
/** Pool sizes from the Phase 3 plan (Assumed A3.1). */
export const CPU_POOL = { cores: 8, memoryGb: 16 };

/** Information-only Modal cost in US dollars for the time a job ran. */
export function modalCostUsd(compute: "cpu" | "gpu", seconds: number, prices: ModalPrices = DEFAULT_MODAL_PRICES): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (compute === "gpu") return seconds * prices.t4Second;
  return seconds * (CPU_POOL.cores * prices.cpuCoreSecond + CPU_POOL.memoryGb * prices.memoryGbSecond);
}

/** Underscore fields (`_spend`, `_files`) stay on the stored job; the worker gets the rest. */
export function publicInput(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([k]) => !k.startsWith("_")));
}

export function toView(job: JobRow, names: { member?: string | null; project?: string | null } = {}, now = Date.now()): JobView {
  return {
    id: job.id,
    title: job.title,
    status: job.status,
    percent: Math.max(0, Math.min(100, job.percent ?? 0)),
    message: job.message,
    errorCode: job.status === "failed" ? job.error_code : null,
    errorWhat: job.error_what,
    errorTry: job.error_try,
    projectId: job.project_id,
    projectTitle: names.project ?? null,
    startedBy: names.member ?? null,
    createdAt: job.created_at,
    startedAt: job.started_at,
    finishedAt: job.finished_at,
    attempt: job.attempt,
    quiet: isQuiet(job, now),
    result: job.status === "done" ? job.result : null,
  };
}
