import "server-only";
import { loadEncryptionKey } from "@/lib/secrets";
import { studioDb } from "@/lib/supabase/service";
import type { Member } from "@/lib/members";
import { deriveSigningKey, readAccessToken } from "@/lib/mcp/oauth-core";

/** Server wiring for the Claude connector's sign-in. The signing key comes from the studio's key-encryption key. */

let cached: Buffer | null = null;

/** Throws NotConfiguredError when the studio's key encryption is not set up. */
export function signingKey(): Buffer {
  if (!cached) cached = deriveSigningKey(loadEncryptionKey());
  return cached;
}

/** The public address this request came in on ("https://studio.example.com"), which is also the sign-in issuer. */
export function originOf(request: Request): string {
  const h = request.headers;
  const host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host");
  if (!host) return new URL(request.url).origin;
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export async function memberById(id: string): Promise<Member | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("members").select("id, email, display_name, role, user_id, active, created_at").eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read members");
  const m = data as Member | null;
  return m && m.active ? m : null;
}

/** The active member behind a request's connector token, or nothing. Looked up every time, so removal takes effect at once. */
export async function connectorMember(request: Request): Promise<Member | null> {
  const id = readAccessToken(request.headers.get("authorization"), originOf(request), signingKey());
  return id ? memberById(id) : null;
}
