import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, migrationSql } from "./helpers/pglite";
import { createBudget, type BudgetBackend } from "@/lib/budget-core";
import {
  CLAUDE_LIMIT_REACHED,
  claudeCostLine,
  claudeState,
  creditPill,
  estimateClaudeInr,
  estimateClaudeUsd,
  factCheckPlan,
  scriptPartMaxTokens,
  type ClaudePrices,
} from "@/lib/claude-core";
import { failureText } from "@/lib/job-errors";

const PRICES: ClaudePrices = { model: "claude-sonnet-4-5", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 };
// Claude credit limit of $0.10 → ₹9.50 at ₹95 per $.
const CAP_USD = 0.1;
const CAP_INR = CAP_USD * 95;

describe("Claude estimate and lines", () => {
  it("(prompt chars ÷ 4 + 3,000 per search) × input price + max tokens × output price + searches × search price", () => {
    // 40,000 chars = 10,000 tokens + 12 searches × 3,000 = 46,000 tokens × $3/M = $0.138; 2,000 × $15/M = $0.03;
    // 12 searches × $0.01 = $0.12. Total $0.288 = ₹27.36.
    expect(estimateClaudeUsd({ promptChars: 40_000, maxTokens: 2_000, searches: 12 }, PRICES)).toBeCloseTo(0.288, 6);
    expect(estimateClaudeInr({ promptChars: 40_000, maxTokens: 2_000, searches: 12 }, PRICES)).toBe(27.36);
    // Without searches the formula is unchanged.
    expect(estimateClaudeUsd({ promptChars: 40_000, maxTokens: 2_000 }, PRICES)).toBeCloseTo(0.06, 6);
    expect(claudeCostLine(17.1)).toBe("About ₹17.10 from your Claude credit");
    expect(claudeCostLine(45, 12)).toBe("About ₹45 from your Claude credit — 12 web searches");
    expect(creditPill(304, 9500, 95)).toBe("$3.20 of $100 used");
  });

  it("plans fact checks in batches of 4 with up to 3 searches each, and script parts by length", () => {
    expect(factCheckPlan(12)).toEqual({ batches: 3, maxTokens: 9000, searches: 36 });
    expect(scriptPartMaxTokens(1790)).toBe(3932);
    expect(scriptPartMaxTokens(100_000)).toBe(16000);
  });

  it("turns amber at 80% and red at 100% of a $0.10 limit", () => {
    expect(claudeState(5, CAP_INR, 80).line).toBeNull();
    expect(claudeState(8, CAP_INR, 80)).toMatchObject({ level: "warn", line: { tone: "amber", text: expect.stringMatching(/^You have used 84% of this month's \$[\d.]+ Claude credit\.$/) } });
    expect(claudeState(9.5, CAP_INR, 80)).toMatchObject({ level: "stopped", line: { tone: "red", text: expect.stringContaining("Claude credit is used up. Claude buttons are stopped. Everything else still works.") } });
    expect(CLAUDE_LIMIT_REACHED).toBe("Claude credit limit reached. The owner can raise it in Settings.");
  });

  it("Claude failures speak about Claude and suggest Claude chat", () => {
    expect(failureText("llm.script_part", "provider_5xx")).toEqual({ what: "Claude did not answer.", try: "Try again in a few minutes, or write this part in Claude chat and paste it." });
    expect(failureText("llm.titles", "bad_answer").what).toBe("Claude did not answer.");
    expect(failureText("llm.angles", "bad_key").what).toBe("Claude refused the key.");
    expect(failureText("voice.generate", "bad_key").what).toBe("The voice service refused the key.");
  });
});

// ---------------------------------------------------------------- server quote with a $0.10 limit

let spent = 0;
vi.mock("@/lib/settings", () => ({
  getSettings: vi.fn(async () => ({
    usd_inr_rate: 95,
    claude_cap_usd: CAP_USD,
    budget_cap_inr: 1000,
    budget_warn_percent: 80,
    confirm_cost_over_inr: 50,
    claude_model: "claude-sonnet-4-5",
    claude_price_in_usd_per_mtok: 3,
    claude_price_out_usd_per_mtok: 15,
    claude_search_usd_per_1000: 10,
  })),
}));
vi.mock("@/lib/meters", async (orig) => ({ ...(await orig<object>()), monthSpend: vi.fn(async () => spent) }));
const { quoteClaude, claudeMeter } = await import("@/lib/claude-money");

describe("quoteClaude with a $0.10 credit limit", () => {
  beforeEach(() => {
    spent = 0;
  });

  it("quotes a small run and reserves it on the claude meter", async () => {
    const q = await quoteClaude("llm.titles", { promptChars: 8000, maxTokens: 800 });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.spend).toEqual({ meter: "claude", provider: "anthropic", action: "llm.titles", amountInr: 1.71, amountUsd: 0.018 });
    expect(q.line).toBe("About ₹1.71 from your Claude credit");
  });

  it("refuses a run that would cross the limit, before anything is sent", async () => {
    spent = 8;
    const q = await quoteClaude("llm.fact_check", { promptChars: 8000, maxTokens: 3000, searches: 12 });
    expect(q).toEqual({ ok: false, reason: "cap_reached", message: "This would go over your Claude credit limit, so it was stopped. The owner can raise the limit in Settings." });
  });

  it("says the limit is reached at 100%", async () => {
    spent = 9.5;
    expect((await claudeMeter()).line?.text).toContain("Claude buttons are stopped");
    expect(await quoteClaude("llm.titles", { promptChars: 10, maxTokens: 5 })).toMatchObject({ ok: false, message: CLAUDE_LIMIT_REACHED });
  });
});

// ---------------------------------------------------------------- the database guard on the claude meter

describe("reserve on the claude meter (Postgres)", () => {
  let db: PGlite;
  const backend = (): BudgetBackend => ({
    async reserve(a) {
      try {
        const r = await db.query<{ id: string }>("select studio.reserve_spend($1,$2,$3,$4,$5,$6,$7) as id", [
          a.p_meter,
          a.p_provider,
          a.p_action,
          a.p_amount_inr,
          a.p_amount_usd,
          a.p_project,
          a.p_user,
        ]);
        return { id: r.rows[0]!.id };
      } catch (e) {
        return { error: { message: (e as Error).message } };
      }
    },
    async updateRow(id, patch, only) {
      const keys = Object.keys(patch);
      const sets = keys.map((k, i) => k + " = $" + String(i + 3)).join(", ");
      const r = await db.query("update studio.cost_ledger set " + sets + " where id = $1 and status = $2", [id, only, ...keys.map((k) => patch[k])]);
      return r.affectedRows ?? 0;
    },
  });

  beforeAll(async () => {
    db = await freshDb();
    for (const f of [
      "20261209000200_studio_channels_projects.sql",
      "20261209000300_studio_jobs.sql",
      "20261209000400_studio_voice.sql",
      "20261209000500_studio_alignment.sql",
      "20261209000600_studio_research.sql",
    ])
      await db.exec(migrationSql(f));
    await db.exec("update studio.settings set value = '0.1' where key = 'claude_cap_usd'");
  }, 60_000);
  afterAll(async () => db.close());

  it("stops at $0.10, settles with the real tokens and never touches the ₹1,000 cap", async () => {
    const b = createBudget(backend());
    const first = await b.reserveSpend({ meter: "claude", provider: "anthropic", action: "llm.titles", amountInr: 6, amountUsd: 0.063 });
    expect(first.ok).toBe(true);
    const second = await b.reserveSpend({ meter: "claude", provider: "anthropic", action: "llm.angles", amountInr: 4, amountUsd: 0.042 });
    expect(second).toMatchObject({ ok: false, reason: "cap_reached" });
    if (!first.ok) return;
    // The run really cost less: settling frees room for the next one.
    expect(await b.settleSpend(first.id, { amountInr: 1.2, amountUsd: 0.0126, units: 1972, unitLabel: "tokens" })).toBe(true);
    expect((await b.reserveSpend({ meter: "claude", provider: "anthropic", action: "llm.angles", amountInr: 4, amountUsd: 0.042 })).ok).toBe(true);
    const paid = await db.query<{ s: string }>("select studio.month_spend('paid') as s");
    expect(Number(paid.rows[0]!.s)).toBe(0);
  });
});
