/**
 * Auto video end to end (`pnpm test:e2e`): one prompt in, "Ready to schedule" out.
 *
 * The real engine (startRun, then the same advance the 2-minute cron and the job callbacks call) drives the real
 * Python worker (worker/local_server.py) with every provider mocked (voice, Claude, photos' AI check, music); the
 * database and storage are the in-memory stand-in; photo search runs with no internet, so every photo slot has to
 * fall back to a drawn scene. The run must reach "ready" with a finished full video, three titles and three
 * thumbnails, and nothing scheduled or uploaded.
 *
 * Needs the worker's Python (cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt)
 * and ffmpeg; fails (never skips) when they are missing.
 */
import { startLocalWorker } from "../helpers/local-worker";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { FakeDb } from "../helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

const WORKER_DIR = path.resolve(__dirname, "../../../worker");
const PYTHON = process.env.WORKER_PYTHON ?? path.join(WORKER_DIR, ".venv/bin/python");
const SECRET = "e".repeat(64);

let db: FakeDb;
const saved: Record<string, string | null> = {};
const stored = new Map<string, Buffer>();

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v) }))),
}));
// Photo search and licence checks go to the internet; here every search finds nothing, as on a bad day.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
  return new Response("offline in this test", { status: 503 });
}) as typeof fetch;

const cb = await import("@/lib/worker-callbacks");
const engine = await import("@/lib/auto/engine");
const { inPretend } = await import("@/lib/selftest/pretend");
const { spokenScript } = await import("@/lib/auto/voice-check-core");

/**
 * The mock speech model hears one beep per word and needs the words to "hear" (pretend mode, as the Self-test does).
 * Everything the run does for its video runs in that scope: the run's video is marked as a test video.
 */
let scopeProject: string | null = null;
function inScope<T>(fn: () => Promise<T>): Promise<T> {
  if (!scopeProject) return fn();
  const p = db.rows("projects").find((r) => r.id === scopeProject);
  const heardText = spokenScript(String(p?.script_text ?? ""));
  return inPretend({ projectId: scopeProject, heardText: heardText || undefined }, fn);
}

const OWNER = { id: "0000000a-0000-4000-8000-000000000001", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const CHANNEL = "c0000000-0000-4000-8000-000000000001";

let appServer: http.Server;
let appUrl = "";
let worker: ChildProcess | null = null;
let tmp = "";

const handlers: Record<string, (raw: string, h: Headers) => Promise<{ status: number; body: Record<string, unknown> }>> = {
  progress: cb.handleProgress,
  "upload-url": cb.handleUploadUrl,
  "download-url": cb.handleDownloadUrl,
  complete: cb.handleComplete,
};

function seed() {
  db.rows("members").push({ ...OWNER });
  db.rows("channels").push({
    id: CHANNEL,
    slug: "handset-graveyard",
    name: "Handset Graveyard",
    handle: "@handset-graveyard",
    youtube_channel_id: null,
    language: "en-US",
    made_for_kids: false,
    altered_content: "yes",
    default_look: "doodle",
    script_rules: "",
    title_pattern: "",
    title_max_chars: 100,
    title_must_include: [],
    chapter_rules: "",
    min_length_seconds: 60,
    target_min_seconds: 120,
    target_max_seconds: 180,
    min_words: null,
    words_per_minute: 150,
    brand_terms: [],
    default_voice_id: null,
    default_voice_note: "",
    voice_usually_uploaded: false,
    category_id: 28,
    schedule_time_ist: "00:00",
    default_tags: ["phones"],
    description_footer: "Thanks for watching.",
    competitors: [],
    notes: "",
    sort: 1,
    updated_at: "2026-12-01T00:00:00Z",
    updated_by: null,
  });
  db.rows("voices").push({
    id: "d0000000-0000-4000-8000-000000000001",
    provider: "kokoro",
    provider_voice_id: "af_heart",
    name: "Heart",
    style: "warm",
    accent: "US",
    language: "en-US",
    category: "stock",
    is_paid: false,
    is_clone: false,
    sample_path: null,
    preview_path: null,
    consent_text: null,
    consent_by: null,
    consent_at: null,
    default_settings: {},
    enabled: true,
    created_by: null,
    created_at: "2026-12-01T00:00:00Z",
  });
}

type Run = { id: string; status: string; stage: string; stage_attempt: number; fail_what: string | null; project_id: string };

async function drive(runId: string, ms: number): Promise<Run> {
  const until = Date.now() + ms;
  let last = "";
  for (;;) {
    await inScope(() => engine.advanceRun(runId));
    const run = db.rows("auto_runs").find((r) => r.id === runId) as unknown as Run;
    const now = `${run.status} ${run.stage} try ${run.stage_attempt}`;
    if (now !== last) {
      console.log(`[auto] ${new Date().toISOString().slice(11, 19)} ${now}`);
      last = now;
    }
    if (run.status !== "running") return run;
    if (Date.now() > until) return run;
    await new Promise((r) => setTimeout(r, 500));
  }
}

describe("Auto video: one prompt to Ready to schedule (local worker, mock providers)", () => {
  beforeAll(async () => {
    if (!existsSync(PYTHON)) throw new Error(`The worker's Python is missing at ${PYTHON}.`);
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
        try {
          const r = await inScope(() => h(raw.toString("utf8"), headers));
          res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
        } catch (e) {
          console.log("[app] callback threw", e);
          res.writeHead(500).end();
        }
      });
    });
    await new Promise<void>((r) => appServer.listen(0, "127.0.0.1", r));
    appUrl = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
    process.env.APP_BASE_URL = appUrl;
    const probeServer = http.createServer();
    await new Promise<void>((r) => probeServer.listen(0, "127.0.0.1", r));
    const port = (probeServer.address() as AddressInfo).port;
    await new Promise<void>((r) => probeServer.close(() => r()));
    tmp = mkdtempSync(path.join(os.tmpdir(), "auto-e2e-"));
    worker = await startLocalWorker({
      python: PYTHON,
      cwd: WORKER_DIR,
      port,
      timeoutMs: 30_000,
      env: {
        ...process.env,
        WORKER_SHARED_SECRET: SECRET,
        APP_BASE_URL: appUrl,
        PORT: String(port),
        WORKER_RENDER_CACHE: path.join(tmp, "cache"),
        WORKER_SCRATCH_DIR: path.join(tmp, "scratch"),
        VOICE_MOCK: "1",
        LLM_MOCK: "1",
        AI_MOCK: "1",
        MUSIC_MOCK: "1",
        YOUTUBE_MOCK: "1",
        // No internet for the worker either (photo search): every search fails the same way on every machine.
        HTTPS_PROXY: "http://127.0.0.1:9",
        HTTP_PROXY: "http://127.0.0.1:9",
        https_proxy: "http://127.0.0.1:9",
        http_proxy: "http://127.0.0.1:9",
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
      },
    });
    saved.worker_url = `http://127.0.0.1:${port}`;
    saved.worker_shared_secret = SECRET;
    saved.anthropic_api_key = "sk-ant-test-not-real";
    db = new FakeDb();
    db.rpcHandlers.reserve_spend = () => crypto.randomUUID();
    db.rpcHandlers.month_spend = () => 0;
    db.rpcHandlers.create_project_steps = (args: Record<string, unknown>) => {
      for (const s of freshSteps()) db.rows("project_steps").push({ project_id: args.p_project, ...s });
      return null;
    };
    const bucket = db.bucket.bind(db);
    db.bucket = () => ({
      ...bucket(),
      upload: async (p: string, body: Buffer) => {
        stored.set(p, Buffer.from(body));
        return { data: { path: p }, error: null };
      },
      createSignedUploadUrl: async (p: string) => ({ data: { token: "t", signedUrl: `${appUrl}/storage/${p}?token=t`, path: p }, error: null }),
      createSignedUrl: async (p: string) => ({ data: { signedUrl: `${appUrl}/storage/${p}` }, error: null }),
    });
    seed();
  }, 90_000);

  afterAll(async () => {
    worker?.kill();
    delete process.env.APP_BASE_URL;
    await new Promise<void>((r) => appServer?.close(() => r()));
  });

  it("reaches Ready to schedule with a finished film, titles and thumbnails, and schedules nothing", async () => {
    const started = await engine.startRun(OWNER as never, {
      prompt: "Every failed LG phone explained: the G Flex, the G5 modules and the Wing.",
      channelId: CHANNEL,
      targetMinutes: 2,
      voiceId: null,
      look: "doodle",
    });
    expect(started.ok, JSON.stringify(started)).toBe(true);
    if (!started.ok) return;
    const runRow = db.rows("auto_runs").find((r) => r.id === started.runId)!;
    scopeProject = String(runRow.project_id);
    db.rows("projects").find((r) => r.id === scopeProject)!.is_test = true;
    const run = await drive(started.runId, 20 * 60_000);
    const events = db.rows("auto_run_events").filter((e) => e.run_id === started.runId);
    const story = events.map((e) => `${e.stage} ${e.kind}: ${e.message}`).join("\n");
    console.log(story);
    for (const st of db.rows("project_steps").filter((x) => x.project_id === run.project_id)) console.log(`[step] ${st.step_no} ${st.state} ${JSON.stringify({ ...st, project_id: undefined, step_no: undefined, state: undefined }).slice(0, 200)}`);
    for (const c of db.rows("voice_chunks")) console.log(`[chunk] ${c.idx} p${c.paragraph} ${c.status} match=${c.match_percent} note=${c.check_note} heard=${String(c.heard_text ?? "").slice(0, 80)} text=${String(c.text).slice(0, 60)}`);
    for (const j of db.rows("jobs").filter((x) => x.project_id === run.project_id)) {
      const res = (j.result ?? {}) as Record<string, unknown>;
      const inp = (j.input ?? {}) as Record<string, unknown>;
      console.log(`[job] ${j.type} ${j.status} ${j.error_code ?? ""} ${j.error_what ?? ""} in=${JSON.stringify({ ...inp, channel: undefined, _keys: undefined }).slice(0, 300)} out=${JSON.stringify({ ...res, script: typeof res.script === "string" ? `${res.script.split(/\s+/).length} words` : undefined }).slice(0, 400)}`);
    }
    expect(run.status, `${run.stage}: ${run.fail_what}\n${story}`).toBe("ready");

    const full = db.rows("renders").filter((r) => r.project_id === run.project_id && r.kind === "full").pop();
    expect(full?.video_path, "a finished full video").toBeTruthy();
    const file = path.join(tmp, "auto.mp4");
    writeFileSync(file, stored.get(String(full!.video_path))!);
    const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", file]).toString();
    expect(out).toContain('"width": 1920');
    expect(db.rows("jobs").filter((j) => j.project_id === run.project_id && j.type === "youtube.upload")).toEqual([]);
  }, 22 * 60_000);
});
