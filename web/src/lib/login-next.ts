/** After sign-in, the only place the login page will send someone other than Home: the Claude connector's Allow page. */
export const CONNECT_PATH = "/oauth/authorize";

export function safeNext(next: unknown): string | null {
  if (typeof next !== "string" || next.length > 4000) return null;
  return next.startsWith(`${CONNECT_PATH}?`) && !next.includes("\\") && !/[\r\n]/.test(next) ? next : null;
}
