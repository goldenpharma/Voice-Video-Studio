import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/*
 * Sign-in for the Claude connector (OAuth 2.1 with PKCE), kept without any database table:
 * every client id, sign-in code and token is a small signed note that only this server can make.
 * A token names the member; the member is looked up again on every call, so removing a member
 * from the team cuts their connector off at once. No secret is ever logged or sent to the browser.
 */

export const ACCESS_SECONDS = 60 * 60;
export const REFRESH_SECONDS = 30 * 24 * 60 * 60;
export const CODE_SECONDS = 120;
export const SCOPE = "studio";

/** Where Claude sends people back after sign-in (hosted apps), from Claude's connector documentation. */
export const HOSTED_REDIRECTS: readonly string[] = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

/** True for Claude's own return addresses: the hosted one, or Claude Code's on this computer (any port). */
export function isAllowedRedirect(uri: string): boolean {
  if (HOSTED_REDIRECTS.includes(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" || u.username || u.password || u.hash) return false;
  return (u.hostname === "localhost" || u.hostname === "127.0.0.1") && u.pathname === "/callback";
}

/** Same address, ignoring the port for a this-computer address (Claude Code picks a new port each time). */
export function redirectMatches(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  if (!isAllowedRedirect(registered) || !isAllowedRedirect(asked)) return false;
  if (HOSTED_REDIRECTS.includes(registered) || HOSTED_REDIRECTS.includes(asked)) return false;
  const a = new URL(registered);
  const b = new URL(asked);
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

/** The signing key for connector notes, derived from the studio's key-encryption key (never used directly). */
export function deriveSigningKey(master: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "sidfiy-studio/claude-connector/v1", 32));
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

type Kind = "client" | "code" | "access" | "refresh";
const PREFIX: Record<Kind, string> = { client: "ssc", code: "ssk", access: "ssa", refresh: "ssr" };

function seal(kind: Kind, payload: Record<string, unknown>, key: Buffer): string {
  const body = b64(JSON.stringify(payload));
  const mac = createHmac("sha256", key).update(`${PREFIX[kind]}.${body}`).digest();
  return `${PREFIX[kind]}_${body}.${b64(mac)}`;
}

function open(kind: Kind, token: string | null | undefined, key: Buffer): Record<string, unknown> | null {
  if (typeof token !== "string" || token.length > 4096 || !token.startsWith(`${PREFIX[kind]}_`)) return null;
  const rest = token.slice(PREFIX[kind].length + 1);
  const dot = rest.indexOf(".");
  if (dot < 1) return null;
  const body = rest.slice(0, dot);
  const given = Buffer.from(rest.slice(dot + 1), "base64url");
  const want = createHmac("sha256", key).update(`${PREFIX[kind]}.${body}`).digest();
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const v: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const seconds = (now: Date) => Math.floor(now.getTime() / 1000);
const alive = (p: Record<string, unknown>, now: Date) => typeof p.exp === "number" && p.exp > seconds(now);

// ---------------------------------------------------------------- client registration

export type Client = { redirectUris: string[]; name: string };

/** Registers Claude as a client. Only Claude's own return addresses are accepted, so no other site can ask people to sign in. */
export function registerClient(body: unknown, key: Buffer, now = new Date()): { ok: true; clientId: string; client: Client } | { ok: false; error: string } {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 10 || !uris.every(isAllowedRedirect)) return { ok: false, error: "invalid_redirect_uri" };
  const name = typeof b.client_name === "string" ? b.client_name.slice(0, 80) : "Claude";
  const clientId = seal("client", { r: uris, n: name, iat: seconds(now) }, key);
  return { ok: true, clientId, client: { redirectUris: uris, name } };
}

export function readClient(clientId: string | null | undefined, key: Buffer): Client | null {
  const p = open("client", clientId, key);
  if (!p || !Array.isArray(p.r) || !p.r.every((u) => typeof u === "string" && isAllowedRedirect(u))) return null;
  return { redirectUris: p.r as string[], name: typeof p.n === "string" ? p.n : "Claude" };
}

// ---------------------------------------------------------------- the sign-in request

export type AuthRequest = { clientId: string; redirectUri: string; codeChallenge: string; state: string | null; resource: string | null };

export type AuthCheck = { ok: true; request: AuthRequest; client: Client } | { ok: false; error: string; redirectTo?: string };

const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;

/** Checks the sign-in request Claude sent. A bad client or return address is never redirected to. */
export function checkAuthRequest(q: Record<string, string | undefined>, key: Buffer): AuthCheck {
  const client = readClient(q.client_id, key);
  if (!client) return { ok: false, error: "This connection request is not from a known app. Remove the connector in Claude and add it again." };
  const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : "");
  if (!redirectUri || !client.redirectUris.some((r) => redirectMatches(r, redirectUri))) {
    return { ok: false, error: "This connection request has a return address that does not belong to Claude." };
  }
  const back = (error: string) => {
    const u = new URL(redirectUri);
    u.searchParams.set("error", error);
    if (q.state) u.searchParams.set("state", q.state);
    return { ok: false as const, error, redirectTo: u.toString() };
  };
  if (q.response_type !== "code") return back("unsupported_response_type");
  if (!q.code_challenge || !CHALLENGE.test(q.code_challenge) || (q.code_challenge_method ?? "plain") !== "S256") return back("invalid_request");
  return {
    ok: true,
    client,
    request: { clientId: q.client_id!, redirectUri, codeChallenge: q.code_challenge, state: q.state ?? null, resource: q.resource ?? null },
  };
}

/** The one-time sign-in code handed back to Claude after the member presses Allow (good for two minutes). */
export function issueCode(req: AuthRequest, memberId: string, issuer: string, key: Buffer, now = new Date()): string {
  return seal("code", { m: memberId, c: hashOf(req.clientId), r: req.redirectUri, ch: req.codeChallenge, iss: issuer, exp: seconds(now) + CODE_SECONDS }, key);
}

export function redirectWithCode(req: AuthRequest, code: string): string {
  const u = new URL(req.redirectUri);
  u.searchParams.set("code", code);
  if (req.state) u.searchParams.set("state", req.state);
  return u.toString();
}

export function redirectWithError(req: AuthRequest, error: string): string {
  const u = new URL(req.redirectUri);
  u.searchParams.set("error", error);
  if (req.state) u.searchParams.set("state", req.state);
  return u.toString();
}

function hashOf(v: string): string {
  return createHash("sha256").update(v).digest("base64url");
}

/** PKCE (S256): the verifier Claude kept must hash to the challenge it sent at the start. */
export function pkceMatches(verifier: string | undefined, challenge: string): boolean {
  if (!verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(hashOf(verifier));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- tokens

export type TokenSet = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string };
export type TokenResult = { ok: true; tokens: TokenSet; memberId: string } | { ok: false; error: "invalid_grant" | "invalid_request" | "invalid_client" | "unsupported_grant_type" };

function tokensFor(memberId: string, clientHash: string, issuer: string, key: Buffer, now: Date): TokenSet {
  const base = { m: memberId, c: clientHash, iss: issuer };
  return {
    access_token: seal("access", { ...base, exp: seconds(now) + ACCESS_SECONDS }, key),
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: seal("refresh", { ...base, exp: seconds(now) + REFRESH_SECONDS }, key),
    scope: SCOPE,
  };
}

/** The token endpoint: swaps a sign-in code (with its PKCE proof) or a refresh token for fresh tokens. */
export function exchange(form: Record<string, string | undefined>, issuer: string, key: Buffer, now = new Date()): TokenResult {
  if (form.grant_type === "authorization_code") {
    const p = open("code", form.code, key);
    if (!p || !alive(p, now) || p.iss !== issuer) return { ok: false, error: "invalid_grant" };
    if (!form.client_id || !readClient(form.client_id, key) || p.c !== hashOf(form.client_id)) return { ok: false, error: "invalid_client" };
    if (typeof p.r !== "string" || (form.redirect_uri !== undefined && form.redirect_uri !== p.r)) return { ok: false, error: "invalid_grant" };
    if (typeof p.ch !== "string" || !pkceMatches(form.code_verifier, p.ch)) return { ok: false, error: "invalid_grant" };
    if (typeof p.m !== "string") return { ok: false, error: "invalid_grant" };
    return { ok: true, memberId: p.m, tokens: tokensFor(p.m, p.c as string, issuer, key, now) };
  }
  if (form.grant_type === "refresh_token") {
    const p = open("refresh", form.refresh_token, key);
    if (!p || !alive(p, now) || p.iss !== issuer || typeof p.m !== "string" || typeof p.c !== "string") return { ok: false, error: "invalid_grant" };
    if (form.client_id && p.c !== hashOf(form.client_id)) return { ok: false, error: "invalid_grant" };
    return { ok: true, memberId: p.m, tokens: tokensFor(p.m, p.c, issuer, key, now) };
  }
  return { ok: false, error: form.grant_type ? "unsupported_grant_type" : "invalid_request" };
}

/** The member id in a good access token for this address, or nothing. */
export function readAccessToken(header: string | null, issuer: string, key: Buffer, now = new Date()): string | null {
  if (!header || !/^Bearer /i.test(header)) return null;
  const p = open("access", header.slice(7).trim(), key);
  if (!p || !alive(p, now) || p.iss !== issuer || typeof p.m !== "string") return null;
  return p.m;
}

// ---------------------------------------------------------------- discovery documents

export const MCP_PATH = "/api/mcp";

export function resourceMetadata(origin: string) {
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Sidfiy Studio",
  };
}

export function serverMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
  };
}

export function unauthorizedHeader(origin: string): string {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${MCP_PATH}", scope="${SCOPE}"`;
}
