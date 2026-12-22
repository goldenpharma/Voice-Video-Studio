import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";
import { deriveKeys, signedHeaders } from "@/lib/worker-protocol";
import { FAILURE_TEXT, RETRYABLE_CODES, failureText, isRetryable } from "@/lib/job-errors";

const SECRET = "a".repeat(64);
let db: FakeDb;
let fetchSpy: ReturnType<typeof vi.fn>;

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95 })) }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => ({ worker_url: "https://worker.example", worker_shared_secret: SECRET })[name] ?? null),
  secretStatus: vi.fn(async () => []),
}));

const cb = await import("@/lib/worker-callbacks");
const jobs = await import("@/lib/jobs");

const P = "11111111-1111-4111-8111-111111111111";

function seedProject() {
  db.rows("projects").push({ id: P, title: "Dead Phone Carriers", planned_publish_at: null, status: "draft", current_step: 1 });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s });
}
const step = (no: number) => db.rows("project_steps").find((s) => s.step_no === no)!;
const theJob = () => db.rows("jobs")[0]!;

async function complete(body: Record<string, unknown>) {
  const raw = JSON.stringify({ job_id: theJob().id, ...body });
  return cb.handleComplete(raw, new Headers(signedHeaders(deriveKeys(SECRET).sign, raw)));
}

beforeEach(() => {
  db = new FakeDb();
  let n = 0;
  db.rpcHandlers.reserve_spend = () => `00000000-0000-4000-8000-0000000000${String(++n).padStart(2, "0")}`;
  fetchSpy = vi.fn(async () => new Response('{"accepted":true}', { status: 202 }));
  vi.stubGlobal("fetch", fetchSpy);
  seedProject();
});

describe("retry once, then stop (conventions C7)", () => {
  it("a retryable failure is sent again once; the second failure stops with what failed and what to try", async () => {
    await jobs.startJob({ type: "system.ping", projectId: P, stepNo: 1, title: "Checking facts", actor: { id: "m1", name: "Sidfiy" } });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(step(1).state).toBe("running");

    await complete({ seq: 2, status: "failed", error_code: "provider_5xx", usage: { compute_seconds: 3 } });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(theJob()).toMatchObject({ attempt: 2, status: "running", last_seq: 0 });
    expect(step(1)).toMatchObject({ state: "running", fail_count: 1 });

    await complete({ seq: 2, status: "failed", error_code: "provider_5xx" });
    expect(fetchSpy).toHaveBeenCalledTimes(2); // no third try
    expect(theJob()).toMatchObject({
      status: "failed",
      attempt: 2,
      error_what: "An outside service was having trouble.",
      error_try: "Try again in a few minutes.",
    });
    expect(step(1)).toMatchObject({ state: "failed", fail_count: 2, fail_what: "An outside service was having trouble." });
    expect(db.rows("projects")[0]!.status).toBe("needs_attention");
  });

  it("an error that cannot be retried stops at once, and the step shows Failed", async () => {
    await jobs.startJob({ type: "system.ping", projectId: P, stepNo: 1, actor: null });
    await complete({ seq: 1, status: "failed", error_code: "bad_signature" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(theJob()).toMatchObject({ status: "failed", attempt: 1, error_what: "The worker and the app do not share the same secret." });
    expect(step(1)).toMatchObject({ state: "failed", fail_what: "The worker and the app do not share the same secret." });
  });

  it("if the second send itself fails, the job stops with 'The worker did not answer.'", async () => {
    await jobs.startJob({ type: "system.ping", actor: null });
    fetchSpy.mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });
    await complete({ seq: 1, status: "failed", error_code: "network" });
    expect(theJob()).toMatchObject({ status: "failed", attempt: 2, error_code: "worker_unreachable", error_what: "The worker did not answer." });
  });

  it("gives back reserved money on the final failure, and keeps it reserved during the one retry", async () => {
    await jobs.startJob({ type: "system.ping", spend: { meter: "paid", provider: "elevenlabs", action: "voice", amountInr: 12 }, actor: null });
    const ledgerId = String(theJob().ledger_id);
    db.rows("cost_ledger").push({ id: ledgerId, status: "reserved", amount_inr: 12 });
    await complete({ seq: 1, status: "failed", error_code: "worker_timeout" });
    expect(db.rows("cost_ledger").find((r) => r.id === ledgerId)!.status).toBe("reserved");
    await complete({ seq: 1, status: "failed", error_code: "worker_timeout" });
    expect(db.rows("cost_ledger").find((r) => r.id === ledgerId)!.status).toBe("released");
  });

  it("settles what a failed Claude attempt really spent, and reserves again before the one retry", async () => {
    await jobs.startJob({ type: "system.ping", spend: { meter: "claude", provider: "anthropic", action: "llm.fact_check", amountInr: 40, amountUsd: 0.42 }, actor: null });
    const first = String(theJob().ledger_id);
    db.rows("cost_ledger").push({ id: first, status: "reserved", amount_inr: 40 });
    await complete({ seq: 1, status: "failed", error_code: "provider_5xx", usage: { compute_seconds: 2, cost_usd: 0.1, cost_inr: 9.5, units: 3000, unit_label: "tokens" } });
    expect(db.rows("cost_ledger").find((r) => r.id === first)).toMatchObject({ status: "final", amount_inr: 9.5, amount_usd: 0.1, units: 3000 });
    const second = String(theJob().ledger_id);
    expect(second).not.toBe(first);
    expect(theJob()).toMatchObject({ attempt: 2, status: "running" });
    db.rows("cost_ledger").push({ id: second, status: "reserved", amount_inr: 40 });
    // The retry also fails after spending: settled, not released.
    await complete({ seq: 1, status: "failed", error_code: "provider_5xx", usage: { cost_usd: 0.05 } });
    expect(db.rows("cost_ledger").find((r) => r.id === second)).toMatchObject({ status: "final", amount_inr: 4.75, amount_usd: 0.05 });
    expect(theJob()).toMatchObject({ status: "failed" });
  });

  it("refuses the automatic retry with the cap message when reserving again would cross the cap", async () => {
    await jobs.startJob({ type: "system.ping", spend: { meter: "claude", provider: "anthropic", action: "llm.angles", amountInr: 40 }, actor: null });
    const first = String(theJob().ledger_id);
    db.rows("cost_ledger").push({ id: first, status: "reserved", amount_inr: 40 });
    db.rpcHandlers.reserve_spend = () => {
      throw new Error("cap_reached");
    };
    await complete({ seq: 1, status: "failed", error_code: "provider_5xx", usage: { cost_usd: 0.2 } });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(db.rows("cost_ledger").find((r) => r.id === first)).toMatchObject({ status: "final", amount_inr: 19 });
    expect(theJob()).toMatchObject({ status: "failed", error_code: "cap_reached", ledger_id: null, error_what: "Trying again would go over your monthly limit, so it was stopped." });
  });

  it("a failure with no money spent still gives the reservation back", async () => {
    await jobs.startJob({ type: "system.ping", spend: { meter: "claude", provider: "anthropic", action: "llm.titles", amountInr: 5 }, actor: null });
    const first = String(theJob().ledger_id);
    db.rows("cost_ledger").push({ id: first, status: "reserved", amount_inr: 5 });
    await complete({ seq: 1, status: "failed", error_code: "bad_answer", usage: { cost_usd: 0 } });
    expect(db.rows("cost_ledger").find((r) => r.id === first)!.status).toBe("released");
  });

  it("settles reserved money when the job is done", async () => {
    await jobs.startJob({ type: "system.ping", spend: { meter: "paid", provider: "elevenlabs", action: "voice", amountInr: 12 }, actor: null });
    const ledgerId = String(theJob().ledger_id);
    db.rows("cost_ledger").push({ id: ledgerId, status: "reserved", amount_inr: 12, amount_usd: null });
    await complete({ seq: 1, status: "done", usage: { compute_seconds: 1, cost_inr: 9.5 } });
    expect(db.rows("cost_ledger").find((r) => r.id === ledgerId)).toMatchObject({ status: "final", amount_inr: 9.5 });
  });

  it("Try again (by hand) starts a fresh job and puts the step back to Working", async () => {
    await jobs.startJob({ type: "system.ping", projectId: P, stepNo: 1, input: { note: "x" }, actor: null });
    await complete({ seq: 1, status: "failed", error_code: "bad_signature" });
    expect(step(1).state).toBe("failed");
    const r = await jobs.retryJob(String(theJob().id), { id: "m1", name: "Sidfiy" });
    expect(r).toMatchObject({ ok: true, sent: true });
    expect(db.rows("jobs")).toHaveLength(2);
    expect(db.rows("jobs")[1]).toMatchObject({ attempt: 1, status: "running", input: { note: "x" }, step_no: 1 });
    expect(step(1).state).toBe("running");
    expect((await jobs.retryJob(String(db.rows("jobs")[1]!.id), null)).ok).toBe(false);
  });
});

describe("failure text table", () => {
  it("has the plan's rows word for word", () => {
    expect(FAILURE_TEXT.worker_unreachable).toEqual({
      what: "The worker did not answer.",
      try: "Try again in a minute. If it keeps failing, open Settings and press Test on the Worker card.",
    });
    expect(FAILURE_TEXT.worker_timeout).toEqual({ what: "The job took too long and was stopped.", try: "Try a shorter piece, or try again." });
    expect(FAILURE_TEXT.bad_signature).toEqual({
      what: "The worker and the app do not share the same secret.",
      try: "Ask the owner to paste the worker secret again in Settings.",
    });
  });
  it("retries only worker_timeout, worker_stuck, network and provider_5xx", () => {
    expect([...RETRYABLE_CODES]).toEqual(["worker_timeout", "worker_stuck", "network", "provider_5xx"]);
    expect(isRetryable("bad_signature")).toBe(false);
    expect(isRetryable(null)).toBe(false);
  });
  it("falls back to plain generic words for unknown codes", () => {
    expect(failureText("system.ping", "weird_code").what).toBe("The job did not finish.");
    for (const t of Object.values(FAILURE_TEXT)) {
      expect(t.what).not.toMatch(/[{}_]|\.ts|json/i);
      expect(t.try).not.toMatch(/[{}_]|\.ts|json/i);
    }
  });
});
