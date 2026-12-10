import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
const timedOut: string[] = [];
vi.mock("@/lib/jobs", () => ({
  timeOutSilentJob: vi.fn(async (id: string) => {
    timedOut.push(id);
  }),
}));

const usage = await import("@/lib/usage");
const NOW = new Date("2026-12-16T06:30:00Z");

beforeEach(() => {
  db = new FakeDb();
  timedOut.length = 0;
});

describe("usage on the server", () => {
  it("loads this month's meters only (other months are left out)", async () => {
    db.rows("cost_ledger").push(
      { id: "a", meter: "paid", provider: "runpod", action: "runpod.video", project_id: null, units: 5, unit_label: "second", amount_usd: 1, amount_inr: 95, status: "final", created_by: null, created_at: "2026-12-02T00:00:00Z" },
      { id: "b", meter: "paid", provider: "runpod", action: "runpod.video", project_id: null, units: 5, unit_label: "second", amount_usd: 1, amount_inr: 500, status: "final", created_by: null, created_at: "2026-11-20T00:00:00Z" },
    );
    db.rows("transfer_log").push({ id: "t", bytes: 2 * 1024 ** 3, who: "browser", created_at: "2026-12-03T00:00:00Z" });
    const { view } = await usage.loadUsage("2026-12", NOW);
    expect(view.paid.spentInr).toBe(95);
    expect(view.egress.bytes).toBe(2 * 1024 ** 3);
    expect(view.nothingSpent).toBe(false);
    const nov = await usage.loadUsage("2026-11", NOW);
    expect(nov.view.paid.spentInr).toBe(500);
    const oct = await usage.loadUsage("2026-10", NOW);
    expect(oct.view.nothingSpent).toBe(true);
  });

  it("releases stale reservations once (twice is a no-op)", async () => {
    db.rows("cost_ledger").push({ id: "r1", meter: "paid", status: "reserved", amount_inr: 50, created_at: "2026-12-16T03:00:00Z" });
    db.rows("jobs").push({ id: "j1", ledger_id: "r1", status: "failed", last_heard_at: null, started_at: null, created_at: "2026-12-16T03:00:00Z" });
    expect(await usage.releaseStaleReservations(NOW)).toBe(1);
    expect(db.rows("cost_ledger")[0]).toMatchObject({ status: "released" });
    expect(await usage.releaseStaleReservations(NOW)).toBe(0);
  });

  it("a finished job whose settle failed keeps its money as spent at the reserved amount (rule 4)", async () => {
    db.rows("cost_ledger").push({ id: "r2", meter: "paid", status: "reserved", amount_inr: 120, created_at: "2026-12-16T03:00:00Z" });
    db.rows("jobs").push({ id: "j2", ledger_id: "r2", status: "done", last_heard_at: null, started_at: null, created_at: "2026-12-16T03:00:00Z" });
    expect(await usage.releaseStaleReservations(NOW)).toBe(0);
    expect(db.rows("cost_ledger")[0]).toMatchObject({ status: "final", amount_inr: 120, note: expect.stringContaining("reserved amount") });
  });

  it("a running job silent for 2 hours is timed out first, never released directly", async () => {
    db.rows("cost_ledger").push({ id: "r3", meter: "paid", status: "reserved", amount_inr: 300, created_at: "2026-12-16T03:00:00Z" });
    db.rows("jobs").push({ id: "j3", ledger_id: "r3", status: "running", last_heard_at: "2026-12-16T04:00:00Z", started_at: null, created_at: "2026-12-16T03:00:00Z" });
    expect(await usage.releaseStaleReservations(NOW)).toBe(0);
    expect(db.rows("cost_ledger")[0]).toMatchObject({ status: "reserved" });
    expect(timedOut).toEqual(["j3"]);
  });

  it("charges Modal use over the free credit as one paid row a day", async () => {
    const now = new Date();
    db.rows("cost_ledger").push({ id: "m", meter: "modal", provider: "modal", action: "render.full", amount_usd: 31.5, amount_inr: 2992.5, units: 100, unit_label: "seconds", status: "final", project_id: null, created_by: null, created_at: now.toISOString() });
    expect(await usage.chargeModalOverflow(now)).toBe(142.5);
    const paid = db.rows("cost_ledger").filter((r) => r.meter === "paid");
    expect(paid).toHaveLength(1);
    expect(paid[0]).toMatchObject({ provider: "modal", action: "modal.overflow", status: "final", amount_usd: 1.5 });
    expect(await usage.chargeModalOverflow(now)).toBe(0); // already charged today
  });

  it("a second cleanup racing the first is refused by the one-a-day index and charges nothing", async () => {
    const now = new Date();
    db.rows("cost_ledger").push({ id: "m", meter: "modal", provider: "modal", action: "render.full", amount_usd: 31.5, amount_inr: 2992.5, units: 100, unit_label: "seconds", status: "final", project_id: null, created_by: null, created_at: now.toISOString() });
    // The other run's row is not visible to this read yet; the database refuses the insert (unique index).
    db.failOn = (t, op) => t === "cost_ledger" && op === "insert";
    expect(await usage.chargeModalOverflow(now)).toBe(0);
    expect(db.rows("cost_ledger").filter((r) => r.action === "modal.overflow")).toHaveLength(0);
  });

  it("deletes transfer rows older than 62 days", async () => {
    db.rows("transfer_log").push({ id: "old", bytes: 1, who: "browser", created_at: "2026-10-01T00:00:00Z" }, { id: "new", bytes: 1, who: "browser", created_at: "2026-12-10T00:00:00Z" });
    expect(await usage.pruneTransferLog(NOW)).toBe(1);
    expect(db.rows("transfer_log").map((r) => r.id)).toEqual(["new"]);
  });

  it("saves a price with who changed it", async () => {
    db.rows("price_table").push({ key: "sarvam.tts", label: "Sarvam Tamil voice", unit_label: "character", price_usd: null, price_inr: 0.0015, free_units_per_month: 0, meter: "paid", updated_at: "2026-12-01T00:00:00Z" });
    db.rows("members").push({ id: "m1", display_name: "Sidfiy", email: "o@x.com" });
    expect(await usage.savePrice({ key: "sarvam.tts", price_usd: null, price_inr: 0.002, free_units_per_month: 0 }, "m1")).toBe(true);
    expect(await usage.savePrice({ key: "nope", price_usd: 1, price_inr: null, free_units_per_month: 0 }, "m1")).toBe(false);
    const list = await usage.listPrices();
    expect(list[0]).toMatchObject({ key: "sarvam.tts", price_inr: 0.002, updated_by_name: "Sidfiy" });
  });
});
