import "server-only";
import { currentMember } from "@/lib/auth";
import type { Member } from "@/lib/members";

/** For JSON routes: the signed-in active member, or null (the route answers 401 instead of redirecting). */
export async function apiMember(): Promise<Member | null> {
  try {
    return await currentMember();
  } catch {
    return null;
  }
}
