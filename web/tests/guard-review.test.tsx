// @vitest-environment node
/**
 * Phase 17 guard review (rule 4, conventions C8). One row per paid job type in the code base. For each:
 *  (a) it cannot be started except through startJob with a `spend` block (static check over web/src, and startJob
 *      refuses it at run time);
 *  (b) it is refused at the cap, before anything is stored or sent;
 *  (c) its reservation is settled when it is done, and given back when it fails or is stopped;
 *  (d) the screen that starts it shows its cost first (a cost tag or the Claude cost line).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { FakeDb } from "./helpers/fake-db";
import { deriveKeys, signedHeaders } from "@/lib/worker-protocol";
import { JOB_TYPES, PAID_JOB_TYPES, needsSpend, type JobType } from "@/lib/job-types";
import { CostTag } from "@/components/ui/CostTag";
import { claudeCostLine } from "@/lib/claude-core";
// @ts-expect-error — plain ES module shared with the CI script
import { findPaidJobViolations, paidTypesFrom, sourceFiles } from "../../scripts/lib/paid-jobs.mjs";

const SECRET = "a".repeat(64);
let db: FakeDb;
let saved: Record<string, string>;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, usd_inr_rate: 95, audit_approved: false })) }));
vi.mock("@/lib/secrets", () => ({ getSecret: vi.fn(async (n: string) => saved[n] ?? null), secretStatus: vi.fn(async () => []) }));

const jobs = await import("@/lib/jobs");
const cb = await import("@/lib/worker-callbacks");

const WEB = path.resolve(__dirname, "..");
const ROOT = path.resolve(WEB, "..");
const ACTOR = { id: "m1", name: "Sidfiy" };

/** The paid job types and the screen that starts each one (it must show the cost before it runs). */
const TABLE: { type: JobType; meter: "paid" | "claude"; screen: string }[] = [
  { type: "voice.generate", meter: "paid", screen: "components/voice/VoiceStudio.tsx" },
  { type: "voice.redo_chunk", meter: "paid", screen: "components/voice/VoiceStudio.tsx" },
  { type: "voice.preview", meter: "paid", screen: "components/voice/VoiceLibrary.tsx" },
  { type: "edit.revoice", meter: "paid", screen: "components/text-edit/RevoiceDialog.tsx" },
  { type: "music.generate", meter: "paid", screen: "components/build/SoundControls.tsx" },
  { type: "ai.picture", meter: "paid", screen: "components/scenes/AiScenePanel.tsx" },
  { type: "ai.clip", meter: "paid", screen: "components/scenes/AiScenePanel.tsx" },
  { type: "llm.angles", meter: "claude", screen: "components/research/ResearchView.tsx" },
  { type: "llm.titles", meter: "claude", screen: "components/upload/Suggest.tsx" },
  { type: "llm.script_part", meter: "claude", screen: "components/research/ResearchView.tsx" },
  { type: "llm.rewrite_line", meter: "claude", screen: "components/research/ResearchView.tsx" },
  { type: "llm.fact_list", meter: "claude", screen: "components/facts/FactCheckPanel.tsx" },
  { type: "llm.fact_check", meter: "claude", screen: "components/facts/FactCheckPanel.tsx" },
  { type: "llm.key_test", meter: "claude", screen: "app/(app)/settings/ResearchKeyTests.tsx" },
  { type: "llm.scene_plan", meter: "claude", screen: "components/scenes/ScenesTab.tsx" },
  { type: "llm.scene_redo", meter: "claude", screen: "components/editor/ScenePanel.tsx" },
  { type: "llm.shorts_pick", meter: "claude", screen: "components/shorts/ShortsStudio.tsx" },
  { type: "llm.description_bits", meter: "claude", screen: "components/upload/Suggest.tsx" },
];

const inputFor = (type: JobType) => (PAID_JOB_TYPES[type] === "by_provider" ? { provider: "elevenlabs" } : { note: "x" });
const spendFor = (meter: "paid" | "claude") => ({ meter, provider: meter === "claude" ? "anthropic" : "elevenlabs", action: "test", amountInr: 12 });

function signed(body: unknown) {
  const raw = JSON.stringify(body);
  return { raw, headers: new Headers(signedHeaders(deriveKeys(SECRET).sign, raw)) };
}

beforeEach(() => {
  db = new FakeDb();
  saved = { worker_url: "https://worker.example", worker_shared_secret: SECRET, elevenlabs_api_key: "k", anthropic_api_key: "k", runpod_api_key: "k", google_api_key: "k", sarvam_api_key: "k" };
  db.rpcHandlers.reserve_spend = (a) => {
    const id = crypto.randomUUID();
    db.rows("cost_ledger").push({ id, meter: a.p_meter, provider: a.p_provider, action: a.p_action, amount_inr: a.p_amount_inr, amount_usd: a.p_amount_usd, status: "reserved", created_at: new Date().toISOString() });
    return id;
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 })));
});

describe("the paid job table matches the code", () => {
  it("lists every paid job type exactly once", () => {
    expect(new Set(TABLE.map((r) => r.type))).toEqual(new Set(Object.keys(PAID_JOB_TYPES)));
    // Every Claude job type is paid.
    for (const t of Object.keys(JOB_TYPES)) if (t.startsWith("llm.")) expect(PAID_JOB_TYPES[t as JobType]).toBe("always");
  });
  it("never lets the browser start a paid job directly", () => {
    for (const r of TABLE) expect(JOB_TYPES[r.type].browserStartable).toBe(false);
  });
  it("the CI checker reads the same table", () => {
    const fromSource = paidTypesFrom(readFileSync(path.join(WEB, "src/lib/job-types.ts"), "utf8")) as Map<string, string>;
    expect(Object.fromEntries(fromSource)).toEqual(PAID_JOB_TYPES);
  });
});

describe("(a) only through startJob with a spend block", () => {
  it("the code base passes the CI check", () => {
    const paid = paidTypesFrom(readFileSync(path.join(WEB, "src/lib/job-types.ts"), "utf8"));
    const files = (sourceFiles(path.join(WEB, "src")) as { path: string; text: string }[]).map((f) => ({ ...f, path: path.relative(ROOT, f.path) }));
    expect(findPaidJobViolations(files, paid)).toEqual([]);
  });

  it("the CI check fails a paid job started without spend, with spend: null, or a job row written directly", () => {
    const paid = new Map(Object.entries(PAID_JOB_TYPES));
    const bad = [
      { path: "web/src/lib/bad.ts", text: `await startJob({ type: "ai.clip", projectId, input: {}, actor });` },
      { path: "web/src/lib/bad2.ts", text: `await startJob({\n  type: "llm.scene_plan",\n  spend: null,\n  actor,\n});` },
      { path: "web/src/lib/bad3.ts", text: `await startJob({ type: someType, actor });` },
      { path: "web/src/lib/bad4.ts", text: `await studioDb().from("jobs").insert({ type: "ai.clip" });` },
      { path: "web/src/lib/ok.ts", text: `await startJob({ type: "ai.clip", spend: quote.spend, actor });\nawait startJob({ type: kind === "a" ? "render.sample" : "render.full", actor });` },
    ];
    const problems = findPaidJobViolations(bad, paid) as string[];
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain('bad.ts:1 starts paid job "ai.clip" without a spend block');
    expect(problems[1]).toContain("spend: null");
    expect(problems[2]).toContain("not fixed");
    expect(problems[3]).toContain("use startJob");
  });

  it.each(TABLE)("$type: startJob refuses it without spend, and nothing is stored or sent", async ({ type }) => {
    const r = await jobs.startJob({ type, input: inputFor(type), actor: ACTOR });
    expect(r).toEqual({ ok: false, reason: "failed", message: jobs.NO_COST_CHECK_MESSAGE });
    expect(db.rows("jobs")).toHaveLength(0);
    expect(db.rows("cost_ledger")).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a free voice on a paid-by-provider job needs no spend", () => {
    expect(needsSpend("voice.generate", { provider: "kokoro" })).toBe(false);
    expect(needsSpend("voice.generate", { provider: "chatterbox" })).toBe(false);
    expect(needsSpend("voice.generate", { provider: "sarvam" })).toBe(true);
    expect(needsSpend("render.full", {})).toBe(false);
  });
});

describe("(b) refused at the cap", () => {
  it.each(TABLE)("$type: stopped before it is stored or sent", async ({ type, meter }) => {
    db.rpcHandlers.reserve_spend = () => {
      throw new Error("cap_reached");
    };
    const r = await jobs.startJob({ type, input: inputFor(type), spend: spendFor(meter), actor: ACTOR });
    expect(r).toMatchObject({ ok: false, reason: "cap_reached" });
    expect(db.rows("jobs")).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("(c) settled when done, given back when failed or stopped", () => {
  async function start(type: JobType, meter: "paid" | "claude") {
    const r = await jobs.startJob({ type, input: inputFor(type), spend: spendFor(meter), actor: ACTOR });
    expect(r).toMatchObject({ ok: true, sent: true });
    const job = db.rows("jobs")[0]!;
    const ledger = db.rows("cost_ledger").find((l) => l.id === job.ledger_id)!;
    expect(ledger).toMatchObject({ meter, status: "reserved" });
    return { job, ledger };
  }

  it.each(TABLE)("$type: done → final with the real cost", async ({ type, meter }) => {
    const { job, ledger } = await start(type, meter);
    const s = signed({ job_id: job.id, seq: 1, status: "done", result: {}, files: [], usage: { cost_inr: 7.5, units: 100, unit_label: "characters" } });
    expect((await cb.handleComplete(s.raw, s.headers)).status).toBe(200);
    expect(ledger).toMatchObject({ status: "final", amount_inr: 7.5, units: 100 });
  });

  it.each(TABLE)("$type: failed → released", async ({ type, meter }) => {
    const { job, ledger } = await start(type, meter);
    const s = signed({ job_id: job.id, seq: 1, status: "failed", error_code: "bad_input" });
    expect((await cb.handleComplete(s.raw, s.headers)).status).toBe(200);
    expect(ledger.status).toBe("released");
  });

  it.each(TABLE)("$type: stopped → released", async ({ type, meter }) => {
    const { job, ledger } = await start(type, meter);
    expect((await jobs.cancelJob(String(job.id), ACTOR)).ok).toBe(true);
    expect(ledger.status).toBe("released");
  });
});

describe("(d) the cost shows before it runs", () => {
  it("the cost tag and the Claude cost line read in rupees", () => {
    expect(renderToStaticMarkup(<CostTag inr={12} />)).toContain("About ₹12");
    expect(claudeCostLine(4.2)).toBe("About ₹4.20 from your Claude credit");
  });
  it.each(TABLE)("$type: its screen shows a cost first", ({ screen, meter }) => {
    const src = readFileSync(path.join(WEB, "src", screen), "utf8");
    const shows = meter === "paid" ? /<CostTag\b/.test(src) : /<CostTag\b|claudeCostLine\(|from your Claude credit/.test(src);
    expect(shows).toBe(true);
  });
});
