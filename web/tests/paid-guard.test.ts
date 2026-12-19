import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FakeDb } from "./helpers/fake-db";
import { deriveKeys, signedHeaders } from "@/lib/worker-protocol";
import { JOB_TYPES } from "@/lib/job-types";
import { paidJobTypes, paidWithoutSpend, PAID_WITHOUT_SPEND_MESSAGE } from "@/lib/paid-jobs";
// @ts-expect-error plain ES module script without types
import { findViolations, paidTypes, checkRepo } from "../../scripts/check-paid-jobs.mjs";

/**
 * Phase 17 task 5 — the spending guard review (rule 4). Every paid job type in the codebase:
 * (a) cannot be started except through startJob with a `spend` block (startJob refuses; the build check fails),
 * (b) is refused at the cap before anything is sent,
 * (c) settles its reservation when done, and releases it when failed or stopped,
 * (d) shows its cost on the screen that starts it.
 */

const SECRET = "a".repeat(64);
let db: FakeDb;
let spentCap = { spent: 0, cap: 1000 };
const sent: string[] = [];

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95, audit_approved: false })) }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => (name === "worker_url" ? "https://worker.example" : name === "worker_shared_secret" ? SECRET : "k-123")),
  secretStatus: vi.fn(async () => []),
}));

const jobs = await import("@/lib/jobs");
const cb = await import("@/lib/worker-callbacks");

/** The review table: every paid job type, how it is paid, the input that makes it paid, and the screen that starts it. */
const REVIEW: { type: string; paid: "always" | "by_provider"; meter: "paid" | "claude"; input: Record<string, unknown>; screens: string[] }[] = [
  { type: "voice.generate", paid: "by_provider", meter: "paid", input: { provider: "elevenlabs" }, screens: ["components/voice/VoiceStudio.tsx"] },
  { type: "voice.redo_chunk", paid: "by_provider", meter: "paid", input: { provider: "sarvam" }, screens: ["components/voice/ParagraphList.tsx"] },
  { type: "voice.preview", paid: "by_provider", meter: "paid", input: { provider: "google_chirp" }, screens: ["components/voice/VoiceLibrary.tsx"] },
  { type: "edit.revoice", paid: "by_provider", meter: "paid", input: { provider: "elevenlabs" }, screens: ["components/text-edit/RevoiceDialog.tsx"] },
  { type: "music.generate", paid: "always", meter: "paid", input: {}, screens: ["components/build/SoundControls.tsx"] },
  { type: "ai.picture", paid: "always", meter: "paid", input: {}, screens: ["components/scenes/AiScenePanel.tsx"] },
  { type: "ai.clip", paid: "always", meter: "paid", input: {}, screens: ["components/scenes/AiScenePanel.tsx"] },
  { type: "llm.angles", paid: "always", meter: "claude", input: {}, screens: ["components/research/ResearchView.tsx"] },
  { type: "llm.titles", paid: "always", meter: "claude", input: {}, screens: ["components/research/ResearchView.tsx", "components/upload/TitlesSection.tsx"] },
  { type: "llm.script_part", paid: "always", meter: "claude", input: {}, screens: ["components/research/ResearchView.tsx"] },
  { type: "llm.auto_script", paid: "always", meter: "claude", input: {}, screens: ["components/auto/AutoNewForm.tsx"] },
  { type: "llm.rewrite_line", paid: "always", meter: "claude", input: {}, screens: ["components/research/ResearchView.tsx"] },
  { type: "llm.fact_list", paid: "always", meter: "claude", input: {}, screens: ["components/facts/FactCheckPanel.tsx"] },
  { type: "llm.fact_check", paid: "always", meter: "claude", input: {}, screens: ["components/facts/FactCheckPanel.tsx"] },
  { type: "llm.key_test", paid: "always", meter: "claude", input: {}, screens: ["app/(app)/settings/ResearchKeyTests.tsx"] },
  { type: "llm.scene_plan", paid: "always", meter: "claude", input: {}, screens: ["components/scenes/ScenesTab.tsx"] },
  { type: "llm.scene_redo", paid: "always", meter: "claude", input: {}, screens: ["components/editor/ScenePanel.tsx"] },
  { type: "llm.shorts_pick", paid: "always", meter: "claude", input: {}, screens: ["components/shorts/ShortsStudio.tsx"] },
  { type: "llm.description_bits", paid: "always", meter: "claude", input: {}, screens: ["components/upload/DescriptionSection.tsx"] },
];

const ACTOR = { id: "m1", name: "Sidfiy" };
const SPEND = (meter: "paid" | "claude") => ({ meter, provider: meter === "claude" ? "anthropic" : "runpod", action: "x", amountInr: 12 });

beforeEach(() => {
  db = new FakeDb();
  spentCap = { spent: 0, cap: 1000 };
  sent.length = 0;
  db.rpcHandlers.reserve_spend = (a) => {
    const amount = Number(a.p_amount_inr);
    if (spentCap.spent + amount > spentCap.cap) throw new Error("cap_reached");
    spentCap.spent += amount;
    const id = crypto.randomUUID();
    db.rows("cost_ledger").push({ id, meter: a.p_meter, provider: a.p_provider, action: a.p_action, amount_inr: amount, amount_usd: a.p_amount_usd ?? null, status: "reserved", created_at: new Date().toISOString() });
    return id;
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      sent.push(String(url));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
});

async function complete(jobId: string, status: "done" | "failed") {
  const raw = JSON.stringify({ job_id: jobId, seq: 5, status, result: {}, files: [], usage: { cost_inr: 9.5, cost_usd: 0.1 }, error_code: status === "failed" ? "bad_input" : null });
  return cb.handleComplete(raw, new Headers(signedHeaders(deriveKeys(SECRET).sign, raw)));
}

describe("the review table matches the codebase", () => {
  it("lists exactly the job types marked paid", () => {
    expect(paidJobTypes().sort((a, b) => a.type.localeCompare(b.type))).toEqual(REVIEW.map((r) => ({ type: r.type, paid: r.paid })).sort((a, b) => a.type.localeCompare(b.type)));
  });
  it("no paid job type can be started from the browser route", () => {
    for (const r of REVIEW) expect((JOB_TYPES as Record<string, { browserStartable: boolean }>)[r.type]!.browserStartable).toBe(false);
  });
  it("a free provider needs no spend; a paid provider does", () => {
    expect(paidWithoutSpend({ paid: "by_provider" }, { provider: "kokoro" }, null)).toBe(false);
    expect(paidWithoutSpend({ paid: "by_provider" }, { provider: "chatterbox" }, null)).toBe(false);
    expect(paidWithoutSpend({ paid: "by_provider" }, { provider: "sarvam" }, null)).toBe(true);
    expect(paidWithoutSpend({}, {}, null)).toBe(false);
  });
});

describe.each(REVIEW)("$type", (r) => {
  it("(a) refuses to start without a spend block — nothing is created or sent", async () => {
    const out = await jobs.startJob({ type: r.type, input: r.input, actor: ACTOR });
    expect(out).toEqual({ ok: false, reason: "failed", message: PAID_WITHOUT_SPEND_MESSAGE });
    expect(db.rows("jobs")).toHaveLength(0);
    expect(db.rows("cost_ledger")).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("(b) is refused at the cap before anything is sent", async () => {
    spentCap = { spent: 995, cap: 1000 };
    const out = await jobs.startJob({ type: r.type, input: r.input, spend: SPEND(r.meter), actor: ACTOR });
    expect(out).toMatchObject({ ok: false, reason: "cap_reached" });
    expect(db.rows("jobs")).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("(c) settles on done, releases on failed and on stop", async () => {
    const a = await jobs.startJob({ type: r.type, input: r.input, spend: SPEND(r.meter), actor: ACTOR });
    expect(a).toMatchObject({ ok: true, sent: true });
    const jobA = db.rows("jobs").at(-1)!;
    expect(db.rows("cost_ledger").find((l) => l.id === jobA.ledger_id)).toMatchObject({ status: "reserved", meter: r.meter });
    await complete(String(jobA.id), "done");
    expect(db.rows("cost_ledger").find((l) => l.id === jobA.ledger_id)).toMatchObject({ status: "final", amount_inr: 9.5 });

    const b = await jobs.startJob({ type: r.type, input: r.input, spend: SPEND(r.meter), actor: ACTOR });
    expect(b.ok).toBe(true);
    const jobB = db.rows("jobs").at(-1)!;
    db.rows("jobs").at(-1)!.attempt = 2; // the one automatic retry is used, so this failure is final
    await complete(String(jobB.id), "failed");
    expect(db.rows("cost_ledger").find((l) => l.id === jobB.ledger_id)!.status).not.toBe("reserved");

    const c = await jobs.startJob({ type: r.type, input: r.input, spend: SPEND(r.meter), actor: ACTOR });
    expect(c.ok).toBe(true);
    const jobC = db.rows("jobs").at(-1)!;
    expect((await jobs.cancelJob(String(jobC.id), ACTOR as never)).ok).toBe(true);
    expect(db.rows("cost_ledger").find((l) => l.id === jobC.ledger_id)).toMatchObject({ status: "released" });
  });

  it("(d) the screen that starts it shows the cost first", () => {
    for (const rel of r.screens) {
      const src = readFileSync(path.resolve(__dirname, "../src", rel), "utf8");
      expect(src, rel).toMatch(/CostTag|claudeCostLine|<Suggest\b|about \$\{formatINR|Costs under ₹|costLabel\(/);
    }
  });
});

describe("the build check (scripts/check-paid-jobs.mjs)", () => {
  const paid = paidTypes(readFileSync(path.resolve(__dirname, "../src/lib/job-types.ts"), "utf8"));
  it("reads the paid types from job-types.ts", () => {
    expect([...paid.keys()].sort()).toEqual(REVIEW.map((r) => r.type).sort());
  });
  it("fails a paid job started without spend, and passes it with spend", () => {
    const bad = `await startJob({ type: "ai.clip", projectId, input: { a: { b: 1 } }, actor });`;
    const good = `await startJob({\n  type: "ai.clip",\n  projectId,\n  spend: { meter: "paid", provider: "runpod", action: "runpod.video", amountInr: 5 },\n  actor,\n});`;
    const conditional = `startJob({ type: "voice.generate", input, spend: money.plan.paid ? money.spend : null, actor })`;
    const nested = `startJob({ type: "ai.picture", input: { spend: 1 }, actor })`;
    const free = `startJob({ type: "render.full", input, actor })`;
    const runtime = `startJob({ type: opts.type, input, actor })`;
    const choice = `startJob({ type: kind === "a" ? "render.sample" : "render.full", input, actor })`;
    expect(findViolations([{ rel: "x.ts", source: bad }], paid)).toEqual(['x.ts:1 starts the paid job "ai.clip" without a spend block']);
    expect(findViolations([{ rel: "x.ts", source: good + conditional + free + choice }], paid)).toEqual([]);
    expect(findViolations([{ rel: "x.ts", source: nested }], paid)).toHaveLength(1); // spend inside input does not count
    expect(findViolations([{ rel: "x.ts", source: runtime }], paid)).toHaveLength(1);
  });
  it("passes on the real codebase", () => {
    expect(checkRepo().problems).toEqual([]);
  });
});
