/** Names of the keys the owner can save. Safe for the browser: names and labels only, never values. */
export const SECRET_NAMES = [
  "worker_url",
  "worker_shared_secret",
  "elevenlabs_api_key",
  "google_api_key",
  "google_oauth_client_id",
  "google_oauth_client_secret",
  "sarvam_api_key",
  "runpod_api_key",
  "anthropic_api_key",
  "notify_webhook_url",
  "gemini_api_key",
] as const;

export type SecretName = (typeof SECRET_NAMES)[number];

export function isSecretName(v: unknown): v is SecretName {
  return typeof v === "string" && (SECRET_NAMES as readonly string[]).includes(v);
}

/**
 * Phase 16: one YouTube sign-in per channel profile, stored sealed like the keys (rule 8) as yt_refresh_<slug>.
 * These are never listed in Settings → Keys and can only be saved by the Google sign-in callback.
 */
export type YoutubeTokenName = `yt_refresh_${string}`;
const YT_TOKEN = /^yt_refresh_[a-z0-9][a-z0-9-]{0,59}$/;

export function youtubeTokenName(channelSlug: string): YoutubeTokenName {
  const name = `yt_refresh_${channelSlug}`;
  if (!YT_TOKEN.test(name)) throw new Error("Bad channel name");
  return name as YoutubeTokenName;
}

export function isYoutubeTokenName(v: unknown): v is YoutubeTokenName {
  return typeof v === "string" && YT_TOKEN.test(v);
}

/** Anything the vault may hold: a key from the list, or a channel's YouTube sign-in. */
export type VaultName = SecretName | YoutubeTokenName;
export function isVaultName(v: unknown): v is VaultName {
  return isSecretName(v) || isYoutubeTokenName(v);
}

/** One card per service in Settings → Keys. */
export const KEY_CARDS: { id: string; title: string; line: string; fields: { name: SecretName; label: string }[] }[] = [
  {
    id: "worker",
    title: "Worker (Modal)",
    line: "The rented computer that makes voices and videos.",
    fields: [
      { name: "worker_url", label: "Worker address" },
      { name: "worker_shared_secret", label: "Shared secret" },
    ],
  },
  { id: "elevenlabs", title: "ElevenLabs", line: "Paid voices and music.", fields: [{ name: "elevenlabs_api_key", label: "API key" }] },
  { id: "google", title: "Google Cloud", line: "Chirp 3 HD voices in English and Tamil (1M characters a month free), YouTube search, and the Gemini photo check when no separate Gemini key is saved.", fields: [{ name: "google_api_key", label: "API key" }] },
  {
    id: "gemini",
    title: "Gemini key (optional)",
    line: "A key from Google AI Studio just for the Gemini photo check. When it is saved, the photo check uses it instead of the Google Cloud key above.",
    fields: [{ name: "gemini_api_key", label: "Gemini key" }],
  },
  {
    id: "google_oauth",
    title: "Google sign-in (YouTube)",
    line: "Lets the studio connect your YouTube channels later.",
    fields: [
      { name: "google_oauth_client_id", label: "Client ID" },
      { name: "google_oauth_client_secret", label: "Client secret" },
    ],
  },
  { id: "sarvam", title: "Sarvam", line: "Tamil voices, paid per use.", fields: [{ name: "sarvam_api_key", label: "API key" }] },
  { id: "runpod", title: "RunPod", line: "Short AI video clips, paid per use.", fields: [{ name: "runpod_api_key", label: "API key" }] },
  { id: "anthropic", title: "Claude API", line: "Research, scripts and scene plans, on its own credit meter.", fields: [{ name: "anthropic_api_key", label: "API key" }] },
  {
    id: "alerts",
    title: "Alerts link (optional)",
    line: "A Telegram, Discord or Slack style link. When a video from a prompt stops or is ready, a short message is sent here too.",
    fields: [{ name: "notify_webhook_url", label: "Alert link" }],
  },
];

export type SecretStatus = { name: SecretName; connected: boolean; last4: string | null; savedAt: string | null };
