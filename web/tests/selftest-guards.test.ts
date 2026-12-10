import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";

// Phase 17: pretend mode is only for test videos; test videos are never scheduled or uploaded; the system checks.

let db: FakeDb;
const saved: Record<string, string | null> = {};
const sent: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v), last4: null, savedAt: null }))),
}));
vi.mock("@/lib/worker-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/worker-client")>()),
  postSigned: vi.fn(async (_url: string, _secret: string, body: Record<string, unknown>) => {
    sent.push(body);
    return { ok: true, status: 202 };
  }),
}));

const { startJob } = await import("@/lib/jobs");
const { inPretend } = await import("@/lib/selftest/pretend");
const uploads = await import("@/lib/uploads");
const { runSystemChecks } = await import("@/lib/selftest/checks");
const { freshRows, summaryOf } = await import("@/lib/selftest/core");
const { toRunView } = await import("@/lib/selftest/view");

const OWNER = { id: "11111111-1111-4111-8111-111111111111", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const TEST_P = "22222222-2222-4222-8222-222222222222";
const REAL_P = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  db = new FakeDb();
  sent.length = 0;
  for (const k of Object.keys(saved)) delete saved[k];
  saved.worker_url = "https://worker.test";
  saved.worker_shared_secret = "s".repeat(64);
  saved.anthropic_api_key = "sk-ant-secret-value-123456";
  db.rows("projects").push({ id: TEST_P, channel_id: "c1", title: "TEST — clock", is_test: true, archived_at: null, script_text: "" }, { id: REAL_P, channel_id: "c1", title: "Real", is_test: false, archived_at: null, script_text: "" });
  db.rows("channels").push({ id: "c1", slug: "handset-graveyard", name: "Handset Graveyard", language: "en-US", min_length_seconds: 480 });
  db.rpcHandlers.reserve_spend = () => "ledger-1";
});

const SPEND = { meter: "paid" as const, provider: "runpod", action: "runpod.image", amountInr: 0.5, amountUsd: 0.005 };

describe("pretend mode", () => {
  it("a test video's paid job goes out with pretend on, no key and no money reserved", async () => {
    const r = await inPretend({ projectId: TEST_P }, () => startJob({ type: "ai.picture", projectId: TEST_P, input: { items: [] }, keys: ["runpod_api_key"], spend: SPEND, actor: null }));
    expect(r.ok).toBe(true);
    expect(db.rpcCalls.filter((c) => c.fn === "reserve_spend")).toEqual([]);
    const job = db.rows("jobs")[0]!;
    expect(job.ledger_id).toBeNull();
    expect((job.input as Record<string, unknown>).pretend).toBe(true);
    expect((job.input as Record<string, unknown>)._keys).toEqual([]);
    expect(JSON.stringify(sent)).not.toContain("sk-ant");
  });

  it("is refused for a real video even inside the scope, and has no effect on other projects", async () => {
    const r = await inPretend({ projectId: REAL_P }, () => startJob({ type: "ai.picture", projectId: REAL_P, input: { items: [] }, spend: SPEND, actor: null }));
    expect(r).toEqual({ ok: false, reason: "failed", message: "Pretend services are only for test videos." });
    // A different project inside a test's scope is a normal job: money reserved as usual.
    const other = await inPretend({ projectId: TEST_P }, () => startJob({ type: "ai.picture", projectId: REAL_P, input: { items: [] }, spend: SPEND, actor: null }));
    expect(other.ok).toBe(true);
    expect(db.rpcCalls.filter((c) => c.fn === "reserve_spend")).toHaveLength(1);
    expect((db.rows("jobs")[0]!.input as Record<string, unknown>).pretend).toBeUndefined();
  });

  it("outside pretend mode a paid job without its cost is still refused (rule 4)", async () => {
    const r = await startJob({ type: "ai.picture", projectId: TEST_P, input: { items: [] }, spend: null, actor: null });
    expect(r.ok).toBe(false);
  });
});

describe("test videos are never scheduled or uploaded", () => {
  it("the real STOP 3 and marking as scheduled refuse a test video", async () => {
    const a = await uploads.approveSchedule(OWNER as never, TEST_P, "2026-12-20T18:30:00.000Z");
    expect(a).toEqual({ ok: false, error: uploads.TEST_NEVER_UPLOADED });
    const m = await uploads.markScheduled(OWNER as never, TEST_P, "https://youtu.be/abcdefghijk");
    expect(m).toEqual({ ok: false, error: uploads.TEST_NEVER_UPLOADED });
    expect(db.rows("uploads")).toEqual([]);
  });

  it("the test hand-off approval is owner only and only for test videos", async () => {
    expect((await uploads.approveTestHandoff({ ...OWNER, role: "editor" } as never, TEST_P)).ok).toBe(false);
    expect(await uploads.approveTestHandoff(OWNER as never, REAL_P)).toEqual({ ok: false, error: "That test video is not here." });
  });
});

describe("system checks", () => {
  function seedChecks(now: Date) {
    db.rows("settings").push({ key: "budget_cap_inr", value: 1000 });
    db.rows("audit_log").push({ action: "cleanup.run", created_at: new Date(now.getTime() - 30 * 60_000).toISOString() });
    db.rpcHandlers.month_spend = () => 312;
    db.rpcHandlers.reserve_spend = (args) => {
      if (Number(args.p_amount_inr) + 312 > 1000) throw new Error("cap_reached");
      return "should-not-happen";
    };
  }

  it("all green on a healthy studio; the budget dry run asks for ₹1 more than is left and writes nothing", async () => {
    const now = new Date("2026-12-10T10:00:00Z");
    seedChecks(now);
    const list = await runSystemChecks({ now, fetchImpl: (async () => new Response("ok")) as never, pageData: "<html>no keys</html>" });
    const by = Object.fromEntries(list.map((c) => [c.key, c]));
    expect(by.worker!.tone).toBe("pass");
    expect(by.bucket!.tone).toBe("pass");
    expect(by.cleanup!.tone).toBe("pass");
    expect(by.old_files!.tone).toBe("pass");
    expect(by.budget!.tone).toBe("pass");
    expect(by.budget!.line).toContain("₹689");
    expect(db.rpcCalls.find((c) => c.fn === "reserve_spend")!.args).toMatchObject({ p_meter: "paid", p_amount_inr: 689 });
    expect(db.rows("cost_ledger")).toEqual([]);
    expect(by.audit!.tone).toBe("pass");
    expect(by.keys_hidden!.tone).toBe("pass");
    expect(by.keys!.line).toContain("Claude");
    expect(by.tamil!.line).toBe("Not connected yet — add your key in Settings.");
    expect(JSON.stringify(list)).not.toContain("sk-ant-secret-value");
  });

  it("flags a stale cleanup, overdue files, a worker that does not answer, a budget that lets money through and a key in the page", async () => {
    const now = new Date("2026-12-10T10:00:00Z");
    seedChecks(now);
    db.rows("audit_log")[0]!.created_at = new Date(now.getTime() - 5 * 3600_000).toISOString();
    db.rows("media_files").push({ id: "f1", deleted_at: null, expires_at: new Date(now.getTime() - 3 * 3600_000).toISOString() });
    db.rpcHandlers.reserve_spend = () => "leaked-row";
    db.rows("cost_ledger").push({ id: "leaked-row", status: "reserved" });
    const list = await runSystemChecks({ now, fetchImpl: (async () => { throw new Error("down"); }) as never, pageData: "token sk-ant-secret-value-123456" });
    const by = Object.fromEntries(list.map((c) => [c.key, c]));
    expect(by.worker!.tone).toBe("fail");
    expect(by.cleanup!.tone).toBe("fail");
    expect(by.old_files!.tone).toBe("fail");
    expect(by.budget!.tone).toBe("fail");
    expect(db.rows("cost_ledger")[0]!.status).toBe("released");
    expect(by.keys_hidden!.tone).toBe("fail");
  });
});

describe("result rows", () => {
  it("13 rows, 12 and 13 marked as skipped for tests; summary lines", () => {
    const rows = freshRows();
    expect(rows).toHaveLength(13);
    expect(rows[11]!.line).toBe("Skipped for test videos");
    expect(summaryOf({ status: "running", steps: rows })).toBe("Running — step 1 of 13: Fact check");
    const failed = rows.map((r) => (r.no === 6 ? { ...r, state: "failed" as const } : r));
    expect(summaryOf({ status: "failed", steps: failed })).toBe("Failed at step 6 — Full video");
    const view = toRunView({ id: "r", look: "maps", mode: "pretend", project_id: null, steps: rows, cursor: { stage: "stop3", autoApprove: false }, status: "running", cost_inr: 0, claude_cost_usd: 0, started_by: null, started_at: "", finished_at: null });
    expect(view.waitingForPack).toBe(true);
    expect(view).not.toHaveProperty("cursor");
  });
});
