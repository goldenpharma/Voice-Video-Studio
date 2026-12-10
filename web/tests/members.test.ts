import { describe, expect, it, vi } from "vitest";
import { isOwner, resolveMember, wouldRemoveLastOwner, type Member, type MemberLookup } from "@/lib/members";

const owner: Member = { id: "m1", email: "owner@x.com", display_name: "Owner", role: "owner", user_id: "u1", active: true };
const editor: Member = { id: "m2", email: "ed@x.com", display_name: "Ed", role: "editor", user_id: null, active: true };
const removed: Member = { id: "m3", email: "gone@x.com", display_name: "Gone", role: "editor", user_id: "u3", active: false };

function lookup(members: Member[]): MemberLookup & { linkUser: ReturnType<typeof vi.fn> } {
  return {
    findByEmail: async (email) => members.find((m) => m.email === email) ?? null,
    linkUser: vi.fn(async () => {}),
  };
}

describe("resolveMember", () => {
  it("lets the owner in", async () => {
    const r = await resolveMember({ id: "u1", email: "Owner@X.com" }, lookup([owner]));
    expect(r).toEqual({ ok: true, member: owner });
    expect(isOwner(owner)).toBe(true);
  });

  it("lets an editor in and links the login at first sign-in", async () => {
    const l = lookup([editor]);
    const r = await resolveMember({ id: "u2", email: "ed@x.com" }, l);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.member.user_id).toBe("u2");
      expect(isOwner(r.member)).toBe(false);
    }
    expect(l.linkUser).toHaveBeenCalledWith("m2", "u2");
  });

  it("refuses a removed member", async () => {
    expect(await resolveMember({ id: "u3", email: "gone@x.com" }, lookup([removed]))).toEqual({ ok: false, reason: "removed" });
  });

  it("refuses an unknown email", async () => {
    expect(await resolveMember({ id: "u9", email: "stranger@x.com" }, lookup([owner]))).toEqual({
      ok: false,
      reason: "not_member",
    });
  });

  it("refuses a different login using a member's email", async () => {
    expect(await resolveMember({ id: "other", email: "owner@x.com" }, lookup([owner]))).toEqual({
      ok: false,
      reason: "other_login",
    });
  });

  it("treats no user as signed out", async () => {
    expect(await resolveMember(null, lookup([owner]))).toEqual({ ok: false, reason: "signed_out" });
  });
});

describe("last owner", () => {
  it("cannot remove the only active owner", () => {
    expect(wouldRemoveLastOwner([owner, editor], "m1")).toBe(true);
    expect(wouldRemoveLastOwner([owner, editor], "m2")).toBe(false);
    expect(wouldRemoveLastOwner([owner, { ...owner, id: "m4", email: "o2@x.com" }], "m1")).toBe(false);
  });
});
