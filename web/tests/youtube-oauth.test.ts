import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";

// Phase 16 task 6: Google sign-in per channel, with recorded Google/YouTube answers only (no real calls).
// The refresh token is stored sealed and never returned to the browser.

let db: FakeDb;
const vault = new Map<string, string>();
let member = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as { id: string; role: string; [k: string]: unknown };
const REFRESH = "1//refresh-SECRET-abc";
const ACCESS = "ya29.ACCESS-SECRET";
const KEY = Buffer.alloc(32, 7);

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/env", () => ({ appBaseUrl: () => "https://studio.example.com" }));
vi.mock("@/lib/youtube", () => ({ countUnits: vi.fn(async () => undefined) }));
vi.mock("@/lib/secrets", () => ({
  loadEncryptionKey: () => KEY,
  getSecret: vi.fn(async (n: string) => vault.get(n) ?? null),
  saveSecret: vi.fn(async (n: string, v: string) => void vault.set(n, v)),
  removeSecret: vi.fn(async (n: string) => void vault.delete(n)),
}));
const HG = { id: "c1", name: "Handset Graveyard", slug: "handset-graveyard", youtube_channel_id: "UChandset000000000000000" };
vi.mock("@/lib/channels", () => ({
  getChannelBySlug: vi.fn(async (s: string) => (s === HG.slug ? HG : null)),
  getChannelById: vi.fn(async (id: string) => (id === HG.id ? HG : null)),
}));
vi.mock("@/lib/api-member", () => ({ apiMember: vi.fn(async () => member) }));

const yo = await import("@/lib/youtube-oauth");
const connectRoute = await import("@/app/api/youtube/connect/route");
const callbackRoute = await import("@/app/api/youtube/callback/route");

type Call = { url: string; body: string; auth: string | null };
let calls: Call[] = [];

/** Recorded answers from Google's token endpoint and the YouTube Data API. */
function recorded(opts: { refresh?: boolean; channelId?: string; tokenStatus?: number } = {}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: String(init?.body ?? ""), auth: new Headers(init?.headers).get("authorization") });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      if (opts.tokenStatus && opts.tokenStatus !== 200) return json(opts.tokenStatus, { error: "invalid_grant" });
      return json(200, { access_token: ACCESS, expires_in: 3599, scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly", token_type: "Bearer", ...(opts.refresh === false ? {} : { refresh_token: REFRESH }) });
    }
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) return json(200, {});
    if (url.includes("/youtube/v3/channels")) {
      return json(200, { items: [{ id: opts.channelId ?? HG.youtube_channel_id, snippet: { title: opts.channelId ? "Computer World" : "Handset Graveyard" }, contentDetails: { relatedPlaylists: { uploads: "UUhandset" } } }] });
    }
    if (url.includes("/youtube/v3/playlistItems")) return json(200, { items: [{ contentDetails: { videoId: "vid00000001" } }, { contentDetails: { videoId: "vid00000002" } }] });
    if (url.includes("/youtube/v3/videos")) {
      return json(200, {
        items: [
          { id: "vid00000001", snippet: { title: "Every FAILED Phone OS" }, status: { privacyStatus: "private", publishAt: "2026-12-11T18:30:00Z" } },
          { id: "vid00000002", snippet: { title: "Old one" }, status: { privacyStatus: "public" } },
        ],
      });
    }
    return json(404, {});
  }) as typeof fetch;
}

beforeEach(() => {
  db = new FakeDb();
  vault.clear();
  vault.set("google_oauth_client_id", "client-123.apps.googleusercontent.com");
  vault.set("google_oauth_client_secret", "GOCSPX-client-secret");
  member = { ...member, id: "m1", role: "owner" };
  calls = [];
});

describe("the signed state", () => {
  it("round-trips, expires after 10 minutes and refuses a changed one", () => {
    const s = yo.signState({ slug: "handset-graveyard", member: "m1" }, 1_000_000, KEY);
    expect(yo.verifyState(s, 1_000_000 + 60_000, KEY)).toMatchObject({ slug: "handset-graveyard", member: "m1" });
    expect(yo.verifyState(s, 1_000_000 + 11 * 60_000, KEY)).toBeNull();
    const [body, sig] = s.split(".");
    const forged = Buffer.from(JSON.stringify({ slug: "computer-world", member: "m1", exp: 9e15, nonce: "x" })).toString("base64url");
    expect(yo.verifyState(`${forged}.${sig}`, 1_000_000, KEY)).toBeNull();
    expect(yo.verifyState(`${body}.AAAA`, 1_000_000, KEY)).toBeNull();
  });
});

/** The nonce cookie "Connect" sets for this state (single-use check, tidy-up item 15). */
const nonceOf = (s: string) => yo.verifyState(s)?.nonce ?? null;
/** What Google sends back after a real Connect: the code, the state, and the browser's nonce cookie. */
const signedIn = () => {
  const st = yo.signState({ slug: "handset-graveyard", member: "m1" });
  return { code: "4/code", state: st, cookieNonce: nonceOf(st) };
};

describe("connect", () => {
  it("is owner-only and shows Not connected yet without the Google sign-in client", async () => {
    expect(await yo.connectUrl({ ...member, role: "editor" } as never, "handset-graveyard")).toMatchObject({ ok: false, error: "Only the owner can connect channels." });
    vault.delete("google_oauth_client_secret");
    expect(await yo.connectUrl(member as never, "handset-graveyard")).toMatchObject({ ok: false, error: "Not connected yet — add your key in Settings" });
  });

  it("asks Google for upload and read access, offline, with the callback on the app", async () => {
    const r = await yo.connectUrl(member as never, "handset-graveyard");
    expect(r.ok).toBe(true);
    const u = new URL((r as { url: string }).url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("redirect_uri")).toBe("https://studio.example.com/api/youtube/callback");
    expect(u.searchParams.get("client_secret")).toBeNull();
  });

  it("the route sends an editor back with owner_only and the owner on to Google", async () => {
    member = { ...member, role: "editor" };
    let res = await connectRoute.GET(new Request("https://studio.example.com/api/youtube/connect?channel=handset-graveyard"));
    expect(res.headers.get("location")).toBe("https://studio.example.com/channels/handset-graveyard?yt=owner_only");
    member = { ...member, role: "owner" };
    res = await connectRoute.GET(new Request("https://studio.example.com/api/youtube/connect?channel=handset-graveyard"));
    expect(res.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\//);
    // The state's nonce is also set in a short-lived, http-only cookie scoped to the callback.
    const st = new URL(res.headers.get("location")!).searchParams.get("state")!;
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`yt_oauth_nonce=${nonceOf(st)}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/youtube\/callback/);
    expect(cookie).toMatch(/Max-Age=600/);
    vault.delete("google_oauth_client_id");
    res = await connectRoute.GET(new Request("https://studio.example.com/api/youtube/connect?channel=handset-graveyard"));
    expect(res.headers.get("location")).toBe("https://studio.example.com/channels/handset-graveyard?yt=not_connected");
  });
});

describe("callback", () => {
  const state = () => yo.signState({ slug: "handset-graveyard", member: "m1" });

  it("stores the refresh token sealed in the vault and returns only a short code — never a token", async () => {
    const r = await yo.handleCallback(member as never, signedIn(), recorded());
    expect(r).toMatchObject({ ok: true, code: "connected", channelTitle: "Handset Graveyard", mismatch: false });
    expect(vault.get("yt_refresh_handset-graveyard")).toBe(REFRESH);
    expect(JSON.stringify(r)).not.toContain(REFRESH);
    expect(JSON.stringify(r)).not.toContain(ACCESS);
    expect(db.rows("youtube_connections")[0]).toMatchObject({ channel_id: "c1", youtube_channel_id: HG.youtube_channel_id });
    expect(JSON.stringify(db.rows("youtube_connections"))).not.toContain(REFRESH);
    // The code is swapped on the server with the client secret.
    expect(calls[0]!.body).toContain("grant_type=authorization_code");
    expect(calls[1]!.auth).toBe(`Bearer ${ACCESS}`);
  });

  it("the route's redirect carries no token; the channel card's data has none either", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = recorded();
    try {
      const st = state();
      const res = await callbackRoute.GET(
        new Request(`https://studio.example.com/api/youtube/callback?code=4%2Fcode&state=${encodeURIComponent(st)}`, { headers: { cookie: `other=1; yt_oauth_nonce=${nonceOf(st)}` } }),
      );
      const loc = res.headers.get("location")!;
      expect(loc).toBe("https://studio.example.com/channels/handset-graveyard?yt=connected");
      expect(loc).not.toContain("ya29");
      // The only cookie is the nonce being cleared — never a token.
      const cookie = res.headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(/^yt_oauth_nonce=;/);
      expect(cookie).toMatch(/Max-Age=0/i);
      expect(cookie).not.toContain("ya29");
      expect(cookie).not.toContain(REFRESH);
    } finally {
      globalThis.fetch = realFetch;
    }
    const view = await yo.connectionView("c1");
    expect(view).toMatchObject({ connected: true, clientReady: true, youtubeChannelTitle: "Handset Graveyard" });
    expect(JSON.stringify(view)).not.toContain(REFRESH);
    expect(JSON.stringify(view)).not.toContain("GOCSPX");
  });

  it("warns when the Google account is a different channel from the profile", async () => {
    const r = await yo.handleCallback(member as never, signedIn(), recorded({ channelId: "UCcomputerworld000000000" }));
    expect(r).toMatchObject({ ok: true, code: "mismatch", mismatch: true, channelTitle: "Computer World" });
  });

  it("refuses an editor, a stale state, a cancelled sign-in and a sign-in without lasting access", async () => {
    const s = state();
    expect(await yo.handleCallback({ ...member, role: "editor" } as never, { code: "c", state: s, cookieNonce: nonceOf(s) }, recorded())).toMatchObject({ ok: false, code: "owner_only" });
    expect(await yo.handleCallback(member as never, { code: "c", state: "bad.state" }, recorded())).toMatchObject({ ok: false, code: "expired" });
    expect(await yo.handleCallback(member as never, { error: "access_denied", state: s, cookieNonce: nonceOf(s) }, recorded())).toMatchObject({ ok: false, code: "cancelled" });
    expect(await yo.handleCallback(member as never, { code: "c", state: s, cookieNonce: nonceOf(s) }, recorded({ refresh: false }))).toMatchObject({ ok: false, code: "no_refresh" });
    expect(vault.has("yt_refresh_handset-graveyard")).toBe(false);
  });

  it("the state is single use: without the nonce cookie from Connect, or with another one, it is refused", async () => {
    const s = state();
    expect(await yo.handleCallback(member as never, { code: "c", state: s }, recorded())).toMatchObject({ ok: false, code: "expired" });
    expect(await yo.handleCallback(member as never, { code: "c", state: s, cookieNonce: "someoneelse" }, recorded())).toMatchObject({ ok: false, code: "expired" });
    expect(await yo.handleCallback(member as never, { code: "c", state: s, cookieNonce: nonceOf(yo.signState({ slug: "handset-graveyard", member: "m1" })) }, recorded())).toMatchObject({ ok: false, code: "expired" });
    expect(calls).toHaveLength(0); // Google was never asked
    // Replaying a link after the callback cleared the cookie: the browser sends no nonce, so it is refused.
    const res = await callbackRoute.GET(new Request(`https://studio.example.com/api/youtube/callback?code=4%2Fcode&state=${encodeURIComponent(s)}`));
    expect(res.headers.get("location")).toBe("https://studio.example.com/channels?yt=expired");
    expect(vault.has("yt_refresh_handset-graveyard")).toBe(false);
  });
});

describe("after connecting", () => {
  beforeEach(async () => {
    await yo.handleCallback(member as never, signedIn(), recorded());
    calls = [];
  });

  it("makes a fresh access token from the sealed refresh token; an expired sign-in reads yt_auth", async () => {
    expect(await yo.accessTokenFor("handset-graveyard", recorded())).toEqual({ ok: true, token: ACCESS });
    expect(calls[0]!.body).toContain("grant_type=refresh_token");
    expect(await yo.accessTokenFor("handset-graveyard", recorded({ tokenStatus: 400 }))).toEqual({ ok: false, code: "yt_auth" });
    expect(await yo.accessTokenFor("computer-world", recorded())).toEqual({ ok: false, code: "not_connected" });
  });

  it("lists the channel's scheduled videos for the 6-hour rule and caches them 10 minutes", async () => {
    const now = new Date("2026-12-10T03:30:00Z");
    const items = await yo.scheduledOnYouTube("c1", recorded(), now);
    expect(items).toEqual([{ video_id: "vid00000001", title: "Every FAILED Phone OS", publish_at: "2026-12-11T18:30:00.000Z" }]);
    const n = calls.length;
    await yo.scheduledOnYouTube("c1", recorded(), new Date(now.getTime() + 5 * 60_000));
    expect(calls.length).toBe(n);
  });

  it("Disconnect is owner-only, revokes at Google and removes the sealed token", async () => {
    expect(await yo.disconnect({ ...member, role: "editor" } as never, "handset-graveyard", recorded())).toMatchObject({ ok: false });
    expect(await yo.disconnect(member as never, "handset-graveyard", recorded())).toEqual({ ok: true });
    expect(calls.some((c) => c.url.startsWith("https://oauth2.googleapis.com/revoke"))).toBe(true);
    expect(vault.has("yt_refresh_handset-graveyard")).toBe(false);
    expect(db.rows("youtube_connections")).toHaveLength(0);
    expect((await yo.connectionView("c1")).connected).toBe(false);
  });
});
