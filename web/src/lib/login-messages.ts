/** Plain-words messages for sign-in and setup. One message for wrong password and non-member (no hints). */
export const LOGIN_MESSAGES = {
  wrong: "Email or password is not right.",
  tooMany: "Too many tries. Wait a minute and try again.",
  checkInbox: "Check your inbox.",
  linkFailed: "Could not send the link. Use your password, or ask the owner to reset it.",
  notConfigured: "Sign-in is not connected yet. The studio's database settings are missing on the server.",
  signedOut: "You were signed out. Sign in with the email the owner added.",
  linkExpired: "That sign-in link did not work. Ask for a new one or use your password.",
  failed: "Could not sign in right now. Try again in a minute.",
} as const;

type AuthErrorLike = { code?: string | null; status?: number | null } | null | undefined;

export function isRateLimited(error: AuthErrorLike): boolean {
  if (!error) return false;
  return error.status === 429 || (typeof error.code === "string" && error.code.startsWith("over_"));
}

/**
 * Sign-in answers that could tell a stranger from a member ("wrong password", "check your inbox") never come back
 * sooner than this. Strangers are turned away before Supabase is asked, which is quicker than a member's real
 * password check, so without the wait the speed of the answer would show whether an email is a member.
 */
export const EVEN_ANSWER_MS = 1200;
/** Extra random wait (0 to this many ms) on top of EVEN_ANSWER_MS, so the answer time is not exact. */
export const EVEN_ANSWER_JITTER_MS = 300;

type EvenOpts = { now?: () => number; sleep?: (ms: number) => Promise<void>; random?: () => number; minMs?: number; jitterMs?: number };

/** Waits until at least EVEN_ANSWER_MS (+ jitter) has passed since `startedAt`, then returns `value`. */
export async function evenAnswer<T>(startedAt: number, value: T, opts: EvenOpts = {}): Promise<T> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  const target = (opts.minMs ?? EVEN_ANSWER_MS) + Math.floor(random() * (opts.jitterMs ?? EVEN_ANSWER_JITTER_MS));
  const wait = target - (now() - startedAt);
  if (wait > 0) await sleep(wait);
  return value;
}
