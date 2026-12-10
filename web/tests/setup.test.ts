import { describe, expect, it, vi } from "vitest";
import { codesMatch, pendingOwner, runOwnerSetup, type SetupDeps } from "@/lib/setup";
import type { Member } from "@/lib/members";
import { isRateLimited } from "@/lib/login-messages";

const owner: Member = {
  id: "m1",
  email: "theofficialcomputerworld@gmail.com",
  display_name: "Sidfiy",
  role: "owner",
  user_id: null,
  active: true,
  created_at: "2026-12-09T00:00:00Z",
};

function deps(over: Partial<SetupDeps> = {}) {
  const d = {
    setupCode: "correct-horse-battery",
    listOwners: vi.fn(async () => [owner]),
    createLogin: vi.fn(async () => ({ ok: true as const, userId: "u1" })),
    linkUser: vi.fn(async () => {}),
    ...over,
  };
  return d;
}
const good = { code: "correct-horse-battery", password: "a-long-password", repeat: "a-long-password" };

describe("owner setup", () => {
  it("refuses a wrong code and creates nothing", async () => {
    const d = deps();
    expect(await runOwnerSetup(d, { ...good, code: "nope" })).toEqual({ status: "bad_code" });
    expect(d.createLogin).not.toHaveBeenCalled();
  });

  it("refuses a weak password", async () => {
    expect(await runOwnerSetup(deps(), { ...good, password: "short", repeat: "short" })).toEqual({ status: "weak_password" });
  });

  it("refuses passwords that do not match", async () => {
    expect(await runOwnerSetup(deps(), { ...good, repeat: "a-long-passworx" })).toEqual({ status: "mismatch" });
  });

  it("never alters an existing login: reports exists and does not link", async () => {
    const d = deps({ createLogin: vi.fn(async () => ({ ok: false as const, exists: true })) });
    expect(await runOwnerSetup(d, good)).toEqual({ status: "exists" });
    expect(d.linkUser).not.toHaveBeenCalled();
  });

  it("creates the login and links it to the owner", async () => {
    const d = deps();
    expect(await runOwnerSetup(d, good)).toEqual({ status: "created", userId: "u1" });
    expect(d.createLogin).toHaveBeenCalledWith(owner.email, good.password);
    expect(d.linkUser).toHaveBeenCalledWith("m1", "u1");
  });

  it("is closed for good once an owner has a login", async () => {
    const d = deps({ listOwners: vi.fn(async () => [{ ...owner, user_id: "u1" }]) });
    expect(await runOwnerSetup(d, good)).toEqual({ status: "closed" });
    expect(d.createLogin).not.toHaveBeenCalled();
    expect(pendingOwner([{ ...owner, user_id: "u1" }])).toBeNull();
  });

  it("is switched off without a setup code on the server", async () => {
    expect(await runOwnerSetup(deps({ setupCode: undefined }), good)).toEqual({ status: "not_configured" });
  });

  it("compares codes safely", () => {
    expect(codesMatch("abc", "abc")).toBe(true);
    expect(codesMatch("abc", "abcd")).toBe(false);
  });

  it("spots rate limits", () => {
    expect(isRateLimited({ status: 429 })).toBe(true);
    expect(isRateLimited({ code: "over_email_send_rate_limit", status: 400 })).toBe(true);
    expect(isRateLimited({ code: "invalid_credentials", status: 400 })).toBe(false);
  });
});
