import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ACCESS_SECONDS,
  CODE_SECONDS,
  REFRESH_SECONDS,
  checkAuthRequest,
  deriveSigningKey,
  exchange,
  isAllowedRedirect,
  issueCode,
  readAccessToken,
  readClient,
  redirectMatches,
  redirectWithCode,
  registerClient,
  resourceMetadata,
  serverMetadata,
  unauthorizedHeader,
} from "@/lib/mcp/oauth-core";
import { safeNext } from "@/lib/login-next";

const key = deriveSigningKey(randomBytes(32));
const otherKey = deriveSigningKey(randomBytes(32));
const ISS = "https://studio.example.com";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const MEMBER = "11111111-2222-4333-8444-555555555555";
const verifier = "v".repeat(64);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const later = (s: number) => new Date(Date.now() + s * 1000);

function client(uris = [CLAUDE]) {
  const r = registerClient({ redirect_uris: uris, client_name: "Claude" }, key);
  if (!r.ok) throw new Error("registration refused");
  return r.clientId;
}

function code(clientId = client(), redirect = CLAUDE) {
  const check = checkAuthRequest({ client_id: clientId, redirect_uri: redirect, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "s1" }, key);
  if (!check.ok) throw new Error("request refused");
  return { clientId, code: issueCode(check.request, MEMBER, ISS, key), request: check.request };
}

describe("connector sign-in: who may connect", () => {
  it("accepts only Claude's own return addresses", () => {
    expect(isAllowedRedirect(CLAUDE)).toBe(true);
    expect(isAllowedRedirect("http://localhost:3118/callback")).toBe(true);
    expect(isAllowedRedirect("http://127.0.0.1:9/callback")).toBe(true);
    for (const bad of ["https://evil.example/cb", "https://claude.ai.evil.example/api/mcp/auth_callback", "http://localhost:1/other", "https://localhost/callback", "http://user@localhost/callback", "not a url"]) {
      expect(isAllowedRedirect(bad)).toBe(false);
    }
    expect(registerClient({ redirect_uris: ["https://evil.example/cb"] }, key).ok).toBe(false);
    expect(registerClient({ redirect_uris: [CLAUDE, "https://evil.example/cb"] }, key).ok).toBe(false);
    expect(registerClient({}, key).ok).toBe(false);
  });

  it("ignores the port for a this-computer address only", () => {
    expect(redirectMatches("http://localhost/callback", "http://localhost:51234/callback")).toBe(true);
    expect(redirectMatches("http://localhost/callback", "http://127.0.0.1:51234/callback")).toBe(false);
    expect(redirectMatches(CLAUDE, "https://claude.com/api/mcp/auth_callback")).toBe(false);
  });

  it("a client id cannot be made up or changed", () => {
    const id = client();
    expect(readClient(id, key)?.redirectUris).toEqual([CLAUDE]);
    expect(readClient(id, otherKey)).toBeNull();
    expect(readClient(id.slice(0, -2) + "xx", key)).toBeNull();
    expect(readClient("ssc_e30.AAAA", key)).toBeNull();
  });
});

describe("connector sign-in: the request", () => {
  it("never sends anyone to an address the client did not register", () => {
    const r = checkAuthRequest({ client_id: client(), redirect_uri: "https://evil.example/cb", response_type: "code", code_challenge: challenge, code_challenge_method: "S256" }, key);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.redirectTo).toBeUndefined();
    const unknown = checkAuthRequest({ client_id: "nope", redirect_uri: CLAUDE, response_type: "code", code_challenge: challenge, code_challenge_method: "S256" }, key);
    expect(unknown.ok ? "" : unknown.redirectTo).toBeUndefined();
  });

  it("needs PKCE with S256", () => {
    const base = { client_id: client(), redirect_uri: CLAUDE, response_type: "code", state: "abc" };
    for (const q of [base, { ...base, code_challenge: challenge }, { ...base, code_challenge: challenge, code_challenge_method: "plain" }]) {
      const r = checkAuthRequest(q, key);
      expect(r.ok).toBe(false);
      expect(r.ok ? "" : r.redirectTo).toContain("error=invalid_request");
      expect(r.ok ? "" : r.redirectTo).toContain("state=abc");
    }
  });

  it("sends the code and state back to Claude", () => {
    const c = code();
    const u = new URL(redirectWithCode(c.request, c.code));
    expect(u.origin + u.pathname).toBe(CLAUDE);
    expect(u.searchParams.get("state")).toBe("s1");
    expect(u.searchParams.get("code")).toBe(c.code);
  });
});

describe("connector sign-in: tokens", () => {
  it("swaps a code for tokens that name the member", () => {
    const c = code();
    const r = exchange({ grant_type: "authorization_code", code: c.code, client_id: c.clientId, redirect_uri: CLAUDE, code_verifier: verifier }, ISS, key);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tokens.expires_in).toBe(ACCESS_SECONDS);
    expect(readAccessToken(`Bearer ${r.tokens.access_token}`, ISS, key)).toBe(MEMBER);
  });

  it("refuses a wrong proof, client, address, key, or an old code", () => {
    const c = code();
    const good = { grant_type: "authorization_code", code: c.code, client_id: c.clientId, redirect_uri: CLAUDE, code_verifier: verifier };
    expect(exchange({ ...good, code_verifier: "w".repeat(64) }, ISS, key).ok).toBe(false);
    expect(exchange({ ...good, code_verifier: undefined }, ISS, key).ok).toBe(false);
    expect(exchange({ ...good, client_id: client(["http://localhost/callback"]) }, ISS, key).ok).toBe(false);
    expect(exchange({ ...good, redirect_uri: "https://claude.com/api/mcp/auth_callback" }, ISS, key).ok).toBe(false);
    expect(exchange(good, "https://other.example.com", key).ok).toBe(false);
    expect(exchange(good, ISS, otherKey).ok).toBe(false);
    expect(exchange(good, ISS, key, later(CODE_SECONDS + 5)).ok).toBe(false);
    expect(exchange({ ...good, grant_type: "password" }, ISS, key)).toEqual({ ok: false, error: "unsupported_grant_type" });
  });

  it("each kind of token only works as itself", () => {
    const c = code();
    const r = exchange({ grant_type: "authorization_code", code: c.code, client_id: c.clientId, code_verifier: verifier }, ISS, key);
    if (!r.ok) throw new Error("exchange failed");
    expect(readAccessToken(`Bearer ${r.tokens.refresh_token}`, ISS, key)).toBeNull();
    expect(readAccessToken(`Bearer ${c.code}`, ISS, key)).toBeNull();
    expect(exchange({ grant_type: "refresh_token", refresh_token: r.tokens.access_token }, ISS, key).ok).toBe(false);
    expect(readAccessToken(r.tokens.access_token, ISS, key)).toBeNull();
    expect(readAccessToken(null, ISS, key)).toBeNull();
  });

  it("access runs out after an hour, and a refresh token renews it for 30 days", () => {
    const c = code();
    const r = exchange({ grant_type: "authorization_code", code: c.code, client_id: c.clientId, code_verifier: verifier }, ISS, key);
    if (!r.ok) throw new Error("exchange failed");
    expect(readAccessToken(`Bearer ${r.tokens.access_token}`, ISS, key, later(ACCESS_SECONDS + 5))).toBeNull();
    expect(readAccessToken(`Bearer ${r.tokens.access_token}`, "https://other.example.com", key)).toBeNull();
    const again = exchange({ grant_type: "refresh_token", refresh_token: r.tokens.refresh_token, client_id: c.clientId }, ISS, key, later(ACCESS_SECONDS + 5));
    expect(again.ok).toBe(true);
    if (again.ok) expect(readAccessToken(`Bearer ${again.tokens.access_token}`, ISS, key, later(ACCESS_SECONDS + 10))).toBe(MEMBER);
    expect(exchange({ grant_type: "refresh_token", refresh_token: r.tokens.refresh_token }, ISS, key, later(REFRESH_SECONDS + 5))).toEqual({ ok: false, error: "invalid_grant" });
    expect(exchange({ grant_type: "refresh_token", refresh_token: "junk" }, ISS, key)).toEqual({ ok: false, error: "invalid_grant" });
  });
});

describe("connector sign-in: what Claude reads first", () => {
  it("points at this studio's own addresses", () => {
    expect(resourceMetadata(ISS)).toMatchObject({ resource: `${ISS}/api/mcp`, authorization_servers: [ISS] });
    const m = serverMetadata(ISS);
    expect(m.issuer).toBe(ISS);
    expect(m.code_challenge_methods_supported).toEqual(["S256"]);
    expect(m.registration_endpoint).toBe(`${ISS}/api/oauth/register`);
    expect(unauthorizedHeader(ISS)).toContain(`resource_metadata="${ISS}/.well-known/oauth-protected-resource/api/mcp"`);
  });
});

describe("return address after sign-in", () => {
  it("only ever goes back to the connect page", () => {
    expect(safeNext("/oauth/authorize?client_id=x")).toBe("/oauth/authorize?client_id=x");
    for (const bad of ["/settings", "//evil.example", "https://evil.example/oauth/authorize?x=1", "/oauth/authorize", "/oauth/authorizex?x=1", null, 5]) expect(safeNext(bad)).toBeNull();
  });
});
