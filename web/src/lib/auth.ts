import "server-only";
import { redirect } from "next/navigation";
import { createSessionClient } from "@/lib/supabase/server";
import { studioDb } from "@/lib/supabase/service";
import { isOwner, resolveMember, type Member, type MemberLookup } from "@/lib/members";

export class ForbiddenError extends Error {
  constructor(message = "Only the owner can do this.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function dbMemberLookup(): MemberLookup {
  const db = studioDb();
  return {
    async findByEmail(email) {
      const { data, error } = await db
        .from("members")
        .select("id, email, display_name, role, user_id, active, created_at")
        .eq("email", email)
        .maybeSingle();
      if (error) throw new Error("Could not read members");
      return (data as Member | null) ?? null;
    },
    async linkUser(memberId, userId) {
      const { error } = await db.from("members").update({ user_id: userId }).eq("id", memberId).is("user_id", null);
      if (error) throw new Error("Could not link login to member");
    },
  };
}

/** The signed-in member, or null (no redirect). */
export async function currentMember(): Promise<Member | null> {
  const supabase = await createSessionClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const decision = await resolveMember(user, dbMemberLookup());
  return decision.ok ? decision.member : null;
}

/**
 * Every server function calls this first. Unknown or removed emails are signed out at once
 * (the sign-out route clears the session cookie, then shows the login page).
 */
export async function requireMember(): Promise<Member> {
  const supabase = await createSessionClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const decision = await resolveMember(user, dbMemberLookup());
  if (!decision.ok) {
    if (decision.reason === "signed_out") redirect("/login");
    redirect("/auth/signout?reason=not_member");
  }
  return decision.member;
}

/** For owner-only actions. Throws ForbiddenError for editors. */
export async function requireOwner(): Promise<Member> {
  const member = await requireMember();
  if (!isOwner(member)) throw new ForbiddenError();
  return member;
}
