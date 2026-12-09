/** Pure member rules, shared by server helpers and tests. */

export type Role = "owner" | "editor";

export type Member = {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  user_id: string | null;
  active: boolean;
  created_at?: string;
};

export type AuthUser = { id: string; email?: string | null };

export type MemberLookup = {
  findByEmail(email: string): Promise<Member | null>;
  linkUser(memberId: string, userId: string): Promise<void>;
};

export type MemberDecision =
  | { ok: true; member: Member }
  | { ok: false; reason: "signed_out" | "not_member" | "removed" | "other_login" };

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Decides whether a signed-in login may use the studio.
 * Fills `members.user_id` at first sign-in. A different login using a member's email is refused.
 */
export async function resolveMember(user: AuthUser | null, lookup: MemberLookup): Promise<MemberDecision> {
  if (!user || !user.email) return { ok: false, reason: "signed_out" };
  const member = await lookup.findByEmail(normaliseEmail(user.email));
  if (!member) return { ok: false, reason: "not_member" };
  if (!member.active) return { ok: false, reason: "removed" };
  if (member.user_id && member.user_id !== user.id) return { ok: false, reason: "other_login" };
  if (!member.user_id) {
    await lookup.linkUser(member.id, user.id);
    return { ok: true, member: { ...member, user_id: user.id } };
  }
  return { ok: true, member };
}

export function isOwner(member: Pick<Member, "role" | "active">): boolean {
  return member.active && member.role === "owner";
}

/** True when removing or demoting this member would leave the studio with no active owner. */
export function wouldRemoveLastOwner(members: Member[], targetId: string): boolean {
  const target = members.find((m) => m.id === targetId);
  if (!target || target.role !== "owner" || !target.active) return false;
  return members.filter((m) => m.role === "owner" && m.active).length <= 1;
}
