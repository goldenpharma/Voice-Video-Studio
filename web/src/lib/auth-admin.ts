import "server-only";
import { studioDb } from "@/lib/supabase/service";
import type { CreateLoginResult } from "@/lib/setup";
import type { Member } from "@/lib/members";

/**
 * Creates a new Supabase login. If the email already has a login (the project is shared
 * with another app), it changes nothing and reports `exists`.
 */
export async function createLoginIfMissing(email: string, password: string): Promise<CreateLoginResult> {
  const { data, error } = await studioDb().authAdmin().createUser({ email, password, email_confirm: true });
  if (error || !data.user) {
    const exists = error?.code === "email_exists" || error?.status === 422 || /already/i.test(error?.message ?? "");
    return { ok: false, exists };
  }
  return { ok: true, userId: data.user.id };
}

export async function listOwners(): Promise<Member[]> {
  const { data, error } = await studioDb()
    .from("members")
    .select("id, email, display_name, role, user_id, active, created_at")
    .eq("role", "owner");
  if (error) throw new Error("Could not read members");
  return (data ?? []) as Member[];
}

export async function linkMemberUser(memberId: string, userId: string): Promise<void> {
  const { error } = await studioDb().from("members").update({ user_id: userId }).eq("id", memberId).is("user_id", null);
  if (error) throw new Error("Could not link login");
}
