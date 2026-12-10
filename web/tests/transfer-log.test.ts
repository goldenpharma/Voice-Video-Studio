import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { deriveKeys, signedHeaders } from "@/lib/worker-protocol";

// Phase 17 task 1: every signed download link handed out is logged once, with the file's bytes, for the
// browser (file helper) or the worker (download-url callback and job input links).

const SECRET = "a".repeat(64);
let db: FakeDb;

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));
const saved: Record<string, string> = { worker_url: "https://worker.example", worker_shared_secret: SECRET };
vi.mock("@/lib/secrets", () => ({ getSecret: vi.fn(async (n: string) => saved[n] ?? null), secretStatus: vi.fn(async () => []) }));

const storage = await import("@/lib/storage");
const cb = await import("@/lib/worker-callbacks");

const P = "11111111-1111-4111-8111-111111111111";
const J = "22222222-2222-4222-8222-222222222222";
const F = "33333333-3333-4333-8333-333333333333";
const PATH = `projects/${P}/final/44444444-4444-4444-8444-444444444444.mp4`;

beforeEach(() => {
  db = new FakeDb();
  db.rows("media_files").push({ id: F, path: PATH, bytes: 52_000_000, deleted_at: null, expires_at: new Date(Date.now() + 3600_000).toISOString(), project_id: P });
});

describe("transfer log", () => {
  it("logs the file's bytes once per browser link issued", async () => {
    const a = await storage.createDownloadUrl(F, "m1");
    const b = await storage.createDownloadUrl(F, "m1");
    expect(a?.url).toContain(PATH);
    expect(b?.url).toContain(PATH);
    const rows = db.rows("transfer_log");
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ media_file_id: F, bytes: 52_000_000, who: "browser", member_id: "m1" });
  });

  it("logs nothing when the file is gone", async () => {
    db.rows("media_files")[0]!.deleted_at = new Date().toISOString();
    expect(await storage.createDownloadUrl(F)).toBeNull();
    expect(db.rows("transfer_log")).toHaveLength(0);
  });

  it("logs a worker link once, with the job", async () => {
    db.rows("jobs").push({
      id: J,
      project_id: P,
      type: "render.full",
      title: "Building",
      compute: "cpu",
      status: "running",
      input: {},
      attempt: 1,
      last_seq: 0,
      created_at: new Date().toISOString(),
      last_heard_at: new Date().toISOString(),
    });
    const raw = JSON.stringify({ job_id: J, path: PATH });
    const r = await cb.handleDownloadUrl(raw, new Headers(signedHeaders(deriveKeys(SECRET).sign, raw)));
    expect(r.status).toBe(200);
    expect(db.rows("transfer_log")).toEqual([expect.objectContaining({ media_file_id: F, bytes: 52_000_000, who: "worker", job_id: J })]);
  });

  it("signedDownloadUrl logs once with the given who and job", async () => {
    const url = await storage.signedDownloadUrl(PATH, 7200, { who: "worker", jobId: J });
    expect(url).toContain(PATH);
    expect(db.rows("transfer_log")).toEqual([expect.objectContaining({ media_file_id: F, bytes: 52_000_000, who: "worker", job_id: J })]);
  });

  it("counts an unknown file as zero bytes rather than failing", async () => {
    const url = await storage.signedDownloadUrl(`projects/${P}/final/x.mp4`, 60, { who: "browser" });
    expect(url).toBeTruthy();
    expect(db.rows("transfer_log")[0]).toMatchObject({ media_file_id: null, bytes: 0 });
  });
});
