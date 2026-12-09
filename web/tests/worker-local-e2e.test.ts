/**
 * End to end: the real web job code talks to the real Python worker (worker/local_server.py).
 * The app side runs in a small Node server that serves /api/worker/* with the real callback handlers
 * and stands in for Supabase Storage (signed upload links). Skipped when the worker's Python is not set up
 * (cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { FakeDb } from "./helpers/fake-db";

const WORKER_DIR = path.resolve(__dirname, "../../worker");
const PYTHON = process.env.WORKER_PYTHON ?? path.join(WORKER_DIR, ".venv/bin/python");
const HAVE_PYTHON = existsSync(PYTHON);
const SECRET = "e".repeat(64);

let db: FakeDb;
let saved: Record<string, string | null> = {};
const stored = new Map<string, Buffer>();

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => []),
}));

const cb = await import("@/lib/worker-callbacks");
const jobs = await import("@/lib/jobs");

let appServer: http.Server;
let appUrl = "";
let worker: ChildProcess | null = null;
let workerUrl = "";

async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

async function waitFor<T>(fn: () => T | undefined | null | false, ms = 20_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

const handlers: Record<string, (raw: string, h: Headers) => Promise<{ status: number; body: Record<string, unknown> }>> = {
  progress: cb.handleProgress,
  "upload-url": cb.handleUploadUrl,
  "download-url": cb.handleDownloadUrl,
  complete: cb.handleComplete,
};

describe.skipIf(!HAVE_PYTHON)("web ↔ local worker", () => {
  beforeAll(async () => {
    appServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", async () => {
        const raw = Buffer.concat(chunks);
        const url = new URL(req.url ?? "/", "http://x");
        if (req.method === "PUT" && url.pathname.startsWith("/storage/")) {
          stored.set(decodeURIComponent(url.pathname.slice("/storage/".length)), raw);
          res.writeHead(200, { "content-type": "application/json" }).end("{}");
          return;
        }
        const route = url.pathname.replace("/api/worker/", "");
        const h = handlers[route];
        if (!h) return res.writeHead(404).end();
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
        const r = await h(raw.toString("utf8"), headers);
        res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
      });
    });
    await new Promise<void>((r) => appServer.listen(0, "127.0.0.1", r));
    appUrl = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
    process.env.APP_BASE_URL = appUrl;

    const port = await freePort();
    workerUrl = `http://127.0.0.1:${port}`;
    worker = spawn(PYTHON, ["local_server.py"], {
      cwd: WORKER_DIR,
      env: { ...process.env, WORKER_SHARED_SECRET: SECRET, APP_BASE_URL: appUrl, PORT: String(port) },
      stdio: "ignore",
    });
    const until = Date.now() + 20_000;
    for (;;) {
      const ok = await fetch(`${workerUrl}/health`).then((r) => r.ok).catch(() => false);
      if (ok) break;
      if (Date.now() > until) throw new Error("local worker did not start");
      await new Promise((r) => setTimeout(r, 200));
    }
  }, 30_000);

  afterAll(async () => {
    worker?.kill();
    delete process.env.APP_BASE_URL;
    await new Promise<void>((r) => appServer?.close(() => r()));
  });

  beforeEach(() => {
    db = new FakeDb();
    db.rpcHandlers.reserve_spend = () => crypto.randomUUID();
    const bucket = db.bucket.bind(db);
    db.bucket = () => ({
      ...bucket(),
      createSignedUploadUrl: async (p: string) => ({ data: { token: "t", signedUrl: `${appUrl}/storage/${p}?token=t`, path: p }, error: null }),
    });
    saved = { worker_url: workerUrl, worker_shared_secret: SECRET };
    stored.clear();
  });

  it("ping goes through: progress, a 1 KB file in storage with its media_files row, then Done", async () => {
    const r = await jobs.startJob({ type: "system.ping", actor: { id: "m1", name: "Sidfiy" } });
    expect(r).toMatchObject({ ok: true, sent: true });
    const job = await waitFor(() => db.rows("jobs").find((j) => j.status === "done" || j.status === "failed"));
    expect(job.status).toBe("done");
    expect(job.percent).toBe(100);
    expect(Number(job.last_seq)).toBeGreaterThanOrEqual(3);
    expect((job.result as { pong: boolean }).pong).toBe(true);
    const files = db.rows("media_files");
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ kind: "test", retention: "working", bytes: 1024, content_type: "text/plain" });
    expect(String(files[0]!.path)).toMatch(/^tools\/system\/[0-9a-f-]{36}\.txt$/);
    expect(stored.get(String(files[0]!.path))?.length).toBe(1024);
    expect(db.rpcCalls.some((c) => c.fn === "reserve_spend" && c.args?.p_meter === "modal")).toBe(true);
  }, 30_000);

  it("a wrong secret in Settings is refused by the worker and the job says so", async () => {
    saved.worker_shared_secret = "f".repeat(64);
    await jobs.startJob({ type: "system.ping", actor: null });
    expect(db.rows("jobs")[0]).toMatchObject({ status: "failed", error_code: "bad_signature" });
  });

  it("stopping a running job stops the worker too", async () => {
    const r = await jobs.startJob({ type: "system.ping", input: { pause: 5 }, actor: null });
    expect(r.ok).toBe(true);
    const id = (r as { jobId: string }).jobId;
    await waitFor(() => db.rows("jobs").find((j) => j.id === id && Number(j.last_seq) >= 1));
    expect((await jobs.cancelJob(id, null)).ok).toBe(true);
    await new Promise((res) => setTimeout(res, 6000));
    expect(db.rows("jobs").find((j) => j.id === id)?.status).toBe("cancelled");
    expect(db.rows("media_files")).toHaveLength(0);
  }, 20_000);
});
