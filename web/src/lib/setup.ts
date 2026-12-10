import { createHash, timingSafeEqual } from "node:crypto";
import type { Member } from "@/lib/members";

export const MIN_PASSWORD = 10;

export type SetupResult =
  | { status: "created"; userId: string }
  | { status: "closed" }
  | { status: "bad_code" }
  | { status: "weak_password" }
  | { status: "mismatch" }
  | { status: "exists" }
  | { status: "not_configured" }
  | { status: "failed" };

export type CreateLoginResult = { ok: true; userId: string } | { ok: false; exists: boolean };

export type SetupDeps = {
  setupCode: string | undefined;
  listOwners(): Promise<Member[]>;
  /** Creates a NEW login only. Must report `exists` and change nothing if the email already has one. */
  createLogin(email: string, password: string): Promise<CreateLoginResult>;
  linkUser(memberId: string, userId: string): Promise<void>;
};

export function codesMatch(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The owner that setup is for: the first-made active owner, only while no owner has a linked login. */
export function pendingOwner(owners: Member[]): Member | null {
  const active = owners.filter((o) => o.active && o.role === "owner");
  if (active.length === 0 || active.some((o) => o.user_id)) return null;
  return [...active].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))[0] ?? null;
}

export async function runOwnerSetup(
  deps: SetupDeps,
  input: { code: string; password: string; repeat: string },
): Promise<SetupResult> {
  if (!deps.setupCode) return { status: "not_configured" };
  const owner = pendingOwner(await deps.listOwners());
  if (!owner) return { status: "closed" };
  if (!codesMatch(input.code, deps.setupCode)) return { status: "bad_code" };
  if (input.password.length < MIN_PASSWORD) return { status: "weak_password" };
  if (input.password !== input.repeat) return { status: "mismatch" };

  const created = await deps.createLogin(owner.email, input.password);
  if (!created.ok) return created.exists ? { status: "exists" } : { status: "failed" };
  await deps.linkUser(owner.id, created.userId);
  return { status: "created", userId: created.userId };
}

export const SETUP_MESSAGES: Record<Exclude<SetupResult["status"], "created">, string> = {
  closed: "Already set up. Sign in with your password.",
  bad_code: "Setup code is not right.",
  weak_password: `Password must be at least ${MIN_PASSWORD} characters.`,
  mismatch: "The two passwords are not the same.",
  exists: "This email already has a login. Sign in with that password.",
  not_configured: "Setup is not connected yet. The setup code is missing on the server.",
  failed: "Could not create the login right now. Try again in a minute.",
};
