import "server-only";
import { logError, logged } from "@/lib/log";
import { studioDb } from "@/lib/supabase/service";
import { getSecret } from "@/lib/secrets";
import { getSettings } from "@/lib/settings";
import { releaseSpend, reserveSpend, settleSpend } from "@/lib/budget";
import { setStep, type Actor } from "@/lib/steps";
import { appBaseUrl } from "@/lib/env";
import { deriveKeys, seal } from "@/lib/worker-protocol";
import { getWorkerConfig, type WorkerConfig } from "@/lib/worker-config";
import { postSigned } from "@/lib/worker-client";
import { jobTypeDef, type SpendSpec } from "@/lib/job-types";
import { failureText, isRetryable, type FailureText } from "@/lib/job-errors";
import { loadClaudePrices } from "@/lib/claude-money";
import {
  ACTIVE_STATUSES,
  DEFAULT_MODAL_PRICES,
  isActive,
  silentCode,
  modalCostUsd,
  publicInput,
  toView,
  withCurrentClaude,
  type JobRow,
  type JobStatus,
  type JobView,
  type ModalPrices,
} from "@/lib/jobs-core";
import type { SecretName } from "@/lib/secret-names";
import { accessTokenFor } from "@/lib/youtube-oauth";
import { logTransfer } from "@/lib/transfer-log";
import { PAID_WITHOUT_SPEND_MESSAGE, paidWithoutSpend } from "@/lib/paid-jobs";
import { pretendFor } from "@/lib/selftest/pretend";

/**
 * Rule 15: job types that put a video on YouTube through the API. They are refused unless the owner has ticked
 * "Audit approved" in Settings — checked here at start and again at every send (retries too), whoever asks.
 */
export const AUDIT_GATED_TYPES: readonly string[] = ["youtube.upload"];
export const AUDIT_OFF_MESSAGE = "Direct upload is switched off until the YouTube audit is approved. Use the hand-off pack.";

async function auditApproved(): Promise<boolean> {
  try {
    return (await getSettings()).audit_approved === true;
  } catch {
    return false;
  }
}

export const JOB_COLUMNS =
  "id, project_id, type, title, compute, status, percent, message, input, result, error_code, error_what, error_try, attempt, last_seq, compute_seconds, step_no, ledger_id, created_by, created_at, started_at, last_heard_at, finished_at";

/** Signed links handed to the worker for input files are valid for 2 hours. */
export const WORKER_LINK_SECONDS = 7200;

export const NOT_CONNECTED_MESSAGE = "Not connected yet — add your key in Settings";

export type StartJobInput = {
  type: string;
  projectId?: string | null;
  stepNo?: number | null;
  title?: string;
  /** Plain job input. Never put keys or signed links here; they are added when the job is sent. */
  input?: Record<string, unknown>;
  /** Input files by name → storage path; the worker gets 2-hour signed links for them. */
  files?: Record<string, string>;
  /** Keys to seal into the request (defaults to the job type's list). */
  keys?: SecretName[];
  compute?: "cpu" | "gpu";
  /** Paid actions: reserved before the job is sent (conventions C8). */
  spend?: SpendSpec | null;
  actor: Actor;
};

export type StartJobResult =
  | { ok: true; jobId: string; sent: boolean }
  | { ok: false; reason: "not_connected" | "cap_reached" | "unknown_type" | "failed"; message: string; videoCap?: boolean };

export async function loadJob(id: string): Promise<JobRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("jobs").select(JOB_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the job");
  return (data as JobRow | null) ?? null;
}

async function patchJob(id: string, patch: Partial<JobRow>): Promise<void> {
  const { error } = await studioDb().from("jobs").update(patch).eq("id", id);
  if (error) throw new Error("Could not save the job");
}

/**
 * Saves only while the job is still in one of `statuses` (by default: still working), and says whether it did.
 * Every save that moves a job on uses this, so a message that arrives late — progress after "done", a second "done",
 * a failure after Stop — changes nothing instead of bringing a finished job back (code review 24/12/2026, finding 2).
 * `beforeSeq`: also require that no report numbered `beforeSeq` or later has been saved yet.
 */
export async function patchJobIf(id: string, patch: Partial<JobRow>, opts: { statuses?: JobStatus[]; beforeSeq?: number } = {}): Promise<boolean> {
  let q = studioDb().from("jobs").update(patch).eq("id", id).in("status", opts.statuses ?? ACTIVE_STATUSES);
  if (opts.beforeSeq !== undefined) q = q.lt("last_seq", opts.beforeSeq);
  const { data, error } = await q.select("id");
  if (error) throw new Error("Could not save the job");
  return ((data ?? []) as unknown[]).length > 0;
}

/** Marks the linked step; a job failure that the step engine would turn into a retry is pushed to Failed. */
async function stepAfter(job: JobRow, state: "running" | "done" | "needs_owner" | "failed" | "todo", opts: { what?: string; tryText?: string; actor?: Actor; activity?: string | null; allowAutoRetry?: boolean } = {}) {
  if (!job.project_id || !job.step_no) return;
  try {
    const r = await setStep(job.project_id, job.step_no, state, state === "running" ? job.title : undefined, {
      actor: opts.actor ?? null,
      failWhat: opts.what,
      failTry: opts.tryText,
      activity: opts.activity,
    });
    if (state === "failed" && r.autoRetry && !opts.allowAutoRetry) {
      // The job system has already used its one automatic retry (or the error cannot be retried).
      await setStep(job.project_id, job.step_no, "failed", undefined, { actor: opts.actor ?? null, failWhat: opts.what, failTry: opts.tryText });
    }
  } catch (e) {
    // A step that cannot be updated never blocks the job record.
    logError("jobs.step", e, { jobId: job.id, type: job.type });
  }
}

async function modalPrices(): Promise<ModalPrices> {
  const { data } = await studioDb().from("price_table").select("key, price_usd").eq("meter", "modal");
  const rows = (data ?? []) as { key: string; price_usd: number | string | null }[];
  const get = (k: string, d: number) => {
    const v = Number(rows.find((r) => r.key === k)?.price_usd);
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    cpuCoreSecond: get("modal.cpu_core_second", DEFAULT_MODAL_PRICES.cpuCoreSecond),
    t4Second: get("modal.t4_second", DEFAULT_MODAL_PRICES.t4Second),
    memoryGbSecond: get("modal.memory_gb_second", DEFAULT_MODAL_PRICES.memoryGbSecond),
  };
}

/** Writes the information-only `modal` ledger row for the time a job ran. */
export async function recordModalUsage(job: JobRow, seconds: number): Promise<void> {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  try {
    const [prices, settings] = await Promise.all([modalPrices(), getSettings()]);
    const usd = modalCostUsd(job.compute, seconds, prices);
    const inr = usd * settings.usd_inr_rate;
    const r = await reserveSpend({ meter: "modal", provider: "modal", action: job.type, amountInr: inr, amountUsd: usd, projectId: job.project_id, userId: job.created_by });
    if (r.ok) await settleSpend(r.id, { amountInr: inr, amountUsd: usd, units: Math.round(seconds * 10) / 10, unitLabel: "seconds", jobId: job.id });
  } catch (e) {
    // Information only; never fails the job.
    logError("jobs.modalUsage", e, { jobId: job.id });
  }
}

/** A stored input never carries the audit flag itself; sendJob adds it only after checking the setting. */
function withoutAuditFlag(input: Record<string, unknown>): Record<string, unknown> {
  const { audit_approved: _drop, ...rest } = input;
  void _drop;
  return rest;
}

/** Builds and sends the request for a stored job. Keys and signed links are added here and never stored. */
export async function sendJob(job: JobRow, cfgIn?: WorkerConfig | null): Promise<{ ok: true } | { ok: false; code: string }> {
  const def = jobTypeDef(job.type);
  if (!def) return { ok: false, code: "unknown_job" };
  const cfg = cfgIn ?? (await getWorkerConfig());
  if (!cfg) return { ok: false, code: "worker_unreachable" };
  const input = job.input ?? {};

  if (AUDIT_GATED_TYPES.includes(job.type) && !(await auditApproved())) return { ok: false, code: "audit_off" };

  const keyNames = (Array.isArray(input._keys) ? (input._keys as SecretName[]) : def.keys) ?? [];
  const keys: Record<string, string> = {};
  for (const name of keyNames) {
    const v = await getSecret(name).catch(() => null);
    if (!v) return { ok: false, code: "missing_key" };
    keys[name] = v;
  }
  if (job.type === "youtube.upload") {
    // A fresh access token per send (a light call on Vercel); sealed into the request, never stored or logged.
    const tok = await accessTokenFor(String(input.channel_slug ?? ""));
    if (!tok.ok) return { ok: false, code: tok.code === "failed" ? "network" : tok.code };
    keys.youtube_access_token = tok.token;
  }

  const fileUrls: Record<string, string> = {};
  const files = (input._files ?? {}) as Record<string, string>;
  for (const [name, path] of Object.entries(files)) {
    const s = await studioDb().bucket().createSignedUrl(path, WORKER_LINK_SECONDS);
    if (s.error || !s.data) return { ok: false, code: "input_missing" };
    fileUrls[name] = s.data.signedUrl;
    await logTransfer({ who: "worker", path, jobId: job.id });
  }

  const body = {
    job_id: job.id,
    type: job.type,
    compute: job.compute,
    input: {
      ...withoutAuditFlag(publicInput(input)),
      ...(Object.keys(fileUrls).length ? { file_urls: fileUrls } : {}),
      // Defence in depth (rule 15): only set here, after the "Audit approved" check above, inside the signed body.
      ...(AUDIT_GATED_TYPES.includes(job.type) ? { audit_approved: true } : {}),
    },
    sealed_keys: Object.keys(keys).length ? seal(deriveKeys(cfg.secret).seal, job.id, keys) : null,
    callback_base: `${appBaseUrl()}/api/worker`,
  };
  const out = await postSigned(cfg, "/jobs", body);
  if (!out.ok) return { ok: false, code: out.code === "worker_timeout" ? "worker_unreachable" : out.code };
  const now = new Date().toISOString();
  // Only while it is still waiting: a fast job may already have reported progress, or even finished, by now.
  await patchJobIf(job.id, { status: "running", started_at: job.started_at ?? now, last_heard_at: now, message: job.message ?? "Starting…" }, { statuses: ["queued"] });
  return { ok: true };
}

/** Money a failed attempt really spent, from the usage the worker reports (Claude bills even when the answer is unusable). */
export async function spentOnFailure(usage: Record<string, unknown> | null | undefined): Promise<{ amountInr: number; amountUsd: number | null; units: number | null; unitLabel: string | null } | null> {
  if (!usage) return null;
  const usd = Number(usage.cost_usd);
  const inrRaw = Number(usage.cost_inr);
  const hasUsd = Number.isFinite(usd) && usd > 0;
  const hasInr = Number.isFinite(inrRaw) && inrRaw > 0;
  if (!hasUsd && !hasInr) return null;
  const inr = hasInr ? inrRaw : usd * (await getSettings()).usd_inr_rate;
  const units = Number(usage.units);
  return {
    amountInr: Math.round(inr * 100) / 100,
    amountUsd: hasUsd ? usd : null,
    units: Number.isFinite(units) && units >= 0 ? units : null,
    unitLabel: typeof usage.unit_label === "string" ? usage.unit_label.slice(0, 40) : null,
  };
}

/** Codes whose worker detail is a plain sentence meant for people (fix 21: "Wikimedia answered 429 - too many requests"). */
// Fix 21: why a photo download failed. Fix 23: why Claude's answer could not be used (for example "Chapter 2 of 10:
// Claude's answer was cut off at the 6,000-token limit"). Both are short, plain and hold no keys.
// Worker fix (22/12/2026): which step a stuck job sat on ("No progress for 12 minutes at: Listening to the voiceover — 5%").
const SHOWN_DETAIL_CODES = new Set(["download_failed", "bad_answer", "worker_stuck"]);

export function withDetail(text: FailureText, code: string, detail: string | null | undefined): FailureText {
  const d = (detail ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (!d || !SHOWN_DETAIL_CODES.has(code)) return text;
  return { ...text, what: `${text.what.replace(/\.$/, "")}: ${d}.` };
}

/**
 * Handles a failed attempt. Retries once automatically when the error can be retried and this was the
 * first attempt; otherwise the job ends Failed with what failed and what to try (conventions C7). Never loops.
 * Money (rule 4): what the failed attempt really spent (worker `usage`) is settled on the meter, never released.
 * Before the automatic retry, the spend is reserved again; a retry that would cross the cap is refused.
 */
export async function handleFailure(
  jobIn: JobRow,
  code: string,
  extra: { computeSeconds?: number; seq?: number; usage?: Record<string, unknown> | null; detail?: string | null } = {},
): Promise<"retried" | "failed"> {
  let job = jobIn;
  const text = withDetail(failureText(job.type, code), code, extra.detail);
  const now = new Date().toISOString();
  if (extra.computeSeconds) await recordModalUsage(job, extra.computeSeconds);
  const spent = job.ledger_id ? await spentOnFailure(extra.usage) : null;

  if (isRetryable(code) && job.attempt < 2) {
    let ledgerId = job.ledger_id;
    if (spent && job.ledger_id) {
      await settleSpend(job.ledger_id, { ...spent, jobId: job.id, note: "Spent before the attempt failed." }).catch(logged("jobs.settle", false, { jobId: job.id }));
      ledgerId = null;
      const spec = (job.input ?? {})._spend as SpendSpec | undefined;
      if (spec) {
        const r = await reserveSpend({ ...spec, projectId: job.project_id ?? null, userId: job.created_by ?? null });
        if (!r.ok) {
          await patchJob(job.id, { ledger_id: null });
          return handleFailure({ ...job, ledger_id: null, attempt: 2 }, r.reason === "cap_reached" ? (r.videoCap ? "video_cap_reached" : "cap_reached") : code, { seq: extra.seq });
        }
        ledgerId = r.id;
      }
    }
    const requeued = await patchJobIf(job.id, {
      attempt: 2,
      status: "queued",
      percent: 0,
      message: "Trying again…",
      error_code: code,
      last_seq: 0,
      last_heard_at: now,
      started_at: null,
      ledger_id: ledgerId,
    });
    if (!requeued) {
      // It finished or was stopped in the meantime: nothing is tried again. A reservation made just above is given back.
      if (ledgerId && ledgerId !== job.ledger_id) await releaseSpend(ledgerId).catch(logged("jobs.release", false, { jobId: job.id }));
      return "failed";
    }
    await stepAfter(job, "failed", { what: text.what, tryText: text.try, allowAutoRetry: true });
    const retried: JobRow = { ...job, attempt: 2, status: "queued", last_seq: 0, started_at: null, ledger_id: ledgerId };
    const sent = await sendJob(retried);
    if (sent.ok) return "retried";
    return handleFailure(retried, sent.code);
  }

  const failedNow = await patchJobIf(job.id, {
    status: "failed",
    error_code: code,
    error_what: text.what,
    error_try: text.try,
    message: text.what,
    finished_at: now,
    ...(extra.seq ? { last_seq: Math.max(job.last_seq, extra.seq) } : {}),
  });
  if (!failedNow) {
    // Already done or stopped: its record, step and video run stay as they are. Money really spent is still recorded (rule 4).
    if (job.ledger_id && spent) await settleSpend(job.ledger_id, { ...spent, jobId: job.id, note: "Spent before the job failed." }).catch(logged("jobs.settle", false, { jobId: job.id }));
    return "failed";
  }
  if (job.ledger_id) {
    if (spent) await settleSpend(job.ledger_id, { ...spent, jobId: job.id, note: "Spent before the job failed." }).catch(logged("jobs.settle", false, { jobId: job.id }));
    else await releaseSpend(job.ledger_id).catch(logged("jobs.release", false, { jobId: job.id }));
  }
  job = { ...job, status: "failed" };
  await stepAfter(job, "failed", { what: text.what, tryText: text.try });
  await runFailedHandler(job, code);
  await afterJobEnded(job);
  return "failed";
}

/**
 * Auto video (A1): a job that ended (done, or failed for good) moves its video's working run on. Loaded lazily (the
 * engine imports this module); never throws and never changes the job record, even if the run tables are missing.
 */
export async function afterJobEnded(job: { id: string; project_id: string | null }): Promise<void> {
  if (!job.project_id) return;
  try {
    const { onJobEnded } = await import("@/lib/auto/engine");
    await onJobEnded(job);
  } catch (e) {
    // Never breaks the job callback.
    logError("jobs.afterEnded", e, { jobId: job.id });
  }
}

/** The job type's "on failed" handler (loaded lazily: the handlers import modules that import this one). Never throws. */
async function runFailedHandler(job: JobRow, code: string): Promise<void> {
  try {
    const { JOB_FAILED_HANDLERS } = await import("@/lib/job-handlers");
    const h = JOB_FAILED_HANDLERS[job.type];
    if (h) await h(job, code);
  } catch (e) {
    // A follow-up that fails never changes the job record.
    logError("jobs.failedHandler", e, { jobId: job.id, type: job.type });
  }
}

/** Creates a job, reserves money if it is a paid action, marks its step Working and sends it to the worker. */
export async function startJob(reqIn: StartJobInput): Promise<StartJobResult> {
  let req = reqIn;
  const def = jobTypeDef(req.type);
  if (!def) return { ok: false, reason: "unknown_type", message: "This kind of job does not exist." };
  if (AUDIT_GATED_TYPES.includes(req.type) && !(await auditApproved())) return { ok: false, reason: "failed", message: AUDIT_OFF_MESSAGE };
  // Phase 17: a Self-test step in pretend mode — only for a project marked as a test (checked on the database).
  const pretend = pretendFor(req.projectId);
  if (pretend) {
    const { data: p } = await studioDb().from("projects").select("is_test").eq("id", req.projectId!).maybeSingle();
    if ((p as { is_test?: boolean } | null)?.is_test !== true) return { ok: false, reason: "failed", message: "Pretend services are only for test videos." };
    req = {
      ...req,
      spend: null,
      keys: [],
      input: { ...(req.input ?? {}), pretend: true, ...(req.type === "voice.intake" && pretend.heardText ? { heard_text: pretend.heardText } : {}) },
    };
  }
  // Rule 4: a paid job type never starts without its money reserved first (pretend jobs never reach a paid service).
  if (!pretend && paidWithoutSpend(def, req.input, req.spend)) return { ok: false, reason: "failed", message: PAID_WITHOUT_SPEND_MESSAGE };
  const cfg = await getWorkerConfig();
  if (!cfg) return { ok: false, reason: "not_connected", message: NOT_CONNECTED_MESSAGE };

  let ledgerId: string | null = null;
  if (req.spend) {
    const r = await reserveSpend({ ...req.spend, projectId: req.projectId ?? null, userId: req.actor?.id ?? null });
    if (!r.ok) return { ok: false, reason: r.reason === "cap_reached" ? "cap_reached" : "failed", message: r.message, ...(r.videoCap ? { videoCap: true } : {}) };
    ledgerId = r.id;
  }

  const input: Record<string, unknown> = { ...(req.input ?? {}) };
  for (const k of Object.keys(input)) if (k.startsWith("_")) delete input[k];
  if (req.files && Object.keys(req.files).length) input._files = req.files;
  if (req.keys) input._keys = req.keys;
  if (req.spend) input._spend = req.spend;

  const row = {
    project_id: req.projectId ?? null,
    type: req.type,
    title: (req.title ?? def.defaultTitle).slice(0, 200),
    compute: req.compute ?? def.compute,
    status: "queued",
    percent: 0,
    message: "Waiting for the worker…",
    input,
    attempt: 1,
    last_seq: 0,
    step_no: req.stepNo ?? null,
    ledger_id: ledgerId,
    created_by: req.actor?.id ?? null,
  };
  const { data, error } = await studioDb().from("jobs").insert(row).select(JOB_COLUMNS).single();
  if (error || !data) {
    if (ledgerId) await releaseSpend(ledgerId).catch(() => false);
    return { ok: false, reason: "failed", message: "Could not start the job. Try again." };
  }
  const job = data as JobRow;
  await stepAfter(job, "running", { actor: req.actor });

  const sent = await sendJob(job, cfg);
  if (!sent.ok) {
    await handleFailure(job, sent.code);
    return { ok: true, jobId: job.id, sent: false };
  }
  return { ok: true, jobId: job.id, sent: true };
}

/** Stops a running job: marks it Stopped, gives back any reserved money and tells the worker (best effort). */
export async function cancelJob(id: string, actor: Actor): Promise<{ ok: boolean; message: string }> {
  const job = await loadJob(id);
  if (!job) return { ok: false, message: "That job is not here." };
  if (!isActive(job.status)) return { ok: false, message: "This job has already finished." };
  const stopped = await patchJobIf(job.id, { status: "cancelled", message: "Stopped", finished_at: new Date().toISOString() });
  if (!stopped) return { ok: false, message: "This job has already finished." };
  if (job.ledger_id) await releaseSpend(job.ledger_id).catch(logged("jobs.release", false, { jobId: job.id }));
  await stepAfter(job, "todo", { actor, activity: actor ? `${actor.name} stopped "${job.title}".` : null });
  const cfg = await getWorkerConfig();
  if (cfg) await postSigned(cfg, `/jobs/${job.id}/cancel`, { job_id: job.id }, 8_000);
  return { ok: true, message: "Stopped." };
}

/** "Try again" on a failed or stopped job: a fresh job with the same work (the retry count starts again). */
export async function retryJob(id: string, actor: Actor): Promise<StartJobResult> {
  const job = await loadJob(id);
  if (!job) return { ok: false, reason: "failed", message: "That job is not here." };
  if (job.status !== "failed" && job.status !== "cancelled") return { ok: false, reason: "failed", message: "Only a failed or stopped job can be tried again." };
  let input = job.input ?? {};
  let spend = (input._spend as SpendSpec | undefined) ?? null;
  // A Claude job is sent again with today's model and prices from Settings (not the ones it failed with).
  const fresh = withCurrentClaude(input, await loadClaudePrices());
  if (fresh) {
    input = fresh.input;
    spend = (fresh.spend as SpendSpec | null) ?? null;
  }
  if (job.project_id && job.step_no) {
    try {
      await setStep(job.project_id, job.step_no, "todo", null, { actor, activity: null });
    } catch {
      // Step stays as it is; the new job still starts.
    }
  }
  return startJob({
    type: job.type,
    projectId: job.project_id,
    stepNo: job.step_no,
    title: job.title,
    input: publicInput(input),
    files: (input._files as Record<string, string> | undefined) ?? undefined,
    keys: (input._keys as SecretName[] | undefined) ?? undefined,
    compute: job.compute,
    spend,
    actor,
  });
}

/** A job the worker never started (6 min) or went quiet on (10 min) is marked failed when it is next looked at. */
async function failIfSilent(job: JobRow): Promise<JobRow> {
  const code = silentCode(job);
  if (!code) return job;
  await handleFailure(job, code);
  const cfg = await getWorkerConfig();
  if (cfg) await postSigned(cfg, `/jobs/${job.id}/cancel`, { job_id: job.id }, 5_000);
  return (await loadJob(job.id)) ?? job;
}

/** Hourly cleanup: a job silent for a long time is marked failed (and its money settled or released) before anything else. */
export async function timeOutSilentJob(id: string): Promise<void> {
  const job = await loadJob(id);
  if (job) await failIfSilent(job);
}

async function namesFor(jobs: JobRow[]) {
  const db = studioDb();
  const memberIds = [...new Set(jobs.map((j) => j.created_by).filter(Boolean))] as string[];
  const projectIds = [...new Set(jobs.map((j) => j.project_id).filter(Boolean))] as string[];
  const [m, p] = await Promise.all([
    memberIds.length ? db.from("members").select("id, display_name, email").in("id", memberIds) : Promise.resolve({ data: [] }),
    projectIds.length ? db.from("projects").select("id, title").in("id", projectIds) : Promise.resolve({ data: [] }),
  ]);
  const members = new Map(((m.data ?? []) as { id: string; display_name: string; email: string }[]).map((x) => [x.id, x.display_name || x.email]));
  const projects = new Map(((p.data ?? []) as { id: string; title: string }[]).map((x) => [x.id, x.title]));
  return (j: JobRow) => ({ member: j.created_by ? (members.get(j.created_by) ?? null) : null, project: j.project_id ? (projects.get(j.project_id) ?? null) : null });
}

export async function getJobView(id: string): Promise<JobView | null> {
  const found = await loadJob(id);
  if (!found) return null;
  const job = await failIfSilent(found);
  const names = await namesFor([job]);
  return toView(job, names(job));
}

export type JobFilter = "running" | "failed" | "all";
const WEEK_MS = 7 * 24 * 3600_000;

export async function listJobViews(filter: JobFilter, now = Date.now()): Promise<JobView[]> {
  let q = studioDb().from("jobs").select(JOB_COLUMNS);
  if (filter === "running") q = q.in("status", ["queued", "running"]);
  if (filter === "failed") q = q.eq("status", "failed");
  const { data, error } = await q.order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error("Could not read jobs");
  let jobs = (data ?? []) as JobRow[];
  if (filter !== "running") jobs = jobs.filter((j) => now - new Date(j.created_at).getTime() <= WEEK_MS);
  jobs = await Promise.all(jobs.map((j) => failIfSilent(j)));
  if (filter === "running") jobs = jobs.filter((j) => isActive(j.status));
  const names = await namesFor(jobs);
  return jobs.slice(0, 100).map((j) => toView(j, names(j), now));
}

export async function countRunning(): Promise<number> {
  const { data, error } = await studioDb().from("jobs").select("id").in("status", ["queued", "running"]).limit(100);
  if (error) return 0;
  return (data ?? []).length;
}
