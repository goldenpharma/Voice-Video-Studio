import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb } from "./helpers/pglite";
import { createBudget, type BudgetBackend } from "@/lib/budget-core";
import { computeBudgetStatus } from "@/lib/budget-status";

let db: PGlite;

function pgBackend(pg: PGlite): BudgetBackend {
  return {
    async reserve(a) {
      try {
        const r = await pg.query<{ id: string }>("select studio.reserve_spend($1,$2,$3,$4,$5,$6,$7) as id", [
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
    async updateRow(id, patch, onlyIfStatus) {
      const keys = Object.keys(patch);
      const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(", ");
      const r = await pg.query(`update studio.cost_ledger set ${sets} where id = $1 and status = $2`, [id, onlyIfStatus, ...keys.map((k) => patch[k])]);
      return r.affectedRows ?? 0;
    },
  };
}

async function spent(meter = "paid") {
  const r = await db.query<{ s: string }>("select studio.month_spend($1) as s", [meter]);
  return Number(r.rows[0]!.s);
}

beforeAll(async () => {
  db = await freshDb();
}, 60_000);
afterAll(async () => db.close());
beforeEach(async () => {
  await db.exec("delete from studio.cost_ledger; update studio.settings set value = '1000' where key = 'budget_cap_inr';");
});

describe("budget helpers on Postgres", () => {
  it("reserves under the cap and refuses crossing it", async () => {
    const b = createBudget(pgBackend(db));
    const first = await b.reserveSpend({ meter: "paid", provider: "sarvam", action: "tts", amountInr: 700 });
    expect(first.ok).toBe(true);
    const second = await b.reserveSpend({ meter: "paid", provider: "sarvam", action: "tts", amountInr: 301 });
    expect(second).toMatchObject({ ok: false, reason: "cap_reached" });
    expect(await spent()).toBe(700);
    const exact = await b.reserveSpend({ meter: "paid", provider: "sarvam", action: "tts", amountInr: 300 });
    expect(exact.ok).toBe(true);
  });

  it("warns at 80% and stops at the cap", async () => {
    const b = createBudget(pgBackend(db));
    await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 800 });
    expect(computeBudgetStatus(await spent(), 1000, 80).level).toBe("warn");
    await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 200 });
    expect(computeBudgetStatus(await spent(), 1000, 80).level).toBe("stopped");
  });

  it("two reservations at the same time cannot both pass the cap", async () => {
    const b = createBudget(pgBackend(db));
    const results = await Promise.all([
      b.reserveSpend({ meter: "paid", provider: "runpod", action: "clip", amountInr: 600 }),
      b.reserveSpend({ meter: "paid", provider: "runpod", action: "clip", amountInr: 600 }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await spent()).toBe(600);
  });

  it("settles to the real cost and releases a reservation", async () => {
    const b = createBudget(pgBackend(db));
    const r1 = await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 100 });
    const r2 = await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: 200 });
    if (!r1.ok || !r2.ok) throw new Error("reserve failed");
    expect(await b.settleSpend(r1.id, { amountInr: 80, amountUsd: 0.84, units: 1000, unitLabel: "characters" })).toBe(true);
    expect(await b.releaseSpend(r2.id)).toBe(true);
    expect(await spent()).toBe(80);
    // a settled row cannot be released or settled again
    expect(await b.releaseSpend(r1.id)).toBe(false);
    expect(await b.settleSpend(r1.id, { amountInr: 5 })).toBe(false);
    expect(await spent()).toBe(80);
  });

  it("a late real-usage report for a released reservation is still recorded (money spent is never lost)", async () => {
    const b = createBudget(pgBackend(db));
    const r = await b.reserveSpend({ meter: "paid", provider: "runpod", action: "clip", amountInr: 200 });
    if (!r.ok) throw new Error("reserve failed");
    expect(await b.releaseSpend(r.id)).toBe(true); // e.g. the job was timed out
    expect(await spent()).toBe(0);
    expect(await b.settleSpend(r.id, { amountInr: 150, note: "late report" })).toBe(true);
    expect(await spent()).toBe(150);
    expect(await b.settleSpend(r.id, { amountInr: 10 })).toBe(false); // final stays final
    expect(await spent()).toBe(150);
  });

  it("caps the Claude meter at its dollar limit converted to rupees", async () => {
    const b = createBudget(pgBackend(db));
    expect((await b.reserveSpend({ meter: "claude", provider: "anthropic", action: "script", amountInr: 9500 })).ok).toBe(true);
    expect((await b.reserveSpend({ meter: "claude", provider: "anthropic", action: "script", amountInr: 1 })).ok).toBe(false);
    // the worker meter is information only
    expect((await b.reserveSpend({ meter: "modal", provider: "modal", action: "gpu", amountInr: 99999 })).ok).toBe(true);
  });

  it("refuses a bad amount without calling the database", async () => {
    const b = createBudget(pgBackend(db));
    expect(await b.reserveSpend({ meter: "paid", provider: "x", action: "a", amountInr: -5 })).toMatchObject({ ok: false, reason: "failed" });
  });
});
