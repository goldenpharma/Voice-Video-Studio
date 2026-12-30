import "server-only";
import { logError, logEvent, logged } from "@/lib/log";
import { logTransfer } from "@/lib/transfer-log";
import { z } from "zod";
import { studioDb } from "@/lib/supabase/service";
import { registerFile } from "@/lib/storage";
import { isStudioPath, mediaPath } from "@/lib/media-paths";
import { settleSpend } from "@/lib/budget";
import { setStep } from "@/lib/steps";
import { deriveKeys, verify } from "@/lib/worker-protocol";
import { getWorkerConfig } from "@/lib/worker-config";
import { jobTypeDef } from "@/lib/job-types";
import { isActive, jobFolder, pathInFolder, type JobRow } from "@/lib/jobs-core";
import { WORKER_LINK_SECONDS, afterJobEnded, handleFailure, loadJob, patchJobIf, recordModalUsage, spentOnFailure } from "@/lib/jobs";
import { JOB_COMPLETE_HANDLERS, JOB_PROGRESS_HANDLERS } from "@/lib/job-handlers";

/**
 * The four routes the worker calls back (HMAC only, no login). Each answer is plain JSON with no
 * secrets. Order of checks: signature and time window, then the job, then seq / path / kind rules.
 */

export type Reply = { status: number; body: Record<string, unknown> };
const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });

/** Largest file the worker may upload (the bucket limit is raised to at least 2 GB, Assumed A0.6). */
export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

const jobId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

type Authed = { ok: true; job: JobRow; data: Record<string, unknown> } | { ok: false; reply: Reply };

async function authenticate(raw: string, headers: Headers, schema: z.ZodType<Record<string, unknown>>): Promise<Authed> {
  const cfg = await getWorkerConfig();
  if (!cfg) return { ok: false, reply: reply(503, { ok: false, error: "not_connected" }) };
  const why = verify(deriveKeys(cfg.secret).sign, headers.get("x-studio-timestamp"), headers.get("x-studio-signature"), raw);
  if (why) return { ok: false, reply: reply(401, { ok: false, error: why === "old_timestamp" ? "old_timestamp" : "bad_signature" }) };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, reply: reply(400, { ok: false, error: "bad_request" }) };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) return { ok: false, reply: reply(400, { ok: false, error: "bad_request" }) };
  const job = await loadJob(String(parsed.data.job_id));
  if (!job) return { ok: false, reply: reply(404, { ok: false, error: "unknown_job" }) };
  return { ok: true, job, data: parsed.data };
}

const finished = (): Reply => reply(409, { ok: false, error: "job_finished" });

// ---------------------------------------------------------------- progress

const progressSchema = z.object({
  job_id: jobId,
  seq: z.number().int().min(1),
  percent: z.number().min(0).max(100),
  message: z.string().max(500).optional().nullable(),
  /** Small extra state for screens that show more than a bar (Phase 4: one paragraph's state). */
  detail: z.record(z.string(), z.unknown()).optional().nullable(),
});

export async function handleProgress(raw: string, headers: Headers): Promise<Reply> {
  const a = await authenticate(raw, headers, progressSchema);
  if (!a.ok) return a.reply;
  const { job } = a;
  const d = a.data as z.infer<typeof progressSchema>;
  // A finished or stopped job answers 409 so the worker knows to stop.
  if (!isActive(job.status)) return finished();
  if (d.seq <= job.last_seq) return reply(200, { ok: true, ignored: true });
  const now = new Date().toISOString();
  // Saved only if the job is still working and nothing newer has been saved since it was read above.
  let saved: boolean;
  try {
    saved = await patchJobIf(
      job.id,
      {
        status: "running",
        percent: Math.round(d.percent),
        message: d.message ? d.message.slice(0, 200) : job.message,
        last_seq: d.seq,
        last_heard_at: now,
        started_at: job.started_at ?? now,
      },
      { beforeSeq: d.seq },
    );
  } catch (e) {
    logError("worker.progress.save", e, { jobId: job.id });
    return reply(500, { ok: false, error: "save_failed" });
  }
  if (!saved) {
    // It finished, was stopped, or a newer report got in first while this one was on its way.
    const latest = await loadJob(job.id);
    return latest && !isActive(latest.status) ? finished() : reply(200, { ok: true, ignored: true });
  }
  const onProgress = d.detail ? JOB_PROGRESS_HANDLERS[job.type] : undefined;
  if (onProgress && d.detail) await onProgress(job, d.detail).catch(logged("worker.progress.handler", null, { jobId: job.id, type: job.type }));
  return reply(200, { ok: true });
}

// ---------------------------------------------------------------- upload-url

const uploadSchema = z.object({
  job_id: jobId,
  kind: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  ext: z.string().regex(/^[a-z0-9]{1,8}$/),
  content_type: z.string().min(1).max(120),
  bytes: z.number().int().min(0),
});

export async function handleUploadUrl(raw: string, headers: Headers): Promise<Reply> {
  const a = await authenticate(raw, headers, uploadSchema);
  if (!a.ok) return a.reply;
  const { job } = a;
  const d = a.data as z.infer<typeof uploadSchema>;
  if (!isActive(job.status)) return finished();
  const def = jobTypeDef(job.type);
  if (!def || !Object.prototype.hasOwnProperty.call(def.uploads, d.kind)) return reply(403, { ok: false, error: "kind_not_allowed" });
  if (d.bytes > MAX_UPLOAD_BYTES) return reply(413, { ok: false, error: "too_large" });
  const path = job.project_id
    ? mediaPath({ scope: "project", projectId: job.project_id, kind: d.kind, ext: d.ext })
    : mediaPath({ scope: "tool", tool: def.tool, ext: d.ext });
  const { data, error } = await studioDb().bucket().createSignedUploadUrl(path);
  if (error || !data) return reply(502, { ok: false, error: "storage_failed" });
  await studioDb().from("jobs").update({ last_heard_at: new Date().toISOString() }).eq("id", job.id);
  return reply(200, { ok: true, upload_url: data.signedUrl, path });
}

// ---------------------------------------------------------------- download-url

const downloadSchema = z.object({ job_id: jobId, path: z.string().min(1).max(400) });

export async function handleDownloadUrl(raw: string, headers: Headers): Promise<Reply> {
  const a = await authenticate(raw, headers, downloadSchema);
  if (!a.ok) return a.reply;
  const { job } = a;
  const d = a.data as z.infer<typeof downloadSchema>;
  if (!isActive(job.status)) return finished();
  const def = jobTypeDef(job.type);
  if (!def || !isStudioPath(d.path) || !pathInFolder(d.path, jobFolder(job, def))) return reply(403, { ok: false, error: "path_not_allowed" });
  const { data: row } = await studioDb().from("media_files").select("id, deleted_at, expires_at").eq("path", d.path).maybeSingle();
  const file = row as { deleted_at: string | null; expires_at: string | null } | null;
  if (!file || file.deleted_at || (file.expires_at && new Date(file.expires_at).getTime() <= Date.now())) {
    return reply(404, { ok: false, error: "file_gone" });
  }
  const s = await studioDb().bucket().createSignedUrl(d.path, WORKER_LINK_SECONDS);
  if (s.error || !s.data) return reply(502, { ok: false, error: "storage_failed" });
  await logTransfer({ who: "worker", path: d.path, jobId: job.id });
  return reply(200, { ok: true, url: s.data.signedUrl });
}

// ---------------------------------------------------------------- complete

const fileSchema = z.object({
  path: z.string().min(1).max(400),
  kind: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  bytes: z.number().int().min(0).nullable().optional(),
  content_type: z.string().max(120).nullable().optional(),
});
const completeSchema = z.object({
  job_id: jobId,
  seq: z.number().int().min(1),
  status: z.enum(["done", "failed"]),
  result: z.record(z.string(), z.unknown()).nullable().optional(),
  files: z.array(fileSchema).max(500).optional().default([]),
  usage: z.record(z.string(), z.unknown()).nullable().optional(),
  error_code: z.string().max(64).nullable().optional(),
  error_detail: z.string().max(2000).nullable().optional(),
});

export async function handleComplete(raw: string, headers: Headers): Promise<Reply> {
  const a = await authenticate(raw, headers, completeSchema as unknown as z.ZodType<Record<string, unknown>>);
  if (!a.ok) return a.reply;
  const { job } = a;
  const d = a.data as z.infer<typeof completeSchema>;
  // Finished, stopped or replayed: nothing changes.
  if (!isActive(job.status)) return reply(200, { ok: true, ignored: true });
  if (d.seq <= job.last_seq) return reply(200, { ok: true, ignored: true });

  const seconds = Number(d.usage?.compute_seconds ?? 0);
  const computeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;

  if (d.status === "failed") {
    // The worker's own note (which step, or the place in its code) is not stored on the job, so it is written here.
    logEvent("worker.job.failed", { jobId: job.id, type: job.type, attempt: job.attempt, code: d.error_code || "job_error", detail: d.error_detail ?? null });
    const outcome = await handleFailure(job, d.error_code || "job_error", { computeSeconds, seq: d.seq, usage: d.usage ?? null, detail: d.error_detail ?? null });
    return reply(200, { ok: true, outcome });
  }

  const def = jobTypeDef(job.type);
  const folder = def ? jobFolder(job, def) : null;
  const bad = d.files.some((f) => !def || !folder || !isStudioPath(f.path) || !pathInFolder(f.path, folder) || !Object.prototype.hasOwnProperty.call(def.uploads, f.kind));
  if (!def || bad) {
    const outcome = await handleFailure(job, "bad_result", { computeSeconds, seq: d.seq, usage: d.usage ?? null });
    return reply(200, { ok: true, outcome });
  }

  const registered: { id: string; kind: string; path: string; expiresAt: string | null }[] = [];
  for (const f of d.files) {
    const r = await registerFile({
      path: f.path,
      kind: f.kind,
      retention: def.uploads[f.kind]!,
      projectId: job.project_id,
      bytes: f.bytes ?? null,
      contentType: f.content_type ?? null,
      userId: job.created_by,
    });
    registered.push({ id: r.id, kind: f.kind, path: f.path, expiresAt: r.expiresAt });
  }

  const now = new Date().toISOString();
  const result = { ...(d.result ?? {}), files: registered.map(({ id, kind, expiresAt }) => ({ id, kind, expiresAt })) };
  // Saved only if the job is still working: a second copy of "done", or one that lands after Stop, changes nothing
  // and does not run the after-job steps (money, step, video run) a second time.
  let saved: boolean;
  try {
    saved = await patchJobIf(
      job.id,
      {
        status: "done",
        percent: 100,
        message: "Done",
        result,
        last_seq: d.seq,
        last_heard_at: now,
        finished_at: now,
        compute_seconds: computeSeconds || null,
        error_code: null,
      },
      { beforeSeq: d.seq },
    );
  } catch (e) {
    logError("worker.complete.save", e, { jobId: job.id });
    return reply(500, { ok: false, error: "save_failed" });
  }
  if (!saved) {
    // Money the work really cost is still recorded (rule 4); a bill that is already final is left alone.
    const spent = job.ledger_id ? await spentOnFailure(d.usage).catch(logged("worker.complete.late", null, { jobId: job.id })) : null;
    if (job.ledger_id && spent) {
      await settleSpend(job.ledger_id, { ...spent, jobId: job.id, note: "Reported after the job had ended." }).catch(logged("worker.complete.late", false, { jobId: job.id }));
    }
    return reply(200, { ok: true, ignored: true });
  }

  await recordModalUsage(job, computeSeconds);
  if (job.ledger_id) {
    const { data: led } = await studioDb().from("cost_ledger").select("amount_inr, amount_usd").eq("id", job.ledger_id).maybeSingle();
    const reserved = led as { amount_inr: number; amount_usd: number | null } | null;
    const real = Number(d.usage?.cost_inr);
    const hasUsd = d.usage?.cost_usd !== undefined && d.usage?.cost_usd !== null;
    const realUsd = Number(d.usage?.cost_usd);
    const units = Number(d.usage?.units);
    await settleSpend(job.ledger_id, {
      amountInr: Number.isFinite(real) && real >= 0 ? real : Number(reserved?.amount_inr ?? 0),
      // Claude jobs report their real dollar cost (Phase 6); others keep the reserved dollar amount.
      amountUsd: hasUsd && Number.isFinite(realUsd) && realUsd >= 0 ? realUsd : (reserved?.amount_usd ?? null),
      // Units used (e.g. voice characters) so free monthly allowances can be counted (Phase 4).
      units: Number.isFinite(units) && units >= 0 ? units : null,
      unitLabel: Number.isFinite(units) && typeof d.usage?.unit_label === "string" ? (d.usage.unit_label as string).slice(0, 40) : null,
      jobId: job.id,
    }).catch(logged("worker.complete.settle", false, { jobId: job.id, type: job.type }));
  }
  if (job.project_id && job.step_no) {
    await setStep(job.project_id, job.step_no, def.stepOnDone, typeof d.result?.summary === "string" ? (d.result.summary as string) : null, { actor: null }).catch(logged("worker.complete.step", null, { jobId: job.id, type: job.type }));
  }
  const handler = JOB_COMPLETE_HANDLERS[job.type];
  if (handler) await handler({ ...job, status: "done", result }, result).catch(logged("worker.complete.handler", null, { jobId: job.id, type: job.type }));
  await afterJobEnded(job);
  return reply(200, { ok: true });
}
