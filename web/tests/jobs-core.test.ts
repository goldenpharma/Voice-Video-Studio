import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { isQuiet, isSilent, silentCode, jobFolder, modalCostUsd, pathInFolder, publicInput, toView, type JobRow } from "@/lib/jobs-core";
import { jobVerdict, serverVerdict, TEST_TEXT } from "@/lib/worker-test";
import { titleForPath } from "@/components/shell/nav";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));
vi.mock("@/lib/secrets", () => ({ getSecret: vi.fn(async () => null), secretStatus: vi.fn(async () => []) }));
const jobs = await import("@/lib/jobs");

const NOW = new Date("2026-12-09T10:00:00Z").getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function row(extra: Partial<JobRow> = {}): JobRow {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    project_id: null,
    type: "system.ping",
    title: "Testing the worker",
    compute: "cpu",
    status: "running",
    percent: 40,
    message: "Making voice — paragraph 3 of 12",
    input: { text: "hello", _spend: { amountInr: 5 }, _files: { a: "x" } },
    result: { secretish: 1 },
    error_code: null,
    error_what: null,
    error_try: null,
    attempt: 1,
    last_seq: 2,
    compute_seconds: null,
    step_no: null,
    ledger_id: null,
    created_by: null,
    created_at: ago(60_000),
    started_at: ago(60_000),
    last_heard_at: ago(5_000),
    finished_at: null,
    ...extra,
  };
}

describe("job rules", () => {
  it("quiet after 90 s with no news, silent (fails) after 10 minutes", () => {
    expect(isQuiet(row({ last_heard_at: ago(89_000) }), NOW)).toBe(false);
    expect(isQuiet(row({ last_heard_at: ago(90_000) }), NOW)).toBe(true);
    expect(isSilent(row({ last_heard_at: ago(9 * 60_000) }), NOW)).toBe(false);
    expect(isSilent(row({ last_heard_at: ago(10 * 60_000) }), NOW)).toBe(true);
    expect(isQuiet(row({ status: "done", last_heard_at: ago(3600_000) }), NOW)).toBe(false);
  });

  it("fails a job the worker never started after 6 minutes, and a started one after 10", () => {
    const waiting = (ms: number) => row({ status: "queued", started_at: null, last_heard_at: null, created_at: ago(ms) });
    expect(silentCode(waiting(5 * 60_000 + 59_000), NOW)).toBeNull();
    expect(silentCode(waiting(6 * 60_000), NOW)).toBe("worker_no_start");
    expect(silentCode(row({ last_heard_at: ago(7 * 60_000) }), NOW)).toBeNull();
    expect(silentCode(row({ last_heard_at: ago(10 * 60_000) }), NOW)).toBe("worker_quiet");
    expect(silentCode(row({ status: "failed", last_heard_at: null, started_at: null, created_at: ago(3600_000) }), NOW)).toBeNull();
  });

  it("job folder is the project folder, else the tool folder", () => {
    expect(jobFolder({ project_id: "p1" }, { tool: "system" })).toBe("projects/p1/");
    expect(jobFolder({ project_id: null }, { tool: "system" })).toBe("tools/system/");
    expect(pathInFolder("projects/p1/voiceover/a.mp3", "projects/p1/")).toBe(true);
    expect(pathInFolder("projects/p10/voiceover/a.mp3", "projects/p1/")).toBe(false);
    expect(pathInFolder("projects/p1/../p2/a.mp3", "projects/p1/")).toBe(false);
    expect(pathInFolder("projects/p1/", "projects/p1/")).toBe(false);
  });

  it("Modal cost: 8 cores + 16 GB on cpu, T4 on gpu", () => {
    expect(modalCostUsd("cpu", 100)).toBeCloseTo(100 * (8 * 0.0000131 + 16 * 0.00000222), 10);
    expect(modalCostUsd("gpu", 100)).toBeCloseTo(0.0164, 10);
    expect(modalCostUsd("cpu", -1)).toBe(0);
  });

  it("the worker never gets underscore fields; the browser never gets input", () => {
    expect(publicInput(row().input)).toEqual({ text: "hello" });
    const v = toView(row(), { member: "Sidfiy" }, NOW);
    expect(v).not.toHaveProperty("input");
    expect(v.result).toBeNull();
    expect(v.startedBy).toBe("Sidfiy");
    expect(toView(row({ status: "done" }), {}, NOW).result).toEqual({ secretish: 1 });
  });

  it("the Jobs page has its own title", () => {
    expect(titleForPath("/jobs")).toBe("Jobs");
  });
});

describe("a job silent for 10 minutes", () => {
  beforeEach(() => {
    db = new FakeDb();
  });
  it("is marked failed with plain words when it is next looked at", async () => {
    db.rows("jobs").push({ ...row(), last_heard_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    const v = await jobs.getJobView(row().id);
    expect(v).toMatchObject({ status: "failed", errorWhat: "The worker went quiet.", errorCode: "worker_quiet" });
    expect(db.rows("jobs")[0]).toMatchObject({ status: "failed", attempt: 1 });
  });
  it("says the worker could not start when it never reported at all (after 6 minutes)", async () => {
    const created = new Date(Date.now() - 7 * 60_000).toISOString();
    db.rows("jobs").push({ ...row(), status: "queued", started_at: null, last_heard_at: null, created_at: created });
    const v = await jobs.getJobView(row().id);
    expect(v).toMatchObject({ status: "failed", errorWhat: "The worker could not start - check Modal.", errorCode: "worker_no_start" });
    expect(db.rows("jobs")).toHaveLength(1);
  });
  it("is not retried automatically", async () => {
    db.rows("jobs").push({ ...row(), last_heard_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    await jobs.listJobViews("running");
    expect(db.rows("jobs")).toHaveLength(1);
    expect(db.rows("jobs")[0]!.status).toBe("failed");
  });
});

describe("Worker Test words", () => {
  const base = { status: "running" as const, percent: 0, errorCode: null, errorWhat: null, createdAt: ago(3000), finishedAt: null, message: "Starting…" };
  it("green with the answer time when the ping is done", () => {
    expect(jobVerdict({ ...base, status: "done", percent: 100, finishedAt: new Date(NOW - 900).toISOString() }, 3000)).toEqual({
      tone: "green",
      text: "Worker is working (answered in 2.1 s)",
      final: true,
    });
  });
  it("red: secret does not match / address not reachable", () => {
    expect(jobVerdict({ ...base, status: "failed", errorCode: "bad_signature" }, 1000).text).toBe("Secret does not match");
    expect(jobVerdict({ ...base, status: "failed", errorCode: "worker_unreachable" }, 1000).text).toBe("Address not reachable");
    expect(serverVerdict({ state: "unreachable" })).toMatchObject({ tone: "red", text: "Address not reachable" });
  });
  it("amber while waking up, red when the worker never calls back", () => {
    expect(serverVerdict({ state: "waking" })).toMatchObject({ tone: "amber", text: TEST_TEXT.waking, final: false });
    expect(jobVerdict(base, 13_000)).toMatchObject({ tone: "amber", text: TEST_TEXT.waking });
    expect(jobVerdict(base, 91_000)).toEqual({ tone: "red", text: TEST_TEXT.noCallback, final: true });
    expect(jobVerdict({ ...base, percent: 30 }, 91_000).final).toBe(false);
  });
  it("grey when nothing is saved", () => {
    expect(serverVerdict({ state: "not_connected" })).toMatchObject({ tone: "grey", text: "Not connected yet — add your key in Settings" });
  });
});

describe("Try again on a Claude job uses today's Settings (11/12/2026)", () => {
  const now = { model: "claude-sonnet-5-5", inPerMtok: 2, outPerMtok: 10, searchPer1000: 10, usdInrRate: 95 };
  it("swaps in the current model and prices and re-prices the money held", async () => {
    const { withCurrentClaude } = await import("@/lib/jobs-core");
    const input = {
      project_id: "p1",
      model: "claude-sonnet-4-5",
      prices: { in_per_mtok: 3, out_per_mtok: 15, search_per_1000: 10 },
      usd_inr_rate: 90,
      _spend: { meter: "claude", provider: "anthropic", action: "scene_plan", amountInr: 27, amountUsd: 0.3 },
    };
    const r = withCurrentClaude(input, now)!;
    expect(r.input.model).toBe("claude-sonnet-5-5");
    expect(r.input.prices).toEqual({ in_per_mtok: 2, out_per_mtok: 10, search_per_1000: 10 });
    expect(r.input.usd_inr_rate).toBe(95);
    expect(r.input.project_id).toBe("p1");
    expect(r.spend?.amountUsd).toBeCloseTo(0.2, 6);
    expect(r.spend?.amountInr).toBeCloseTo(19, 2);
  });
  it("leaves jobs that are not Claude jobs alone", async () => {
    const { withCurrentClaude } = await import("@/lib/jobs-core");
    expect(withCurrentClaude({ text: "hello", voice: "adam" }, now)).toBeNull();
  });
});
