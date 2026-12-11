import { beforeEach, describe, expect, it, vi } from "vitest";

const saveSecret = vi.fn();
const removeSecret = vi.fn();
const saveSettings = vi.fn();
const updateMember = vi.fn();
const listMembers = vi.fn();
let role: "owner" | "editor" = "editor";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => {
  class ForbiddenError extends Error {}
  return {
    ForbiddenError,
    requireOwner: vi.fn(async () => {
      if (role !== "owner") throw new ForbiddenError();
      return { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "O" };
    }),
  };
});
vi.mock("@/lib/secrets", () => ({ saveSecret, removeSecret }));
vi.mock("@/lib/settings", () => ({ saveSettings, getSettings: vi.fn() }));
vi.mock("@/lib/team", () => ({ updateMember, listMembers, findMemberByEmail: vi.fn(), insertMember: vi.fn() }));
vi.mock("@/lib/auth-admin", () => ({ createLoginIfMissing: vi.fn() }));
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn() }));
const checkClaudeModel = vi.fn<(m: string) => Promise<string>>(async () => "ok");
vi.mock("@/lib/claude-model-check", () => ({ checkClaudeModel: (m: string) => checkClaudeModel(m) }));

const actions = await import("@/app/(app)/settings/actions");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("settings actions are owner-only on the server", () => {
  it("editor cannot save or remove keys, change budget or members", async () => {
    role = "editor";
    expect(await actions.saveKeyAction("sarvam_api_key", "x".repeat(20))).toEqual({ ok: false, error: "Only the owner can do this." });
    expect((await actions.removeKeyAction("sarvam_api_key")).ok).toBe(false);
    expect((await actions.saveBudgetAction({ budget_cap_inr: 5, budget_warn_percent: 80, usd_inr_rate: 95, claude_cap_usd: 1, ai_clips_per_video: 1 })).ok).toBe(false);
    expect((await actions.removeMemberAction("m2")).ok).toBe(false);
    expect((await actions.saveKeepHoursAction(72)).ok).toBe(false);
    expect(saveSecret).not.toHaveBeenCalled();
    expect(removeSecret).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(updateMember).not.toHaveBeenCalled();
  });

  it("owner saves a key and gets status only back", async () => {
    role = "owner";
    saveSecret.mockResolvedValue({ name: "sarvam_api_key", connected: true, last4: "abcd", savedAt: "2026-12-09T00:00:00Z" });
    const r = await actions.saveKeyAction("sarvam_api_key", "secret-value-abcd");
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).not.toContain("secret-value");
  });

  it("refuses an out-of-range budget", async () => {
    role = "owner";
    const r = await actions.saveBudgetAction({ budget_cap_inr: 1000, budget_warn_percent: 150, usd_inr_rate: 95, claude_cap_usd: 100, ai_clips_per_video: 1 });
    expect(r).toMatchObject({ ok: false, field: "budget_warn_percent" });
  });

  it("keeps the last owner", async () => {
    role = "owner";
    listMembers.mockResolvedValue([
      { id: "m1", email: "o@x.com", display_name: "O", role: "owner", user_id: "u1", active: true },
      { id: "m2", email: "e@x.com", display_name: "E", role: "editor", user_id: null, active: true },
    ]);
    expect(await actions.removeMemberAction("m1")).toMatchObject({ ok: false, error: "The last owner cannot be removed." });
    expect(await actions.changeRoleAction("m1", "editor")).toMatchObject({ ok: false });
    expect((await actions.removeMemberAction("m2")).ok).toBe(true);
    expect(updateMember).toHaveBeenCalledWith("m2", { active: false });
  });
});

describe("Claude model and prices (Phase 6)", () => {
  const good = { claude_model: "claude-sonnet-5-5", claude_price_in_usd_per_mtok: 2, claude_price_out_usd_per_mtok: 10, claude_search_usd_per_1000: 10 };

  it("is owner-only", async () => {
    role = "editor";
    expect(await actions.saveClaudePricesAction(good)).toEqual({ ok: false, error: "Only the owner can do this." });
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("refuses a bad model name or price and saves good ones", async () => {
    role = "owner";
    expect(await actions.saveClaudePricesAction({ ...good, claude_model: "Claude Sonnet!" })).toMatchObject({ ok: false, field: "claude_model" });
    expect(await actions.saveClaudePricesAction({ ...good, claude_price_out_usd_per_mtok: -1 })).toMatchObject({ ok: false, field: "claude_price_out_usd_per_mtok" });
    const { getSettings } = await import("@/lib/settings");
    vi.mocked(getSettings).mockResolvedValue({ ...good, claude_model: "claude-haiku-4-5" } as never);
    expect(await actions.saveClaudePricesAction(good)).toEqual({ ok: true, message: "Saved. Claude knows this model." });
    expect(saveSettings).toHaveBeenCalledWith(good, "u1");
  });

  it("checks the model name with Claude and refuses one Claude does not know", async () => {
    role = "owner";
    checkClaudeModel.mockResolvedValueOnce("unknown_model");
    expect(await actions.saveClaudePricesAction({ ...good, claude_model: "claude-sonnet-4-5" })).toMatchObject({ ok: false, field: "claude_model" });
    expect(saveSettings).not.toHaveBeenCalled();
    const { getSettings } = await import("@/lib/settings");
    vi.mocked(getSettings).mockResolvedValue(good as never);
    checkClaudeModel.mockResolvedValueOnce("no_key");
    expect(await actions.saveClaudePricesAction(good)).toMatchObject({ ok: true, message: expect.stringContaining("Add the Claude key") });
    expect(saveSettings).toHaveBeenCalled();
  });
});
