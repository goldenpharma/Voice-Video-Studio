import { beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeDetail } from "@/lib/audit-core";

const writeAudit = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ writeAudit }));
vi.mock("@/lib/auth", () => {
  class ForbiddenError extends Error {}
  return { ForbiddenError, requireOwner: vi.fn(async () => ({ id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "O" })) };
});
vi.mock("@/lib/secrets", () => ({
  saveSecret: vi.fn(async () => ({ name: "runpod_api_key", connected: true, last4: "wxyz", savedAt: "x" })),
  removeSecret: vi.fn(),
}));
vi.mock("@/lib/settings", () => ({
  saveSettings: vi.fn(),
  getSettings: vi.fn(async () => ({ budget_cap_inr: 1000, budget_warn_percent: 80, usd_inr_rate: 95, claude_cap_usd: 100, ai_clips_per_video: 1 })),
}));
vi.mock("@/lib/team", () => ({
  listMembers: vi.fn(async () => [
    { id: "m1", email: "o@x.com", display_name: "O", role: "owner", user_id: "u1", active: true },
    { id: "m2", email: "faizan@x.com", display_name: "Faizan", role: "editor", user_id: null, active: true },
  ]),
  updateMember: vi.fn(),
  findMemberByEmail: vi.fn(async () => null),
  insertMember: vi.fn(),
}));
vi.mock("@/lib/auth-admin", () => ({ createLoginIfMissing: vi.fn(async () => ({ ok: true, userId: "u9" })) }));

const actions = await import("@/app/(app)/settings/actions");
beforeEach(() => writeAudit.mockClear());

describe("audit log", () => {
  it("records key saved / removed without the key", async () => {
    await actions.saveKeyAction("runpod_api_key", "rp_SUPER_SECRET_KEY_wxyz");
    await actions.removeKeyAction("runpod_api_key");
    expect(writeAudit).toHaveBeenNthCalledWith(1, "m1", "key.saved", { name: "runpod_api_key" });
    expect(writeAudit).toHaveBeenNthCalledWith(2, "m1", "key.removed", { name: "runpod_api_key" });
    expect(JSON.stringify(writeAudit.mock.calls)).not.toContain("SUPER_SECRET");
  });

  it("records cap changes with old and new values", async () => {
    await actions.saveBudgetAction({ budget_cap_inr: 1500, budget_warn_percent: 80, usd_inr_rate: 95, claude_cap_usd: 100, ai_clips_per_video: 1 });
    expect(writeAudit).toHaveBeenCalledWith("m1", "budget.changed", { budget_cap_inr: { from: 1000, to: 1500 } });
  });

  it("records members added and removed without the temporary password", async () => {
    await actions.addMemberAction({ name: "Ali", email: "Ali@X.com", role: "editor", tempPassword: "temp-pass-12345" });
    await actions.removeMemberAction("m2");
    expect(writeAudit).toHaveBeenCalledWith("m1", "member.added", { email: "ali@x.com", role: "editor", new_login: true });
    expect(writeAudit).toHaveBeenCalledWith("m1", "member.removed", { email: "faizan@x.com" });
    expect(JSON.stringify(writeAudit.mock.calls)).not.toContain("temp-pass");
  });

  it("strips value-like fields from any detail", () => {
    expect(sanitizeDetail({ name: "x", value: "secret", tempPassword: "p", nested: { token: "t", ok: 1 } })).toEqual({ name: "x", nested: { ok: 1 } });
  });
});
