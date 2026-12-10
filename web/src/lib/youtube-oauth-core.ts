/**
 * Google sign-in for YouTube (one per channel profile) and the few YouTube Data API answers the studio reads.
 * Pure — no keys, no network. The refresh token never leaves the server (rule 8); nothing here returns it.
 */

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const YT_API = "https://www.googleapis.com/youtube/v3";

/** Upload and read access only (the plan: youtube.upload and youtube.readonly). */
export const YT_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"] as const;

/** The Google sign-in page: offline access (a refresh token) and the account chooser, so the owner picks the brand account. */
export function authUrl(clientId: string, redirectUri: string, state: string): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set("client_id", clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", YT_SCOPES.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent select_account");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

export type TokenAnswer = { accessToken: string; refreshToken: string | null; expiresIn: number; scope: string };

export function readTokenAnswer(json: unknown): TokenAnswer | null {
  const o = (json ?? {}) as Record<string, unknown>;
  if (typeof o.access_token !== "string" || !o.access_token) return null;
  return {
    accessToken: o.access_token,
    refreshToken: typeof o.refresh_token === "string" && o.refresh_token ? o.refresh_token : null,
    expiresIn: Number.isFinite(Number(o.expires_in)) ? Number(o.expires_in) : 3600,
    scope: typeof o.scope === "string" ? o.scope : "",
  };
}

/** Google's token error → the studio's error code. invalid_grant = the sign-in was revoked or expired. */
export function tokenErrorCode(json: unknown): "yt_auth" | "failed" {
  const e = String(((json ?? {}) as { error?: unknown }).error ?? "");
  return e === "invalid_grant" || e === "unauthorized_client" || e === "invalid_client" ? "yt_auth" : "failed";
}

export type MyChannel = { id: string; title: string; uploadsPlaylist: string | null };

/** channels.list?mine=true&part=snippet,contentDetails → the signed-in account's channel. */
export function readMyChannel(json: unknown): MyChannel | null {
  const items = ((json as { items?: unknown[] })?.items ?? []) as {
    id?: string;
    snippet?: { title?: string };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
  }[];
  const c = items[0];
  if (!c?.id || !/^[A-Za-z0-9_-]{10,40}$/.test(c.id)) return null;
  return { id: c.id, title: String(c.snippet?.title ?? "").slice(0, 200), uploadsPlaylist: c.contentDetails?.relatedPlaylists?.uploads ?? null };
}

/** The connected channel is not the one this profile is for (only when the profile has a saved ID). */
export function channelMismatch(savedId: string | null | undefined, connectedId: string | null | undefined): boolean {
  return Boolean(savedId && connectedId && savedId.trim() !== connectedId.trim());
}

/** YouTube API error → error code (quota, sign-in, refused, other). */
export function apiErrorCode(status: number, json: unknown): "yt_quota" | "yt_auth" | "yt_rejected" | "failed" {
  const reasons = (((json as { error?: { errors?: { reason?: string }[] } })?.error?.errors ?? []) as { reason?: string }[]).map((e) => e.reason ?? "");
  if (reasons.some((r) => r === "quotaExceeded" || r === "dailyLimitExceeded" || r === "uploadLimitExceeded")) return "yt_quota";
  if (status === 401) return "yt_auth";
  if (status === 400 || status === 403) return "yt_rejected";
  return "failed";
}

export type ScheduledItem = { video_id: string; title: string; publish_at: string };

/** playlistItems.list → video IDs (newest uploads first). */
export function readPlaylistIds(json: unknown): string[] {
  const items = ((json as { items?: unknown[] })?.items ?? []) as { contentDetails?: { videoId?: string }; snippet?: { resourceId?: { videoId?: string } } }[];
  return items.map((i) => i.contentDetails?.videoId ?? i.snippet?.resourceId?.videoId ?? "").filter((x) => /^[A-Za-z0-9_-]{11}$/.test(x));
}

/** videos.list part=snippet,status → the ones still waiting for their publish time (private + publishAt in the future). */
export function readScheduled(json: unknown, now: Date): ScheduledItem[] {
  const items = ((json as { items?: unknown[] })?.items ?? []) as { id?: string; snippet?: { title?: string }; status?: { publishAt?: string; privacyStatus?: string } }[];
  const out: ScheduledItem[] = [];
  for (const v of items) {
    const at = v.status?.publishAt ? Date.parse(v.status.publishAt) : NaN;
    if (!v.id || !Number.isFinite(at) || at <= now.getTime()) continue;
    out.push({ video_id: v.id, title: String(v.snippet?.title ?? "").slice(0, 200), publish_at: new Date(at).toISOString() });
  }
  return out;
}

/** "1:02:03" or "9:21" → seconds. */
function stamp(s: string): number | null {
  const parts = s.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((a, n) => a * 60 + n, 0);
}

/** Chapters YouTube would show from a description: first at 0:00, at least three, each at least 10 seconds. */
export function chaptersFromDescription(desc: string): { count: number; ok: boolean } {
  const times: number[] = [];
  for (const line of desc.split("\n")) {
    const m = /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\s+\S/.exec(line);
    if (m) {
      const t = stamp(m[1]!);
      if (t !== null) times.push(t);
    }
  }
  const ok = times.length >= 3 && times[0] === 0 && times.every((t, i) => i === 0 || t - times[i - 1]! >= 10);
  return { count: times.length, ok };
}

export type VideoCheck = {
  found: boolean;
  isPublic: boolean;
  privacy: string;
  chapters: { count: number; ok: boolean };
  captions: boolean;
  language: string | null;
};

/** videos.list (status, snippet, contentDetails) + captions.list → what the API can see after it goes live. */
export function readVideoCheck(videos: unknown, captions: unknown): VideoCheck {
  const v = (((videos as { items?: unknown[] })?.items ?? []) as {
    status?: { privacyStatus?: string };
    snippet?: { description?: string; defaultAudioLanguage?: string; defaultLanguage?: string };
  }[])[0];
  if (!v) return { found: false, isPublic: false, privacy: "", chapters: { count: 0, ok: false }, captions: false, language: null };
  const tracks = ((captions as { items?: unknown[] })?.items ?? []) as { snippet?: { trackKind?: string } }[];
  return {
    found: true,
    privacy: String(v.status?.privacyStatus ?? ""),
    isPublic: v.status?.privacyStatus === "public",
    chapters: chaptersFromDescription(String(v.snippet?.description ?? "")),
    captions: tracks.some((t) => (t.snippet?.trackKind ?? "standard") !== "asr"),
    language: v.snippet?.defaultAudioLanguage ?? v.snippet?.defaultLanguage ?? null,
  };
}

/** Does the language YouTube reports match the channel's (en-US must not be en-GB)? */
export function languageMatches(want: "en-US" | "ta", got: string | null): boolean {
  if (!got) return false;
  const g = got.toLowerCase();
  return want === "ta" ? g === "ta" || g.startsWith("ta-") : g === "en-us" || g === "en";
}

// ---------------------------------------------------------------- what the Channels page says after the Google round trip

/** The callback only puts a short code in the address bar; the page shows the matching words (never text from Google). */
export const CONNECT_MESSAGES = {
  connected: "YouTube connected.",
  mismatch: "YouTube connected, but it is a different channel from this profile — connect the right account.",
  expired: "That sign-in link has expired. Press Connect YouTube again.",
  owner_only: "Only the owner can connect channels.",
  cancelled: "Google sign-in was cancelled. Press Connect YouTube to try again.",
  no_channel_here: "That channel is not here.",
  not_connected: "Not connected yet — add your key in Settings",
  rejected: "Google did not accept the sign-in. Check the client ID and secret in Settings, then try again.",
  no_refresh: "Google did not give lasting access. Remove the studio's access in your Google account, then connect again.",
  no_youtube: "This Google account has no YouTube channel. Connect again and pick the channel's brand account.",
  save_failed: "Could not save the connection. Try again.",
  disconnected: "YouTube disconnected.",
} as const;

export type ConnectCode = keyof typeof CONNECT_MESSAGES;

export function isConnectCode(v: unknown): v is ConnectCode {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(CONNECT_MESSAGES, v);
}
