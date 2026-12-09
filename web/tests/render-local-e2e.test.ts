/**
 * Phase 9 end to end: the real app code (lib/render + the worker callbacks) drives the real Python worker
 * (worker/local_server.py) through the 2-minute sample (STOP 2) and the full video for a small project made from the
 * mock scene plan fixture: a 12-second voice, three scenes (doodle, a real photo, a text card).
 * Loudness and lengths are measured by the worker on the files it made; the app stores them and the retention.
 * Skipped when the worker's Python is not set up (cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

const WORKER_DIR = path.resolve(__dirname, "../../worker");
const PYTHON = process.env.WORKER_PYTHON ?? path.join(WORKER_DIR, ".venv/bin/python");
const HAVE_PYTHON = existsSync(PYTHON);
const SECRET = "e".repeat(64);

let db: FakeDb;
const saved: Record<string, string | null> = {};
const stored = new Map<string, Buffer>();

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => []),
}));

const cb = await import("@/lib/worker-callbacks");
const render = await import("@/lib/render");

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const PLAN = "33333333-3333-4333-8333-333333333333";
const PHOTO = "44444444-4444-4444-8444-444444444444";
const VOICE_PATH = `projects/${P}/voiceover/${VO}.wav`;
const PHOTO_PATH = `projects/${P}/asset_original/${PHOTO}.jpg`;

let appServer: http.Server;
let appUrl = "";
let worker: ChildProcess | null = null;

const handlers: Record<string, (raw: string, h: Headers) => Promise<{ status: number; body: Record<string, unknown> }>> = {
  progress: cb.handleProgress,
  "upload-url": cb.handleUploadUrl,
  "download-url": cb.handleDownloadUrl,
  complete: cb.handleComplete,
};

async function waitFor<T>(fn: () => T | undefined | null | false, ms: number): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The mock scene plan fixture: voice with pauses where the cuts are, a 2,600 px photo, three scenes. */
function makeInputs(dir: string) {
  const script = `
import numpy as np, wave, sys
from PIL import Image, ImageDraw
rate = 48000; dur = 12.0; n = int(rate * dur); t = np.arange(n) / rate
rng = np.random.default_rng(3)
x = (np.sin(2*np.pi*140*t)*0.6 + np.sin(2*np.pi*280*t)*0.25 + rng.normal(0, 0.15, n)) * (0.55 + 0.45*np.sin(2*np.pi*3.2*t))**2
m = np.ones(n); m[:int(0.2*rate)] = 0
for a, b in [(3.8, 4.1), (8.7, 9.1)]: m[int(a*rate):int(b*rate)] = 0
m[int((dur-0.4)*rate):] = 0
y = (x * m * 0.25 * 32767).astype(np.int16)
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(y.tobytes())
im = Image.new("RGB", (2600, 1700), (200, 190, 170)); d = ImageDraw.Draw(im)
for k in range(0, 2600, 40): d.line([(k, 0), (2600 - k, 1700)], fill=(30 + k % 200, 60, 90), width=6)
im.save(sys.argv[2], quality=90)
`;
  const voice = path.join(dir, "voice.wav");
  const photo = path.join(dir, "photo.jpg");
  execFileSync(PYTHON, ["-c", script, voice, photo]);
  stored.set(VOICE_PATH, readFileSync(voice));
  stored.set(PHOTO_PATH, readFileSync(photo));
}

function seed() {
  const later = new Date(Date.now() + 20 * 3600_000).toISOString();
  db.rows("channels").push({ id: "c1", name: "Handset Graveyard", min_length_seconds: 10, brand_terms: ["iDEN"] });
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", script_text: "The Nextel phone used iDEN. It sold badly. The end came fast.", archived_at: null, status: "working", current_step: 5, planned_publish_at: null, music_enabled: false });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s, state: s.step_no <= 4 ? "done" : "todo" });
  db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: "2026-12-09T00:00:00Z", wav_path: VOICE_PATH, original_path: VOICE_PATH, created_at: "2026-12-09T00:00:00Z" });
  db.rows("alignments").push({
    id: "a1",
    project_id: P,
    voiceover_id: VO,
    sentences: [
      { i: 0, para: 0, chapter_no: null, text: "The Nextel phone used iDEN.", t0: 0.2, t1: 3.8, matched: true },
      { i: 1, para: 0, chapter_no: null, text: "It sold badly.", t0: 4.1, t1: 8.7, matched: true },
      { i: 2, para: 0, chapter_no: null, text: "The end came fast.", t0: 9.1, t1: 11.6, matched: true },
    ],
    overrides: {},
    pauses: [
      [3.8, 4.1],
      [8.7, 9.1],
    ],
    duration_seconds: 12,
    created_at: "2026-12-09T00:00:00Z",
  });
  db.rows("chapters").push({ id: "c-1", project_id: P, no: 1, title: "The launch", sentence_index: 0, t0: 0, source: "heading" });
  db.rows("scene_plans").push({ id: PLAN, project_id: P, version: 1, look: "doodle", character_style: "stick", status: "approved", summary_lines: [], counts: {}, notes: "", music_on: false, created_at: "2026-12-09T00:00:00Z" });
  const scenes = [
    { kind: "doodle", spec: { layout: "left_right", items: [{ type: "sprite", name: "phone", text: "iDEN" }, { type: "text", text: "The Nextel phone" }], sfx: [{ name: "pop", at: 0.3 }] }, description: "Phone" },
    { kind: "photo_full", spec: { photo_query: "Nextel", move: "push_in" }, description: "Nextel store photo" },
    { kind: "text_card", spec: { text: [{ text: "The end", role: "big", emphasis: "red" }] }, description: "End" },
  ];
  scenes.forEach((s, k) =>
    db.rows("scenes").push({ id: `5555555${k}-0000-4000-8000-000000000000`, project_id: P, plan_id: PLAN, idx: k + 1, chapter_no: 1, t0: [0, 3.95, 8.9][k], t1: [3.95, 8.9, 12][k], sentence_from: k, sentence_to: k, needs: [], asset_ids: [], prompt: null, style_slug: null, spec_hash: `h${k}`, thumb_path: null, updated_at: "", ...s }),
  );
  db.rows("assets").push({ id: PHOTO, project_id: P, kind: "photo", path: PHOTO_PATH, card_path: null, cutout_path: null, treatment: "full", crop: null, gate: "pass", width: 2600, fetch_state: "ready" });
  db.rows("scene_assets").push({ scene_id: "55555551-0000-4000-8000-000000000000", slot: "main", project_id: P, asset_id: PHOTO, state: "attached" });
  db.rows("media_files").push({ id: "f1", path: VOICE_PATH, expires_at: later, deleted_at: null }, { id: "f2", path: PHOTO_PATH, expires_at: later, deleted_at: null });
}

describe.skipIf(!HAVE_PYTHON)("render: web ↔ local worker", () => {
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
            else res.writeHead(200, { "content-type": "application/octet-stream" }).end(body);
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
    const tmp = mkdtempSync(path.join(os.tmpdir(), "render-e2e-"));
    worker = spawn(PYTHON, ["local_server.py"], {
      cwd: WORKER_DIR,
      env: { ...process.env, WORKER_SHARED_SECRET: SECRET, APP_BASE_URL: appUrl, PORT: String(port), WORKER_RENDER_CACHE: path.join(tmp, "cache"), WORKER_SCRATCH_DIR: path.join(tmp, "scratch") },
      stdio: "ignore",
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
    db.rpcHandlers.reserve_spend = () => crypto.randomUUID();
    const bucket = db.bucket.bind(db);
    db.bucket = () => ({
      ...bucket(),
      createSignedUploadUrl: async (p: string) => ({ data: { token: "t", signedUrl: `${appUrl}/storage/${p}?token=t`, path: p }, error: null }),
      createSignedUrl: async (p: string) => ({ data: { signedUrl: `${appUrl}/storage/${p}` }, error: null }),
    });
    makeInputs(tmp);
    seed();
  }, 60_000);

  afterAll(async () => {
    worker?.kill();
    delete process.env.APP_BASE_URL;
    await new Promise<void>((r) => appServer?.close(() => r()));
  });

  it("sample (owner approves STOP 2) then the full video: measured loudness and lengths, final file deleted after 24 hours", async () => {
    const s = await render.startSample(OWNER as never, P);
    expect(s.ok).toBe(true);
    const sample = await waitFor(() => db.rows("renders").find((r) => r.kind === "sample" && r.status !== "building") ?? (db.rows("jobs").find((j) => j.status === "failed") ? { status: "job failed" } : null), 150_000);
    expect(sample.status, JSON.stringify(db.rows("jobs").map((j) => [j.type, j.status, j.error_code]))).toBe("ready");
    expect(db.rows("project_steps").find((x) => x.step_no === 5)!.state).toBe("needs_owner");
    expect(Number(sample.lufs)).toBeGreaterThanOrEqual(-15);
    expect(Number(sample.lufs)).toBeLessThanOrEqual(-13);
    expect(Number(sample.true_peak_db)).toBeLessThanOrEqual(-1.4);
    expect(Math.abs(Number(sample.duration_video) - Number(sample.duration_audio))).toBeLessThanOrEqual(0.05);
    expect(db.rows("media_files").find((f) => f.kind === "render_sample")).toMatchObject({ retention: "working" });

    expect((await render.startFull(OWNER as never, P)).ok).toBe(false); // locked until approved
    expect((await render.approveSample(OWNER as never, P)).ok).toBe(true);
    const f = await render.startFull(OWNER as never, P);
    expect(f.ok).toBe(true);
    const full = await waitFor(() => db.rows("renders").find((r) => r.kind === "full" && r.status !== "building"), 150_000);
    expect(full.status).toBe("ready");
    expect(Number(full.duration_video)).toBeCloseTo(12, 2);
    expect(Math.abs(Number(full.duration_video) - Number(full.duration_audio))).toBeLessThanOrEqual(0.05);
    const checks = full.auto_checks as { key: string; ok: boolean; line: string }[];
    for (const key of ["av_sync", "loudness", "stills", "pauses", "blank", "labels"]) expect(checks.find((c) => c.key === key)?.ok, JSON.stringify(checks)).toBe(true);
    expect((full.frames as unknown[]).length).toBe(16);
    expect(db.rows("project_steps").find((x) => x.step_no === 6)!.state).toBe("done");
    const file = db.rows("media_files").find((m) => m.kind === "render_full")!;
    expect(file.retention).toBe("final");
    const hours = (new Date(String(file.expires_at)).getTime() - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    expect(stored.get(String(full.video_path))!.length).toBeGreaterThan(10_000);
  }, 330_000);
});
