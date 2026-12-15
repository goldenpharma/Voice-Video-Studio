import "server-only";
import { deriveKeys, signedHeaders } from "@/lib/worker-protocol";
import type { WorkerConfig } from "@/lib/worker-config";

/** Calls from the app to the worker. Request bodies hold sealed keys, so they are never logged. */

export type SendOutcome =
  | { ok: true }
  | { ok: false; code: "worker_unreachable" | "bad_signature" | "worker_timeout"; status?: number };

export const SEND_TIMEOUT_MS = 25_000;

async function timed(url: string, init: RequestInit, ms: number): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms), cache: "no-store" });
}

export async function postSigned(cfg: WorkerConfig, path: string, body: unknown, ms = SEND_TIMEOUT_MS): Promise<SendOutcome> {
  const raw = JSON.stringify(body);
  const headers = signedHeaders(deriveKeys(cfg.secret).sign, raw);
  try {
    const res = await timed(`${cfg.url}${path}`, { method: "POST", headers, body: raw }, ms);
    if (res.status === 401 || res.status === 403) return { ok: false, code: "bad_signature", status: res.status };
    if (!res.ok) return { ok: false, code: "worker_unreachable", status: res.status };
    return { ok: true };
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return { ok: false, code: timedOut ? "worker_timeout" : "worker_unreachable" };
  }
}

export type HealthOutcome = { ok: true; ms: number; version: string | null; build?: string | null } | { ok: false; reason: "unreachable" | "waking" | "not_worker" };

export const HEALTH_TIMEOUT_MS = 8_000;

/** GET {worker}/health (unsigned). A slow answer usually means the worker is waking up. */
export async function workerHealth(url: string, ms = HEALTH_TIMEOUT_MS): Promise<HealthOutcome> {
  const started = Date.now();
  try {
    const res = await timed(`${url}/health`, { method: "GET" }, ms);
    if (!res.ok) return { ok: false, reason: res.status >= 500 ? "waking" : "not_worker" };
    const data = (await res.json().catch(() => null)) as { ok?: boolean; version?: string; build?: string } | null;
    if (!data?.ok) return { ok: false, reason: "not_worker" };
    return { ok: true, ms: Date.now() - started, version: typeof data.version === "string" ? data.version : null, build: typeof data.build === "string" ? data.build.slice(0, 12) : null };
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return { ok: false, reason: timedOut ? "waking" : "unreachable" };
  }
}
