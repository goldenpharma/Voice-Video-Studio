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
] as const;

export type SecretName = (typeof SECRET_NAMES)[number];

export function isSecretName(v: unknown): v is SecretName {
  return typeof v === "string" && (SECRET_NAMES as readonly string[]).includes(v);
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
  { id: "google", title: "Google Cloud", line: "Chirp 3 HD voices (1M characters a month free).", fields: [{ name: "google_api_key", label: "API key" }] },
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
];

export type SecretStatus = { name: SecretName; connected: boolean; last4: string | null; savedAt: string | null };
