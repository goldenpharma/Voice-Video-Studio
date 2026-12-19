import { NextResponse } from "next/server";
import { apiMember } from "@/lib/api-member";
import { getWorkerConfig } from "@/lib/worker-config";
import { workerHealth } from "@/lib/worker-client";
import type { WorkerVersion } from "@/lib/version-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Version mark: the worker's version and the commit it was deployed from (the website's own is built in). */
export async function GET() {
  const me = await apiMember();
  if (!me) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  let worker: WorkerVersion = { state: "off" };
  try {
    const cfg = await getWorkerConfig();
    if (cfg) {
      const h = await workerHealth(cfg.url, 5_000);
      worker = h.ok ? { state: "ok", version: h.version, build: h.build ?? null } : { state: "asleep" };
    }
  } catch {
    worker = { state: "off" };
  }
  return NextResponse.json({ ok: true, worker }, { headers: { "cache-control": "no-store" } });
}
