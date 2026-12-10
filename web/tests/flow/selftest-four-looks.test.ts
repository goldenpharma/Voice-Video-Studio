/**
 * Phase 17 builder suite (`pnpm test:e2e`): one test video in each of the four looks, from script to hand-off pack.
 *
 * The real app code (the Self-test runner and every step it calls) drives the real Python worker
 * (worker/local_server.py) with every provider mocked (voices, Claude, AI pictures, music, YouTube) and pretend mode
 * on; the database and storage are the in-memory stand-in. Each film is checked with the worker's real quality
 * checks (rule 16 loudness and sync, rule 17 size, palette and stills) and here again from the files themselves:
 * ffprobe of the final MP4, the description against rule 12, and the zip's contents.
 *
 * Uses the quick fixture size (three paragraphs a chapter, about a minute) at the real 1920×1080, 30 fps.
 * Needs the worker's Python (cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt)
 * and ffmpeg; fails (never skips) when they are missing, so a broken setup cannot pass quietly.
 */
import { startLocalWorker } from "../helpers/local-worker";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { FakeDb } from "../helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

const WORKER_DIR = path.resolve(__dirname, "../../../worker");
const PYTHON = process.env.WORKER_PYTHON ?? path.join(WORKER_DIR, ".venv/bin/python");
const SECRET = "f".repeat(64);

let db: FakeDb;
const saved: Record<string, string | null> = {};
const stored = new Map<string, Buffer>();

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v) }))),
}));

const cb = await import("@/lib/worker-callbacks");
const runner = await import("@/lib/selftest/runner");
const { FIXTURES } = await import("@/lib/selftest/fixtures/scripts");
const { checkPackChapters } = await import("@/lib/upload/description");

const OWNER = { id: "0000000a-0000-4000-8000-000000000001", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;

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

function channel(id: string, slug: string, name: string, look: string) {
  return {
    id,
    slug,
    name,
    handle: `@${slug}`,
    youtube_channel_id: null,
    language: "en-US",
    made_for_kids: false,
    altered_content: "yes",
    default_look: look,
    script_rules: "",
    title_pattern: "",
    title_max_chars: 100,
    title_must_include: [],
    chapter_rules: "",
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
    default_tags: ["test"],
    description_footer: "Thanks for watching.\nSubscribe for more.",
    competitors: [],
    notes: "",
    sort: 1,
    updated_at: "2026-12-01T00:00:00Z",
    updated_by: null,
  };
}

function seed() {
  db.rows("members").push({ ...OWNER });
  db.rows("channels").push(
    channel("c0000000-0000-4000-8000-000000000001", "handset-graveyard", "Handset Graveyard", "doodle"),
    channel("c0000000-0000-4000-8000-000000000002", "prompt-to-frame", "Prompt To Frame", "cards"),
    channel("c0000000-0000-4000-8000-000000000003", "the-vanishing-road", "The Vanishing Road", "maps"),
  );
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
  db.rows("style_presets").push({ slug: "dusk-cinema", name: "Dusk Cinema", wording: "cinematic digital painting, moody dusk light", seed_wording: "cinematic digital painting, moody dusk light", sample_path: null, enabled: true, sort: 1 });
}

/**
 * How long each look's self-test may run. The maps look has film grain and a moving camera on every map, so each frame
 * costs more to draw and to encode than the other looks (about 1.6× on the same machine, after the speed-ups in
 * engines/maps.py). On GitHub's 2-core runner that is about 9–10 minutes, close to the 10 minutes the others are given.
 */
const RUN_BUDGET_MS: Record<"doodle" | "cards" | "maps" | "painted", number> = { doodle: 600_000, cards: 600_000, maps: 900_000, painted: 600_000 };

async function waitRun(runId: string, ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    const run = await runner.advanceSelfTest(OWNER as never, runId);
    if (!run || run.status !== "running") return run;
    if (Date.now() > until) throw new Error(`timed out at ${JSON.stringify(run.steps.filter((s) => s.state !== "todo").map((s) => [s.no, s.state, s.line]))}`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

function probe(file: string) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate,duration", "-of", "json", file]).toString();
  return (JSON.parse(out).streams ?? []) as { codec_type: string; width?: number; height?: number; r_frame_rate?: string; duration?: string }[];
}

/** Integrated loudness and true peak of a file, read from ffmpeg's ebur128 summary. */
function ebur128(file: string): { lufs: number; peak: number } {
  const r = String(spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" }).stderr ?? "");
  const summary = r.slice(r.lastIndexOf("Summary:"));
  const i = /I:\s+(-?[\d.]+) LUFS/.exec(summary);
  const p = /Peak:\s+(-?[\d.]+) dBFS/.exec(summary.slice(summary.indexOf("True peak")));
  return { lufs: Number(i?.[1]), peak: Number(p?.[1]) };
}

function unzipList(file: string): string[] {
  const out = execFileSync(PYTHON, ["-c", "import sys, zipfile; print('\\n'.join(zipfile.ZipFile(sys.argv[1]).namelist()))", file]).toString();
  return out.split("\n").filter(Boolean);
}

function unzipText(file: string, name: string): string {
  return execFileSync(PYTHON, ["-c", "import sys, zipfile; sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode('utf-8'))", file, name]).toString();
}

describe("Self-test: four looks, script to hand-off pack (local worker, mock providers)", () => {
  beforeAll(async () => {
    if (!existsSync(PYTHON)) throw new Error(`The worker's Python is missing at ${PYTHON}. Set it up: cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt`);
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
    const probeServer = http.createServer();
    await new Promise<void>((r) => probeServer.listen(0, "127.0.0.1", r));
    const port = (probeServer.address() as AddressInfo).port;
    await new Promise<void>((r) => probeServer.close(() => r()));
    tmp = mkdtempSync(path.join(os.tmpdir(), "selftest-e2e-"));
    worker = await startLocalWorker({ python: PYTHON, cwd: WORKER_DIR, port, timeoutMs: 30_000, env: {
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
      } });
    saved.worker_url = `http://127.0.0.1:${port}`;
    saved.worker_shared_secret = SECRET;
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

  it.each(["doodle", "cards", "maps", "painted"] as const)(
    "%s: every step reaches done (12–13 skipped), the film passes QC and the hand-off pack is complete, at ₹0",
    async (look) => {
      const started = await runner.startSelfTest(OWNER as never, look, { size: "quick" });
      expect(started.ok, JSON.stringify(started)).toBe(true);
      if (!started.ok) return;
      const run = await waitRun(started.data.runId, RUN_BUDGET_MS[look]);
      const why = JSON.stringify(run?.steps.filter((s) => s.state !== "done" && s.state !== "skipped"));
      expect(run?.status, why).toBe("passed");
      const pid = started.data.projectId;

      // 13 rows: 1–11 done, 12–13 skipped; the app's own steps agree.
      expect(run!.steps.map((s) => s.state)).toEqual([...Array(11).fill("done"), "skipped", "skipped"]);
      const steps = db.rows("project_steps").filter((s) => s.project_id === pid);
      for (let n = 1; n <= 11; n++) expect(steps.find((s) => s.step_no === n)?.state, `step ${n}`).toBe("done");

      // Pretend services spend nothing, and a test video is never scheduled or uploaded.
      expect(run!.cost_inr).toBe(0);
      expect(run!.claude_cost_usd).toBe(0);
      expect(db.rows("cost_ledger").filter((r) => r.project_id === pid && r.meter !== "modal")).toEqual([]);
      expect(db.rows("projects").find((p) => p.id === pid)?.is_test).toBe(true);
      const upload = db.rows("uploads").find((u) => u.project_id === pid)!;
      expect(upload.status).toBe("draft");
      expect(upload.youtube_video_id ?? null).toBeNull();
      expect(db.rows("jobs").filter((j) => j.project_id === pid && j.type === "youtube.upload")).toEqual([]);
      // Every job the runner itself started went out in pretend mode (no key sealed, no money reserved).
      for (const t of ["voice.generate", "llm.fact_check", "ai.picture"]) for (const j of db.rows("jobs").filter((x) => x.project_id === pid && x.type === t)) expect((j.input as Record<string, unknown>).pretend, t).toBe(true);

      // The worker's own quality checks on the final film: all green, including size and palette.
      const full = db.rows("renders").filter((r) => r.project_id === pid && r.kind === "full").pop()!;
      const checks = full.auto_checks as { key: string; ok: boolean; line: string }[];
      for (const key of ["av_sync", "loudness", "stills", "pauses", "blank", "labels", "size", "palette"]) expect(checks.find((c) => c.key === key)?.ok, `${key}: ${JSON.stringify(checks)}`).toBe(true);

      // The final MP4 itself: 1920×1080 at 30 fps, picture and sound within 50 ms, loudness in range (rule 16, 17).
      const file = path.join(tmp, `${look}.mp4`);
      writeFileSync(file, stored.get(String(full.video_path))!);
      const streams = probe(file);
      const v = streams.find((s) => s.codec_type === "video")!;
      const a = streams.find((s) => s.codec_type === "audio")!;
      expect([v.width, v.height, v.r_frame_rate]).toEqual([1920, 1080, "30/1"]);
      expect(Math.abs(Number(v.duration) - Number(a.duration))).toBeLessThanOrEqual(0.05);
      const loud = ebur128(file);
      expect(loud.lufs).toBeGreaterThanOrEqual(-15);
      expect(loud.lufs).toBeLessThanOrEqual(-13);
      expect(loud.peak).toBeLessThanOrEqual(-1.4);

      // The hand-off zip: the video, three thumbnails and every text file; its description passes rule 12.
      const zip = path.join(tmp, `${look}.zip`);
      writeFileSync(zip, stored.get(String(upload.handoff_zip_path))!);
      const names = unzipList(zip);
      for (const want of ["description.txt", "tags.txt", "titles.txt", "transcript.txt", "pinned-comment.txt", "settings.txt", "credits.txt"]) expect(names.some((n) => n.endsWith(want)), `${want} in ${names.join(", ")}`).toBe(true);
      expect(names.filter((n) => n.endsWith(".mp4"))).toHaveLength(1);
      expect(names.filter((n) => /thumb|thumbnail/i.test(n))).toHaveLength(3);
      const desc = unzipText(zip, names.find((n) => n.endsWith("description.txt"))!);
      const chapters = [...desc.matchAll(/^(\d+):(\d{2}) (.+)$/gm)].map((m) => ({ title: m[3]!, t0: Number(m[1]) * 60 + Number(m[2]) }));
      const spans = chapters.map((c, k) => ({ ...c, seconds: (chapters[k + 1]?.t0 ?? Number(full.duration_video)) - c.t0 }));
      expect(chapters.map((c) => c.title)).toEqual(FIXTURES[look].chapters.map((c) => c.title));
      expect(chapters[0]!.t0).toBe(0);
      expect(checkPackChapters(spans).ok, JSON.stringify(spans)).toBe(true);
      expect(unzipText(zip, names.find((n) => n.endsWith("titles.txt"))!)).toContain(FIXTURES[look].titles[0]);
    },
    Math.max(...Object.values(RUN_BUDGET_MS)) + 60_000,
  );
});
