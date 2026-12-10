/**
 * Phase 17 automated suite (`pnpm test:e2e`): the Self-test runner drives the four test videos (doodle, comparison
 * cards, dark maps, AI-painted) through steps 1–11 with the real app code and the real Python worker
 * (worker/local_server.py), in pretend mode — the worker is started with NO mock switches, so every free mock comes
 * from the per-job pretend flag. Short scripts (three chapters, about 45 seconds) keep it quick.
 * For each look: every step reaches done, the final MP4 has video and audio within 50 ms and loudness near −14 LUFS
 * (rule 16), the description passes rule 12, the hand-off zip holds every file, nothing is spent and no key is sent.
 * Skipped when the worker's Python is not set up (cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { FakeDb } from "../helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

const WORKER_DIR = path.resolve(__dirname, "../../../worker");
const PYTHON = process.env.WORKER_PYTHON ?? path.join(WORKER_DIR, ".venv/bin/python");
const HAVE_PYTHON = existsSync(PYTHON);
const SECRET = "d".repeat(64);

let db: FakeDb;
const saved: Record<string, string | null> = {};
const stored = new Map<string, Buffer>();

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v) }))),
}));

const cb = await import("@/lib/worker-callbacks");
const selftest = await import("@/lib/selftest");

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;

let appServer: http.Server;
let appUrl = "";
let worker: ChildProcess | null = null;

const handlers: Record<string, (raw: string, h: Headers) => Promise<{ status: number; body: Record<string, unknown> }>> = {
  progress: cb.handleProgress,
  "upload-url": cb.handleUploadUrl,
  "download-url": cb.handleDownloadUrl,
  complete: cb.handleComplete,
};

function channel(slug: string, name: string, look: string, sort: number) {
  return {
    id: `ch-${slug}`,
    slug,
    name,
    handle: "",
    youtube_channel_id: null,
    language: "en-US",
    made_for_kids: false,
    altered_content: "yes",
    default_look: look,
    script_rules: "",
    title_pattern: "",
    title_max_chars: 100,
    title_must_include: [],
    chapter_rules: "First chapter at 0:00. At least three chapters, each at least 10 seconds.",
    min_length_seconds: 480,
    target_min_seconds: 480,
    target_max_seconds: 900,
    min_words: null,
    words_per_minute: 150,
    brand_terms: [],
    default_voice_id: null,
    default_voice_note: "",
    voice_usually_uploaded: false,
    category_id: 28,
    schedule_time_ist: "00:00",
    default_tags: [],
    description_footer: "",
    competitors: [],
    notes: "",
    sort,
    updated_at: "2026-12-09T00:00:00Z",
    updated_by: null,
  };
}

function seed() {
  db.rows("channels").push(channel("handset-graveyard", "Handset Graveyard", "doodle", 1), channel("prompt-to-frame", "Prompt To Frame", "cards", 2), channel("the-vanishing-road", "The Vanishing Road", "maps", 3));
  db.rows("voices").push({ id: "7a7a7a7a-0000-4000-8000-000000000001", provider: "kokoro", provider_voice_id: "af_heart", name: "Heart", language: "en-US", enabled: true, sample_path: null, created_at: "2026-12-01T00:00:00Z" });
  db.rpcHandlers.create_project_steps = ({ p_project }) => {
    for (const s of freshSteps()) db.rows("project_steps").push({ project_id: p_project, ...s });
    return null;
  };
  // Pretend mode never reserves money: any reservation fails the test.
  db.rpcHandlers.reserve_spend = () => {
    throw new Error("reserve_spend called in pretend mode");
  };
}

/** File names inside a zip (central directory entries). */
function zipNames(buf: Buffer): string[] {
  const out: string[] = [];
  for (let i = buf.indexOf("PK\x01\x02"); i >= 0 && i < buf.length; i = buf.indexOf("PK\x01\x02", i + 4)) {
    const n = buf.readUInt16LE(i + 28);
    const extra = buf.readUInt16LE(i + 30);
    const comment = buf.readUInt16LE(i + 32);
    out.push(buf.subarray(i + 46, i + 46 + n).toString("utf8"));
    i += 42 + n + extra + comment;
  }
  return out;
}

async function runLook(look: "doodle" | "cards" | "maps" | "painted") {
  const started = await selftest.startSelftest(OWNER as never, look, { short: true });
  expect(started.ok, JSON.stringify(started)).toBe(true);
  const runId = (started as { data: { runId: string } }).data.runId;
  const until = Date.now() + 9 * 60_000;
  let run = await selftest.loadRun(runId);
  while (run && run.status === "running" && Date.now() < until) {
    run = await selftest.advanceSelftest(OWNER as never, runId, 4_000);
    await new Promise((r) => setTimeout(r, 300));
  }
  const report = [
    ...(run?.steps ?? []).filter((s) => s.state !== "todo" && s.state !== "skipped").map((s) => `step ${s.no} ${s.state}: ${s.line}`),
    ...db.rows("jobs").filter((j) => j.project_id === run?.project_id).map((j) => `job ${j.type} ${j.status} ${j.error_code ?? ""} ${j.error_detail ?? ""}`),
  ].join("\n");
  expect(run?.status, report).toBe("passed");
  const pid = run!.project_id!;
  expect(run!.steps.filter((s) => s.no <= 11).every((s) => s.state === "done"), report).toBe(true);
  expect(run!.steps.filter((s) => s.no >= 12).every((s) => s.state === "skipped")).toBe(true);

  // Rule 16 on the final file.
  const full = db.rows("renders").find((r) => r.project_id === pid && r.kind === "full")!;
  expect(Math.abs(Number(full.duration_video) - Number(full.duration_audio))).toBeLessThanOrEqual(0.05);
  expect(Number(full.lufs)).toBeGreaterThanOrEqual(-15);
  expect(Number(full.lufs)).toBeLessThanOrEqual(-13);
  expect(Number(full.true_peak_db)).toBeLessThanOrEqual(-1.4);
  expect(stored.get(String(full.video_path))!.length).toBeGreaterThan(10_000);

  // Rule 12: at least three chapters, first at 0:00, each at least 10 s, times from the real audio.
  const chapters = db.rows("chapters").filter((c) => c.project_id === pid).sort((a, b) => Number(a.t0) - Number(b.t0));
  expect(chapters.length).toBeGreaterThanOrEqual(3);
  const desc = String(db.rows("upload_packs").find((p) => p.project_id === pid)!.description_final);
  expect(desc).toMatch(/^0:00 /m);
  const times = [...desc.matchAll(/^(\d+):(\d\d) /gm)].map((m) => Number(m[1]) * 60 + Number(m[2]));
  expect(times.length).toBeGreaterThanOrEqual(3);
  const end = Number(full.duration_video);
  times.forEach((t, i) => expect((times[i + 1] ?? end) - t).toBeGreaterThanOrEqual(10));

  // The hand-off zip holds the video, three thumbnails and the text files.
  const upload = db.rows("uploads").find((u) => u.project_id === pid)!;
  expect(upload.status).toBe("draft");
  const names = zipNames(stored.get(String(upload.handoff_zip_path))!);
  for (const want of [".mp4", "description.txt", "tags.txt", "titles.txt", "transcript.txt", "pinned-comment.txt", "settings.txt", "credits.txt"]) expect(names.some((n) => n.endsWith(want)), names.join(", ")).toBe(true);
  expect(names.filter((n) => /thumb|thumbnail/i.test(n)).length, names.join(", ")).toBe(3);

  // Nothing spent, no key sent, never uploaded.
  const jobs = db.rows("jobs").filter((j) => j.project_id === pid);
  expect(jobs.every((j) => (j.input as Record<string, unknown>).pretend === true)).toBe(true);
  expect(jobs.every((j) => !((j.input as Record<string, unknown>)._keys as unknown[] | undefined)?.length)).toBe(true);
  expect(jobs.some((j) => j.type === "youtube.upload")).toBe(false);
  expect(db.rows("cost_ledger").filter((r) => r.project_id === pid)).toEqual([]);
  expect(run!.cost_inr).toBe(0);
}

describe.skipIf(!HAVE_PYTHON)("self-test: four looks, pretend mode, web ↔ local worker", () => {
  beforeAll(async () => {
    appServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", async () => {
        const raw = Buffer.concat(chunks);
        const url = new URL(req.url ?? "/", "http://x");
        if (url.pathname.startsWith("/storage/")) {
          const key = decodeURIComponent(url.pathname.slice("/storage/".length));
          if (req.method === "PUT") {
            stored.set(key, raw);
            res.writeHead(200, { "content-type": "application/json" }).end("{}");
          } else {
            const body = stored.get(key);
            if (!body) res.writeHead(404).end();
            else res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(body.length) }).end(body);
          }
          return;
        }
        const h = handlers[url.pathname.replace("/api/worker/", "")];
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
    const probe = http.createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((r) => probe.close(() => r()));
    const tmp = mkdtempSync(path.join(os.tmpdir(), "selftest-e2e-"));
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of ["VOICE_MOCK", "LLM_MOCK", "AI_MOCK", "MUSIC_MOCK", "YOUTUBE_MOCK"]) delete env[k];
    worker = spawn(PYTHON, ["local_server.py"], {
      cwd: WORKER_DIR,
      env: { ...env, WORKER_SHARED_SECRET: SECRET, APP_BASE_URL: appUrl, PORT: String(port), WORKER_RENDER_CACHE: path.join(tmp, "cache"), WORKER_SCRATCH_DIR: path.join(tmp, "scratch") },
      stdio: process.env.SELFTEST_WORKER_LOG ? "inherit" : "ignore",
    });
    const until = Date.now() + 20_000;
    for (;;) {
      if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok).catch(() => false)) break;
      if (Date.now() > until) throw new Error("local worker did not start");
      await new Promise((r) => setTimeout(r, 200));
    }
    saved.worker_url = `http://127.0.0.1:${port}`;
    saved.worker_shared_secret = SECRET;
    db = new FakeDb();
    const bucket = db.bucket.bind(db);
    db.bucket = () => ({
      ...bucket(),
      createSignedUploadUrl: async (p: string) => ({ data: { token: "t", signedUrl: `${appUrl}/storage/${p}?token=t`, path: p }, error: null }),
      createSignedUrl: async (p: string) => ({ data: { signedUrl: `${appUrl}/storage/${p}` }, error: null }),
    });
    seed();
  }, 60_000);

  afterAll(async () => {
    worker?.kill();
    delete process.env.APP_BASE_URL;
    await new Promise<void>((r) => appServer?.close(() => r()));
  });

  for (const look of ["doodle", "cards", "maps", "painted"] as const) {
    it(`${look}: all eleven steps done, rule 16 and rule 12 hold, hand-off zip complete, nothing spent`, async () => runLook(look), 10 * 60_000);
  }
});
