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
