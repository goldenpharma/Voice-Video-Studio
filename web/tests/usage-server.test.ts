import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

// Phase 17 tasks 2 and 3: the hourly upkeep (Modal overflow, stale reservations, old transfer rows) and what an
// editor may read on the Usage page (meters only — never the ledger or prices).

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));

const usage = await import("@/lib/usage");

const NOW = new Date("2026-12-16T06:30:00Z");
const OWNER = { id: "m1", user_id: "u1", role: "owner" as const, active: true, email: "o@x.com", display_name: "Sidfiy", created_at: "" };
const EDITOR = { ...OWNER, id: "m2", role: "editor" as const, display_name: "Asha" };

function ledger(p: Record<string, unknown>) {
  db.rows("cost_ledger").push({
    id: crypto.randomUUID(),
    meter: "paid",
    provider: "runpod",
    action: "runpod.video",
    project_id: null,
    job_id: null,
    units: null,
    unit_label: null,
    amount_usd: null,
    amount_inr: 0,
    status: "final",
    note: null,
    created_by: "m1",
    created_at: "2026-12-10T10:00:00.000Z",
    ...p,
  });
}

beforeEach(() => {
  db = new FakeDb();
  db.rows("members").push({ id: "m1", display_name: "Sidfiy", email: "o@x.com" });
  db.rows("price_table").push({ key: "sarvam.tts", label: "Sarvam Tamil voice", unit_label: "character", price_usd: null, price_inr: 0.0015, free_units_per_month: 0, meter: "paid", updated_at: null, updated_by: null });
  ledger({ amount_inr: 232, project_id: "p1" });
  ledger({ meter: "claude", provider: "anthropic", action: "scene_plan", amount_inr: 190, amount_usd: 2 });
});

describe("hourly upkeep", () => {
  it("writes the Modal overflow to the paid meter once a day", async () => {
    ledger({ meter: "modal", provider: "modal", action: "render.full", amount_usd: 32, amount_inr: 3040, units: 60, unit_label: "seconds" });
    const a = await usage.runUsageUpkeep(NOW);
    expect(a.overflowInr).toBe(190);
    const b = await usage.runUsageUpkeep(new Date(NOW.getTime() + 3600_000));
    expect(b.overflowInr).toBe(0);
    const rows = db.rows("cost_ledger").filter((r) => r.action === "modal.overflow");
    expect(rows).toEqual([expect.objectContaining({ meter: "paid", status: "final", amount_usd: 2, amount_inr: 190, note: "2026-12-16" })]);
  });

  it("releases stale reservations and trims the transfer log", async () => {
    const old = new Date(NOW.getTime() - 3 * 3600_000).toISOString();
    ledger({ id: "r1", status: "reserved", created_at: old });
    ledger({ id: "r2", status: "reserved", created_at: old });
    db.rows("jobs").push({ id: "j2", status: "running", ledger_id: "r2", last_heard_at: new Date(NOW.getTime() - 60_000).toISOString(), started_at: old, created_at: old });
    db.rows("transfer_log").push({ id: "t-old", bytes: 1, who: "browser", created_at: "2026-09-01T00:00:00.000Z" }, { id: "t-new", bytes: 1, who: "browser", created_at: "2026-12-15T00:00:00.000Z" });
    const r = await usage.runUsageUpkeep(NOW);
    expect(r.released).toBe(1);
    expect(db.rows("cost_ledger").find((x) => x.id === "r1")!.status).toBe("released");
    expect(db.rows("cost_ledger").find((x) => x.id === "r2")!.status).toBe("reserved");
    expect(r.transferRowsDeleted).toBe(1);
    expect(db.rows("transfer_log").map((t) => t.id)).toEqual(["t-new"]);
  });
});

describe("who sees what", () => {
  it("gives the owner the activity list and prices", async () => {
    const v = await usage.loadUsage(OWNER, "2026-12", {}, NOW);
    expect(v.paid.spentInr).toBe(232);
    expect(v.claude.spentUsd).toBe(2);
    expect(v.activity).toHaveLength(2);
    expect(v.prices?.[0]).toMatchObject({ key: "sarvam.tts", priceInr: 0.0015 });
  });

  it("gives an editor the meters but never the ledger or prices", async () => {
    const v = await usage.loadUsage(EDITOR, "2026-12", {}, NOW);
    expect(v.paid.spentInr).toBe(232);
    expect(v.activity).toBeNull();
    expect(v.filterOptions).toBeNull();
    expect(v.prices).toBeNull();
    expect(JSON.stringify(v)).not.toContain("runpod.video");
  });

  it("lets only the owner change a price, and records who", async () => {
    expect(await usage.savePrice(EDITOR, { key: "sarvam.tts", priceUsd: null, priceInr: 0.002, freeUnits: 0 })).toEqual({ ok: false, error: "Only the owner can change prices." });
    expect(db.rows("price_table")[0]!.price_inr).toBe(0.0015);
    expect(await usage.savePrice(OWNER, { key: "sarvam.tts", priceUsd: null, priceInr: 0.002, freeUnits: 0 })).toEqual({ ok: true });
    expect(db.rows("price_table")[0]).toMatchObject({ price_inr: 0.002, updated_by: "m1" });
    expect((await usage.savePrice(OWNER, { key: "sarvam.tts", priceUsd: -1, priceInr: null, freeUnits: 0 })).ok).toBe(false);
    expect((await usage.savePrice(OWNER, { key: "nope", priceUsd: 1, priceInr: null, freeUnits: 0 })).ok).toBe(false);
  });
});
