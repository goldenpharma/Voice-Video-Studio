import "server-only";
import { studioDb } from "@/lib/supabase/service";
import type { Member, Role } from "@/lib/members";

const COLS = "id, email, display_name, role, user_id, active, created_at";

export async function listMembers(): Promise<Member[]> {
  const { data, error } = await studioDb().from("members").select(COLS).order("created_at", { ascending: true });
  if (error) throw new Error("Could not read members");
  return (data ?? []) as Member[];
}

export async function findMemberByEmail(email: string): Promise<Member | null> {
  const { data, error } = await studioDb().from("members").select(COLS).eq("email", email).maybeSingle();
  if (error) throw new Error("Could not read members");
  return (data as Member | null) ?? null;
}

export async function insertMember(m: { email: string; display_name: string; role: Role; created_by: string | null }): Promise<void> {
  const { error } = await studioDb().from("members").insert({ ...m, active: true });
  if (error) throw new Error("Could not add the member");
}

export async function updateMember(id: string, patch: Partial<Pick<Member, "display_name" | "role" | "active">>): Promise<void> {
  const { error } = await studioDb().from("members").update(patch).eq("id", id);
  if (error) throw new Error("Could not update the member");
}
