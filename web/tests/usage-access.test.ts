import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Phase 17 task 3: editors see the meters but can never fetch the ledger (activity list, CSV) or the prices.

const OWNER = { id: "11111111-1111-4111-8111-111111111111", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" };
const EDITOR = { ...OWNER, id: "22222222-2222-4222-8222-222222222222", role: "editor", display_name: "Ravi" };
let me: typeof OWNER | null = OWNER;

const usage = {
  loadUsage: vi.fn(async () => ({ view: { nothingSpent: true }, rows: [{ id: "l1" }] })),
  usagePrivate: vi.fn(async () => ({ activity: [], perVideo: { rows: [], averagePaidInr: 0, averageClaudeInr: 0 }, filters: { services: [], projects: [], members: [] } })),
  listPrices: vi.fn(async () => []),
  usageCsv: vi.fn(async () => "Date\r\n"),
  savePrice: vi.fn(async () => true),
};
vi.mock("@/lib/usage", () => usage);
vi.mock("@/lib/api-member", () => ({ apiMember: async () => me }));
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const { F } = vi.hoisted(() => ({ F: class ForbiddenError extends Error {} }));
vi.mock("@/lib/auth", () => {
  return {
    ForbiddenError: F,
    requireMember: async () => me,
    requireOwner: async () => {
      if (me?.role !== "owner") throw new F();
      return me;
    },
  };
});

const route = await import("@/app/api/usage/csv/route");
const actions = await import("@/app/(app)/usage/actions");
const { UsageBody } = await import("@/components/usage/UsageBody");

beforeEach(() => {
  for (const f of Object.values(usage)) f.mockClear();
});

describe("usage access", () => {
  it("the CSV is owner only", async () => {
    me = EDITOR;
    const r = await route.GET(new NextRequest("http://x/api/usage/csv?month=2026-12"));
    expect(r.status).toBe(403);
    expect(usage.usageCsv).not.toHaveBeenCalled();
    me = null;
    expect((await route.GET(new NextRequest("http://x/api/usage/csv"))).status).toBe(401);
    me = OWNER;
    const ok = await route.GET(new NextRequest("http://x/api/usage/csv?month=2026-12&meter=paid&project=bad"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/csv");
    expect(usage.usageCsv).toHaveBeenCalledWith("2026-12", { meter: "paid", service: undefined, project: undefined, member: undefined });
  });

  it("only the owner can change a price, and the input is checked", async () => {
    me = EDITOR;
    expect(await actions.savePriceAction({ key: "sarvam.tts", price_usd: null, price_inr: 0.002, free_units_per_month: 0 })).toEqual({ ok: false, error: "Only the owner can change prices." });
    expect(usage.savePrice).not.toHaveBeenCalled();
    me = OWNER;
    expect(await actions.savePriceAction({ key: "sarvam.tts", price_usd: 1, price_inr: 0.002, free_units_per_month: 0 })).toMatchObject({ ok: false });
    expect(await actions.savePriceAction({ key: "sarvam.tts", price_usd: null, price_inr: 0.002, free_units_per_month: 0 })).toMatchObject({ ok: true });
    expect(usage.savePrice).toHaveBeenCalledWith({ key: "sarvam.tts", price_usd: null, price_inr: 0.002, free_units_per_month: 0 }, OWNER.id);
  });

  it("the page body reads the ledger rows and prices only for the owner", async () => {
    await UsageBody({ query: { month: "2026-12" }, owner: false });
    expect(usage.loadUsage).toHaveBeenCalledTimes(1);
    expect(usage.usagePrivate).not.toHaveBeenCalled();
    expect(usage.listPrices).not.toHaveBeenCalled();
    await UsageBody({ query: { month: "2026-12" }, owner: true });
    expect(usage.usagePrivate).toHaveBeenCalledTimes(1);
    expect(usage.listPrices).toHaveBeenCalledTimes(1);
  });
});
