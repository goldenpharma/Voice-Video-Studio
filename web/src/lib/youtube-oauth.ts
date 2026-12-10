import "server-only";
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { studioDb } from "@/lib/supabase/service";
import { getSecret, loadEncryptionKey, removeSecret, saveSecret } from "@/lib/secrets";
import { youtubeTokenName } from "@/lib/secret-names";
import { appBaseUrl } from "@/lib/env";
import { countUnits } from "@/lib/youtube";
import { getChannelById, getChannelBySlug } from "@/lib/channels";
import type { Member } from "@/lib/members";
import {
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  YT_API,
  apiErrorCode,
  authUrl,
  channelMismatch,
  readMyChannel,
  readPlaylistIds,
  readScheduled,
  readTokenAnswer,
  readVideoCheck,
  tokenErrorCode,
  type ScheduledItem,
  type VideoCheck,
  CONNECT_MESSAGES,
  type ConnectCode,
} from "@/lib/youtube-oauth-core";

/**
 * Google sign-in per channel profile (owner only) and the YouTube calls the studio makes on Vercel: token refresh,
 * the channel's scheduled videos (cached 10 minutes, for the 6-hour rule) and "Check on YouTube" after it goes live.
 * Rule 8: the refresh token is stored sealed in studio.secrets (yt_refresh_<slug>), read only here, and never
 * returned, logged or sent to the browser. Access tokens are made per use and only travel sealed to the worker.
 */

type Fetch = typeof fetch;
const TIMEOUT_MS = 12_000;
const STATE_TTL_MS = 10 * 60_000;
const CACHE_MS = 10 * 60_000;

export const NOT_CONNECTED_KEY = "Not connected yet — add your key in Settings";

export function redirectUri(): string {
  return `${appBaseUrl()}/api/youtube/callback`;
}

/** The Google sign-in client from Settings → Keys (null until the owner adds both parts). */
export async function oauthClient(): Promise<{ id: string; secret: string } | null> {
  const [id, secret] = await Promise.all([getSecret("google_oauth_client_id").catch(() => null), getSecret("google_oauth_client_secret").catch(() => null)]);
  return id && secret ? { id, secret } : null;
}

// ---------------------------------------------------------------- the signed state parameter

function stateKey(): Buffer {
  return Buffer.from(hkdfSync("sha256", loadEncryptionKey(), Buffer.alloc(0), Buffer.from("dhamaka-yt-state", "utf8"), 32));
}

export type StatePayload = { slug: string; member: string; exp: number; nonce: string };

export function signState(p: Omit<StatePayload, "nonce" | "exp">, now = Date.now(), key = stateKey()): string {
  const payload: StatePayload = { ...p, exp: now + STATE_TTL_MS, nonce: randomBytes(9).toString("base64url") };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function timingSafeEqualText(a: string, b: string): boolean {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function verifyState(state: string, now = Date.now(), key = stateKey()): StatePayload | null {
  const [body, sig] = String(state ?? "").split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", key).update(body).digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as StatePayload;
    if (typeof p.slug !== "string" || typeof p.member !== "string" || !(p.exp > now)) return null;
    return p;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- connect, callback, disconnect (owner only)

export type ConnectResult = { ok: true; url: string; nonce: string } | { ok: false; error: string; reason?: "not_connected" };

/** The state's nonce is also kept in this short-lived, http-only cookie; the callback needs both to match (single use). */
export const STATE_NONCE_COOKIE = "yt_oauth_nonce";

export async function connectUrl(member: Member, slug: string): Promise<ConnectResult> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can connect channels." };
  const channel = await getChannelBySlug(slug);
  if (!channel) return { ok: false, error: "That channel is not here." };
  const client = await oauthClient();
  if (!client) return { ok: false, error: NOT_CONNECTED_KEY, reason: "not_connected" };
  const state = signState({ slug: channel.slug, member: member.id });
  return { ok: true, url: authUrl(client.id, redirectUri(), state), nonce: verifyState(state)!.nonce };
}

async function post(url: string, form: Record<string, string>, fetchImpl: Fetch): Promise<{ status: number; json: unknown } | null> {
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  } catch {
    return null;
  }
}

async function get(path: string, params: Record<string, string>, token: string, fetchImpl: Fetch): Promise<{ status: number; json: unknown } | null> {
  const u = new URL(`${YT_API}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  try {
    const res = await fetchImpl(u, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    return { status: res.status, json: await res.json().catch(() => null) };
  } catch {
    return null;
  }
}

export type CallbackResult =
  | { ok: true; slug: string; channelTitle: string; code: ConnectCode; mismatch: boolean }
  | { ok: false; slug: string | null; code: ConnectCode; error: string };

/** Google sends the owner back here with a one-time code: swap it for a refresh token and store it sealed. */
export async function handleCallback(
  member: Member,
  q: { code?: string | null; state?: string | null; error?: string | null; cookieNonce?: string | null },
  fetchImpl: Fetch = fetch,
): Promise<CallbackResult> {
  const signed = q.state ? verifyState(q.state) : null;
  // Single use: the nonce cookie set at "Connect" must match, and the route clears it on every callback.
  const st = signed && q.cookieNonce && timingSafeEqualText(signed.nonce, q.cookieNonce) ? signed : null;
  if (!st) return { ok: false, slug: null, code: "expired", error: CONNECT_MESSAGES.expired };
  if (member.role !== "owner" || st.member !== member.id) return { ok: false, slug: st.slug, code: "owner_only", error: CONNECT_MESSAGES.owner_only };
  if (q.error || !q.code) return { ok: false, slug: st.slug, code: "cancelled", error: CONNECT_MESSAGES.cancelled };
  const channel = await getChannelBySlug(st.slug);
  if (!channel) return { ok: false, slug: null, code: "no_channel_here", error: CONNECT_MESSAGES.no_channel_here };
  const client = await oauthClient();
  if (!client) return { ok: false, slug: st.slug, code: "not_connected", error: NOT_CONNECTED_KEY };

  const tok = await post(GOOGLE_TOKEN_URL, { code: q.code, client_id: client.id, client_secret: client.secret, redirect_uri: redirectUri(), grant_type: "authorization_code" }, fetchImpl);
  const answer = tok && tok.status === 200 ? readTokenAnswer(tok.json) : null;
  if (!answer) return { ok: false, slug: st.slug, code: "rejected", error: CONNECT_MESSAGES.rejected };
  if (!answer.refreshToken) return { ok: false, slug: st.slug, code: "no_refresh", error: CONNECT_MESSAGES.no_refresh };

  const me = await get("channels", { part: "snippet,contentDetails", mine: "true" }, answer.accessToken, fetchImpl);
  await countUnits(1);
  const yt = me && me.status === 200 ? readMyChannel(me.json) : null;
  if (!yt) return { ok: false, slug: st.slug, code: "no_youtube", error: CONNECT_MESSAGES.no_youtube };

  await saveSecret(youtubeTokenName(channel.slug), answer.refreshToken, member.id);
  const now = new Date().toISOString();
  const { error } = await studioDb()
    .from("youtube_connections")
    .upsert(
      { channel_id: channel.id, google_account_email: null, youtube_channel_id: yt.id, youtube_channel_title: yt.title, connected_by: member.id, connected_at: now, last_ok_at: now, scheduled_cache: [], scheduled_cache_at: null },
      { onConflict: "channel_id" },
    );
  if (error) return { ok: false, slug: st.slug, code: "save_failed", error: CONNECT_MESSAGES.save_failed };
  return { ok: true, slug: channel.slug, channelTitle: yt.title, code: channelMismatch(channel.youtube_channel_id, yt.id) ? "mismatch" : "connected", mismatch: channelMismatch(channel.youtube_channel_id, yt.id) };
}

export async function disconnect(member: Member, slug: string, fetchImpl: Fetch = fetch): Promise<{ ok: true } | { ok: false; error: string }> {
  if (member.role !== "owner") return { ok: false, error: "Only the owner can disconnect channels." };
  const channel = await getChannelBySlug(slug);
  if (!channel) return { ok: false, error: "That channel is not here." };
  const name = youtubeTokenName(channel.slug);
  const token = await getSecret(name).catch(() => null);
  if (token) await post(GOOGLE_REVOKE_URL, { token }, fetchImpl); // best effort
  await removeSecret(name).catch(() => undefined);
  await studioDb().from("youtube_connections").delete().eq("channel_id", channel.id);
  return { ok: true };
}

// ---------------------------------------------------------------- what the screens may see (never the token)

export type ConnectionView = {
  clientReady: boolean;
  connected: boolean;
  youtubeChannelId: string | null;
  youtubeChannelTitle: string | null;
  connectedAt: string | null;
  mismatch: boolean;
  profileChannelId: string | null;
};

type ConnRow = {
  channel_id: string;
  youtube_channel_id: string | null;
  youtube_channel_title: string | null;
  connected_at: string;
  last_ok_at: string | null;
  scheduled_cache: ScheduledItem[] | null;
  scheduled_cache_at: string | null;
};

async function connRow(channelId: string): Promise<ConnRow | null> {
  const { data } = await studioDb()
    .from("youtube_connections")
    .select("channel_id, youtube_channel_id, youtube_channel_title, connected_at, last_ok_at, scheduled_cache, scheduled_cache_at")
    .eq("channel_id", channelId)
    .maybeSingle();
  return (data as ConnRow | null) ?? null;
}

export async function connectionView(channelId: string): Promise<ConnectionView> {
  const [channel, row, client] = await Promise.all([getChannelById(channelId), connRow(channelId).catch(() => null), oauthClient().catch(() => null)]);
  const has = row && channel ? Boolean(await getSecret(youtubeTokenName(channel.slug)).catch(() => null)) : false;
  return {
    clientReady: Boolean(client),
    connected: Boolean(row && has),
    youtubeChannelId: row?.youtube_channel_id ?? null,
    youtubeChannelTitle: row?.youtube_channel_title ?? null,
    connectedAt: row?.connected_at ?? null,
    mismatch: channelMismatch(channel?.youtube_channel_id, row?.youtube_channel_id),
    profileChannelId: channel?.youtube_channel_id ?? null,
  };
}

export async function isConnected(channelId: string): Promise<boolean> {
  return (await connectionView(channelId).catch(() => null))?.connected ?? false;
}

// ---------------------------------------------------------------- tokens and API calls

export type TokenResult = { ok: true; token: string } | { ok: false; code: "not_connected" | "yt_auth" | "failed" };

/** A fresh access token for this channel (a light call on Vercel). Server only; never sent to the browser. */
export async function accessTokenFor(channelSlug: string, fetchImpl: Fetch = fetch): Promise<TokenResult> {
  const [client, refresh] = await Promise.all([oauthClient(), getSecret(youtubeTokenName(channelSlug)).catch(() => null)]);
  if (!client || !refresh) return { ok: false, code: "not_connected" };
  const r = await post(GOOGLE_TOKEN_URL, { client_id: client.id, client_secret: client.secret, refresh_token: refresh, grant_type: "refresh_token" }, fetchImpl);
  if (!r) return { ok: false, code: "failed" };
  const a = r.status === 200 ? readTokenAnswer(r.json) : null;
  if (!a) return { ok: false, code: tokenErrorCode(r.json) };
  return { ok: true, token: a.accessToken };
}

/** This channel's videos waiting for their publish time on YouTube (cached 10 minutes). Empty when not connected. */
export async function scheduledOnYouTube(channelId: string, fetchImpl: Fetch = fetch, now = new Date()): Promise<ScheduledItem[]> {
  const channel = await getChannelById(channelId);
  const row = await connRow(channelId).catch(() => null);
  if (!channel || !row) return [];
  if (row.scheduled_cache_at && now.getTime() - Date.parse(row.scheduled_cache_at) < CACHE_MS) {
    return (Array.isArray(row.scheduled_cache) ? row.scheduled_cache : []).filter((x) => Date.parse(x.publish_at) > now.getTime());
  }
  const tok = await accessTokenFor(channel.slug, fetchImpl);
  if (!tok.ok) return (Array.isArray(row.scheduled_cache) ? row.scheduled_cache : []).filter((x) => Date.parse(x.publish_at) > now.getTime());
  let units = 0;
  try {
    const me = await get("channels", { part: "contentDetails", mine: "true" }, tok.token, fetchImpl);
    units += 1;
    type MeItems = { items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] };
    const uploads = me && me.status === 200 ? ((me.json as MeItems)?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads ?? null) : null;
    if (!uploads) return [];
    const list = await get("playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: "50" }, tok.token, fetchImpl);
    units += 1;
    const ids = list && list.status === 200 ? readPlaylistIds(list.json) : [];
    let items: ScheduledItem[] = [];
    if (ids.length) {
      const vids = await get("videos", { part: "snippet,status", id: ids.join(",") }, tok.token, fetchImpl);
      units += 1;
      items = vids && vids.status === 200 ? readScheduled(vids.json, now) : [];
    }
    await studioDb().from("youtube_connections").update({ scheduled_cache: items, scheduled_cache_at: now.toISOString(), last_ok_at: now.toISOString() }).eq("channel_id", channelId);
    return items;
  } finally {
    if (units) await countUnits(units, now);
  }
}

export type CheckResult = { ok: true; check: VideoCheck } | { ok: false; code: "not_connected" | "yt_auth" | "yt_quota" | "yt_rejected" | "failed" };

/** "Check on YouTube": videos.list (status, snippet, contentDetails) and captions.list with the channel's sign-in. */
export async function checkVideoOnYouTube(channelSlug: string, videoId: string, fetchImpl: Fetch = fetch): Promise<CheckResult> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return { ok: false, code: "failed" };
  const tok = await accessTokenFor(channelSlug, fetchImpl);
  if (!tok.ok) return { ok: false, code: tok.code };
  const v = await get("videos", { part: "status,snippet,contentDetails", id: videoId }, tok.token, fetchImpl);
  if (!v) return { ok: false, code: "failed" };
  if (v.status !== 200) return { ok: false, code: apiErrorCode(v.status, v.json) };
  const c = await get("captions", { part: "snippet", videoId }, tok.token, fetchImpl);
  await countUnits(51);
  return { ok: true, check: readVideoCheck(v.json, c && c.status === 200 ? c.json : { items: [] }) };
}
