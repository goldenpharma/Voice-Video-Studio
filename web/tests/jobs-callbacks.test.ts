import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { deriveKeys, signedHeaders, unseal } from "@/lib/worker-protocol";

const SECRET = "a".repeat(64);
let db: FakeDb;
let saved: Record<string, string | null>;

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v), last4: null, savedAt: null }))),
}));

const cb = await import("@/lib/worker-callbacks");
const jobs = await import("@/lib/jobs");

const P = "11111111-1111-4111-8111-111111111111";
const J = "22222222-2222-4222-8222-222222222222";

function headersFor(raw: string, opts: { secret?: string; now?: number } = {}) {
  return new Headers(signedHeaders(deriveKeys(opts.secret ?? SECRET).sign, raw, opts.now));
}
function seedJob(extra: Record<string, unknown> = {}) {
  db.rows("jobs").push({
    id: J,
    project_id: null,
    type: "system.ping",
    title: "Testing the worker",
    compute: "cpu",
    status: "running",
    percent: 0,
    message: null,
    input: {},
    result: null,
    error_code: null,
    error_what: null,
    error_try: null,
    attempt: 1,
    last_seq: 0,
    compute_seconds: null,
    step_no: null,
    ledger_id: null,
    created_by: "m1",
    created_at: new Date().toISOString(),
    started_at: new Date().toISOString(),
    last_heard_at: new Date().toISOString(),
    finished_at: null,
    ...extra,
  });
}
const job = () => db.rows("jobs").find((j) => j.id === J)!;
async function call(fn: (raw: string, h: Headers) => Promise<{ status: number; body: Record<string, unknown> }>, body: unknown, opts?: { secret?: string; now?: number }) {
  const raw = JSON.stringify(body);
  return fn(raw, headersFor(raw, opts));
}

beforeEach(() => {
  db = new FakeDb();
  saved = { worker_url: "https://worker.example", worker_shared_secret: SECRET };
  let n = 0;
  db.rpcHandlers.reserve_spend = () => `00000000-0000-4000-8000-00000000000${++n}`;
  vi.unstubAllGlobals();
});

describe("worker callbacks refuse what they should", () => {
  it("refuses a wrong signature", async () => {
    seedJob();
    const r = await call(cb.handleProgress, { job_id: J, seq: 1, percent: 10, message: "x" }, { secret: "b".repeat(64) });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe("bad_signature");
    expect(job().percent).toBe(0);
  });

  it("refuses a missing signature and a tampered body", async () => {
    seedJob();
    const raw = JSON.stringify({ job_id: J, seq: 1, percent: 10 });
    expect((await cb.handleProgress(raw, new Headers())).status).toBe(401);
    const h = headersFor(raw);
    expect((await cb.handleProgress(raw.replace("10", "90"), h)).status).toBe(401);
  });

  it("refuses an old timestamp (more than 5 minutes)", async () => {
    seedJob();
    const r = await call(cb.handleProgress, { job_id: J, seq: 1, percent: 10 }, { now: Math.floor(Date.now() / 1000) - 400 });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe("old_timestamp");
  });

  it("answers 503 when the worker is not connected", async () => {
    saved = {};
    seedJob();
    expect((await call(cb.handleProgress, { job_id: J, seq: 1, percent: 10 })).status).toBe(503);
  });

  it("ignores a replayed or older seq", async () => {
    seedJob();
    expect((await call(cb.handleProgress, { job_id: J, seq: 2, percent: 40, message: "Making voice — paragraph 2 of 5" })).status).toBe(200);
    expect(job()).toMatchObject({ percent: 40, last_seq: 2, message: "Making voice — paragraph 2 of 5" });
    const again = await call(cb.handleProgress, { job_id: J, seq: 2, percent: 10, message: "old" });
    expect(again.body.ignored).toBe(true);
    const older = await call(cb.handleProgress, { job_id: J, seq: 1, percent: 5, message: "older" });
    expect(older.body.ignored).toBe(true);
    expect(job()).toMatchObject({ percent: 40, last_seq: 2 });
  });

  it("refuses an upload link for a finished job, and progress on it answers 409 so the worker stops", async () => {
    seedJob({ status: "done" });
    const r = await call(cb.handleUploadUrl, { job_id: J, kind: "test", ext: "txt", content_type: "text/plain", bytes: 1024 });
    expect(r.status).toBe(409);
    expect(db.storage.uploads).toHaveLength(0);
    expect((await call(cb.handleProgress, { job_id: J, seq: 5, percent: 50 })).status).toBe(409);
  });

  it("refuses an upload kind the job type does not allow, and files over 2 GB", async () => {
    seedJob();
    expect((await call(cb.handleUploadUrl, { job_id: J, kind: "final", ext: "mp4", content_type: "video/mp4", bytes: 10 })).status).toBe(403);
    expect((await call(cb.handleUploadUrl, { job_id: J, kind: "test", ext: "txt", content_type: "text/plain", bytes: 3 * 1024 ** 3 })).status).toBe(413);
  });

  it("hands out an upload link inside the job's folder", async () => {
    seedJob({ project_id: P });
    const r = await call(cb.handleUploadUrl, { job_id: J, kind: "test", ext: "txt", content_type: "text/plain", bytes: 1024 });
    expect(r.status).toBe(200);
    expect(String(r.body.path)).toMatch(new RegExp(`^projects/${P}/test/[0-9a-f-]{36}\\.txt$`));
    expect(String(r.body.upload_url)).toContain("upload/sign/studio-media");
  });

  it("refuses a download outside the job's folder", async () => {
    seedJob({ project_id: P });
    const other = "projects/33333333-3333-4333-8333-333333333333/voiceover/a.mp3";
    db.rows("media_files").push({ path: other, deleted_at: null, expires_at: null });
    for (const path of [other, "tools/voice/x.mp3", `projects/${P}/../x/a.mp3`, "golden-pharma/a.pdf"]) {
      const r = await call(cb.handleDownloadUrl, { job_id: J, path });
      expect(r.status, path).toBe(403);
    }
  });

  it("gives a 2-hour link for a file in the job's folder, and refuses a deleted one", async () => {
    seedJob({ project_id: P });
    const mine = `projects/${P}/voiceover/a.mp3`;
    db.rows("media_files").push({ path: mine, deleted_at: null, expires_at: new Date(Date.now() + 3600_000).toISOString() });
    const ok = await call(cb.handleDownloadUrl, { job_id: J, path: mine });
    expect(ok.status).toBe(200);
    expect(ok.body.url).toBe(`https://signed/${mine}`);
    db.rows("media_files")[0]!.deleted_at = new Date().toISOString();
    expect((await call(cb.handleDownloadUrl, { job_id: J, path: mine })).status).toBe(404);
  });

  it("completes: registers files, writes the Modal meter row and marks the job Done", async () => {
    seedJob();
    const path = "tools/system/44444444-4444-4444-8444-444444444444.txt";
    const r = await call(cb.handleComplete, {
      job_id: J,
      seq: 3,
      status: "done",
      result: { hello: "world" },
      files: [{ path, kind: "test", bytes: 1024, content_type: "text/plain" }],
      usage: { compute_seconds: 2, compute: "cpu" },
    });
    expect(r.status).toBe(200);
    expect(job()).toMatchObject({ status: "done", percent: 100, last_seq: 3, compute_seconds: 2 });
    const file = db.rows("media_files").find((f) => f.path === path)!;
    expect(file).toMatchObject({ kind: "test", retention: "working" });
    expect(new Date(String(file.expires_at)).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
    const reserve = db.rpcCalls.find((c) => c.fn === "reserve_spend")!;
    expect(reserve.args).toMatchObject({ p_meter: "modal", p_provider: "modal", p_action: "system.ping" });
    // 2 s × (8 cores × $0.0000131 + 16 GB × $0.00000222) × ₹95
    expect(Number(reserve.args!.p_amount_inr)).toBeCloseTo(0.03, 2);
    // A second, replayed completion changes nothing.
    const again = await call(cb.handleComplete, { job_id: J, seq: 4, status: "failed", error_code: "network" });
    expect(again.body.ignored).toBe(true);
    expect(job().status).toBe("done");
  });

  it("fails the job when the worker reports a file outside its folder", async () => {
    seedJob();
    const r = await call(cb.handleComplete, {
      job_id: J,
      seq: 1,
      status: "done",
      files: [{ path: "projects/33333333-3333-4333-8333-333333333333/final/x.mp4", kind: "test" }],
    });
    expect(r.status).toBe(200);
    expect(job()).toMatchObject({ status: "failed", error_code: "bad_result" });
    expect(db.rows("media_files")).toHaveLength(0);
  });

  it("a photo download failure shows the real reason the worker gave (fix 21)", async () => {
    seedJob({ type: "asset.ingest" });
    await call(cb.handleComplete, { job_id: J, seq: 1, status: "failed", error_code: "download_failed", error_detail: "Wikimedia answered 429 - too many requests" });
    expect(job()).toMatchObject({ status: "failed", error_code: "download_failed", error_what: "Could not download this photo: Wikimedia answered 429 - too many requests." });
  });

  it("a scene plan Claude could not finish says why and where (fix 23)", async () => {
    seedJob({ type: "llm.scene_plan", attempt: 2 });
    await call(cb.handleComplete, { job_id: J, seq: 1, status: "failed", error_code: "bad_answer", error_detail: "Chapter 2 of 10: Claude's answer was cut off at the 5,700-token limit" });
    expect(job()).toMatchObject({
      status: "failed",
      error_code: "bad_answer",
      error_what: "Claude could not finish the plan: Chapter 2 of 10: Claude's answer was cut off at the 5,700-token limit.",
    });
  });

  it("other codes never show the worker's detail", () => {
    const base = { what: "Could not draw the picture.", try: "Try again." };
    expect(jobs.withDetail(base, "render_failed", "KeyError")).toEqual(base);
    expect(jobs.withDetail(base, "download_failed", "  ")).toEqual(base);
  });
});

describe("startJob", () => {
  it("says Not connected when the worker settings are missing, and stores nothing", async () => {
    saved = {};
    const r = await jobs.startJob({ type: "system.ping", actor: { id: "m1", name: "Sidfiy" } });
    expect(r).toEqual({ ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" });
    expect(db.rows("jobs")).toHaveLength(0);
  });

  it("sends a signed request with keys sealed for this job only, and never stores the keys", async () => {
    saved.elevenlabs_api_key = "sk-test-not-real-0000";
    const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response(JSON.stringify({ accepted: true }), { status: 202 });
    }));
    const r = await jobs.startJob({
      type: "system.ping",
      title: "Ping",
      input: { note: "hi", _spend: "ignored" },
      keys: ["elevenlabs_api_key"],
      actor: { id: "m1", name: "Sidfiy" },
    });
    expect(r).toMatchObject({ ok: true, sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://worker.example/jobs");
    const body = JSON.parse(sent[0]!.body);
    expect(body).toMatchObject({ type: "system.ping", compute: "cpu", input: { note: "hi" } });
    expect(body.input._keys).toBeUndefined();
    expect(body.callback_base).toMatch(/\/api\/worker$/);
    expect(unseal(deriveKeys(SECRET).seal, body.job_id, body.sealed_keys)).toEqual({ elevenlabs_api_key: "sk-test-not-real-0000" });
    expect(sent[0]!.headers["X-Studio-Signature"]).toMatch(/^[0-9a-f]{64}$/);
    const stored = JSON.stringify(db.rows("jobs")[0]);
    expect(stored).not.toContain("sk-test-not-real");
    expect(db.rows("jobs")[0]).toMatchObject({ status: "running", created_by: "m1" });
  });

  it("marks the job failed with plain words when the worker does not answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));
    const r = await jobs.startJob({ type: "system.ping", actor: null });
    expect(r).toMatchObject({ ok: true, sent: false });
    expect(db.rows("jobs")[0]).toMatchObject({ status: "failed", error_code: "worker_unreachable", error_what: "The worker did not answer." });
  });

  it("says the secret does not match when the worker refuses the signature", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await jobs.startJob({ type: "system.ping", actor: null });
    expect(db.rows("jobs")[0]).toMatchObject({ status: "failed", error_code: "bad_signature" });
  });

  it("stops a paid job before it is sent when the monthly limit would be crossed", async () => {
    (db as unknown as { rpc: (fn: string) => Promise<unknown> }).rpc = async (fn: string) =>
      fn === "reserve_spend" ? { data: null, error: { message: "cap_reached" } } : { data: null, error: null };
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await jobs.startJob({ type: "system.ping", spend: { meter: "paid", provider: "elevenlabs", action: "voice", amountInr: 500 }, actor: null });
    expect(r).toMatchObject({ ok: false, reason: "cap_reached" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(db.rows("jobs")).toHaveLength(0);
  });

  it("stops a running job and tells the worker", async () => {
    seedJob();
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    expect(await jobs.cancelJob(J, { id: "m1", name: "Sidfiy" })).toEqual({ ok: true, message: "Stopped." });
    expect(job()).toMatchObject({ status: "cancelled", message: "Stopped" });
    expect(fetchSpy).toHaveBeenCalledWith("https://worker.example/jobs/" + J + "/cancel", expect.anything());
    expect((await jobs.cancelJob(J, null)).ok).toBe(false);
  });
});

/**
 * Code review 24/12/2026, finding 2: a report is read, checked and then saved. These tests change the job between
 * the read and the save (as a second message landing in that gap would) and check the late save changes nothing.
 */
describe("a late message cannot bring a finished job back", () => {
  /** Runs `change` just before the n-th time the jobs table is touched (1 = the read, 2 = the save). */
  function changeBeforeJobsCall(n: number, change: () => void) {
    const from = db.from.bind(db);
    let calls = 0;
    db.from = ((table: string) => {
      if (table === "jobs" && ++calls === n) change();
      return from(table);
    }) as typeof db.from;
  }

  it("progress that lands after Done leaves the job Done and tells the worker to stop", async () => {
    seedJob({ last_seq: 3 });
    changeBeforeJobsCall(2, () => Object.assign(job(), { status: "done", percent: 100, last_seq: 9 }));
    const r = await call(cb.handleProgress, { job_id: J, seq: 4, percent: 50, message: "late" });
    expect(r.status).toBe(409);
    expect(job()).toMatchObject({ status: "done", percent: 100, last_seq: 9 });
  });

  it("progress that lands after Stop leaves the job stopped", async () => {
    seedJob();
    changeBeforeJobsCall(2, () => Object.assign(job(), { status: "cancelled", message: "Stopped" }));
    const r = await call(cb.handleProgress, { job_id: J, seq: 1, percent: 50, message: "late" });
    expect(r.status).toBe(409);
    expect(job()).toMatchObject({ status: "cancelled", message: "Stopped", percent: 0 });
  });

  it("an older progress report that loses the race to a newer one is ignored", async () => {
    seedJob({ last_seq: 3, percent: 30 });
    changeBeforeJobsCall(2, () => Object.assign(job(), { last_seq: 6, percent: 60 }));
    const r = await call(cb.handleProgress, { job_id: J, seq: 4, percent: 40 });
    expect(r.body).toMatchObject({ ok: true, ignored: true });
    expect(job()).toMatchObject({ status: "running", last_seq: 6, percent: 60 });
  });

  it("a second copy of Done does not run the after-job steps again", async () => {
    seedJob();
    changeBeforeJobsCall(2, () => Object.assign(job(), { status: "done", last_seq: 5, result: { first: true } }));
    const r = await call(cb.handleComplete, { job_id: J, seq: 5, status: "done", result: { second: true }, usage: { compute_seconds: 12 } });
    expect(r.body).toMatchObject({ ok: true, ignored: true });
    expect(job().result).toEqual({ first: true });
    // No Modal meter row from the copy.
    expect(db.rpcCalls.filter((c) => c.fn === "reserve_spend")).toHaveLength(0);
  });

  it("Done that lands after Stop leaves the job stopped", async () => {
    seedJob();
    changeBeforeJobsCall(2, () => Object.assign(job(), { status: "cancelled", message: "Stopped" }));
    const r = await call(cb.handleComplete, { job_id: J, seq: 2, status: "done", result: {} });
    expect(r.body).toMatchObject({ ok: true, ignored: true });
    expect(job()).toMatchObject({ status: "cancelled", message: "Stopped" });
  });

  it("a failure that lands after Done leaves the job Done", async () => {
    seedJob();
    Object.assign(job(), { status: "done" });
    const stale = { ...job(), status: "running" } as unknown as Parameters<typeof jobs.handleFailure>[0];
    expect(await jobs.handleFailure(stale, "job_error")).toBe("failed");
    expect(job()).toMatchObject({ status: "done", error_code: null });
  });

  it("Stop on a job that just finished says so and leaves it Done", async () => {
    seedJob();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    changeBeforeJobsCall(2, () => Object.assign(job(), { status: "done" }));
    const r = await jobs.cancelJob(J, null);
    expect(r.ok).toBe(false);
    expect(job().status).toBe("done");
  });

  it("a fast job that reported before the send returned is not put back to Starting", async () => {
    seedJob({ status: "queued", started_at: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        Object.assign(job(), { status: "done", percent: 100, message: "Done" });
        return new Response("{}", { status: 202 });
      }),
    );
    const sent = await jobs.sendJob(job() as unknown as Parameters<typeof jobs.sendJob>[0]);
    expect(sent.ok).toBe(true);
    expect(job()).toMatchObject({ status: "done", message: "Done" });
  });
});
