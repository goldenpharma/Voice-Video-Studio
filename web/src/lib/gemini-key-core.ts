/**
 * Auto video A4: which key the Gemini photo check uses, and Google's refusals in plain words with the exact fix.
 * Pure (no server imports). The wording matches the worker's photo_check.py so the Test button and a real run say
 * the same thing. Google's error body is read for known words only (error.status, error.details[].reason) and
 * nothing from it is ever copied out.
 */

export type GeminiKeyName = "gemini_api_key" | "google_api_key";

/** The photo check uses the separate Gemini key when it is saved, else the Google Cloud key; null when neither is. */
export function geminiKeyFrom(statuses: { name: string; connected: boolean }[]): GeminiKeyName | null {
  if (statuses.some((s) => s.name === "gemini_api_key" && s.connected)) return "gemini_api_key";
  if (statuses.some((s) => s.name === "google_api_key" && s.connected)) return "google_api_key";
  return null;
}

const KNOWN_STATUSES = new Set(["PERMISSION_DENIED", "INVALID_ARGUMENT", "UNAUTHENTICATED", "RESOURCE_EXHAUSTED", "NOT_FOUND", "FAILED_PRECONDITION", "UNAVAILABLE", "INTERNAL"]);
const KNOWN_REASONS = new Set([
  "API_KEY_SERVICE_BLOCKED",
  "API_KEY_HTTP_REFERRER_BLOCKED",
  "API_KEY_IP_ADDRESS_BLOCKED",
  "API_KEY_ANDROID_APP_BLOCKED",
  "API_KEY_IOS_APP_BLOCKED",
  "SERVICE_DISABLED",
  "API_KEY_INVALID",
  "API_KEY_EXPIRED",
  "CONSUMER_SUSPENDED",
  "BILLING_DISABLED",
  "RATE_LIMIT_EXCEEDED",
  "RESOURCE_EXHAUSTED",
]);

/** (status, reason) from Google's JSON error, each kept only when it is a known word. */
export function googleErrorWords(json: unknown): { status: string; reason: string } {
  const err = (json && typeof json === "object" ? (json as { error?: unknown }).error : null) as { status?: unknown; message?: unknown; details?: unknown } | null;
  if (!err || typeof err !== "object") return { status: "", reason: "" };
  const status = typeof err.status === "string" && KNOWN_STATUSES.has(err.status) ? err.status : "";
  let reason = "";
  for (const d of Array.isArray(err.details) ? err.details : []) {
    const r = d && typeof d === "object" ? (d as { reason?: unknown }).reason : null;
    if (typeof r === "string" && KNOWN_REASONS.has(r)) {
      reason = r;
      break;
    }
  }
  if (!reason && typeof err.message === "string" && err.message.toLowerCase().includes("api key not valid")) reason = "API_KEY_INVALID";
  return { status, reason };
}

const CREDENTIALS = "In Google Cloud → APIs & Services → Credentials → this key";
const OR_GEMINI_KEY = "or add a separate Gemini key (from Google AI Studio) in Settings → Keys";

const REASON_TEXT: Record<string, string> = {
  API_KEY_SERVICE_BLOCKED: `Your Google key is limited to some Google services. ${CREDENTIALS} → API restrictions, add 'Generative Language API', ${OR_GEMINI_KEY}`,
  API_KEY_HTTP_REFERRER_BLOCKED: `Your Google key only works from certain websites. ${CREDENTIALS} → Application restrictions, choose None, ${OR_GEMINI_KEY}`,
  API_KEY_IP_ADDRESS_BLOCKED: `Your Google key only works from certain IP addresses, and the studio's worker has no fixed address. ${CREDENTIALS} → Application restrictions, choose None, ${OR_GEMINI_KEY}`,
  API_KEY_ANDROID_APP_BLOCKED: `Your Google key only works from certain apps. ${CREDENTIALS} → Application restrictions, choose None, ${OR_GEMINI_KEY}`,
  API_KEY_IOS_APP_BLOCKED: `Your Google key only works from certain apps. ${CREDENTIALS} → Application restrictions, choose None, ${OR_GEMINI_KEY}`,
  SERVICE_DISABLED: `Gemini is switched off for this key's project. In Google Cloud → APIs & Services → Library, turn on 'Generative Language API' for that project, ${OR_GEMINI_KEY}`,
  API_KEY_INVALID: "Google says this key is not valid. Copy it again and save it in Settings → Keys",
  API_KEY_EXPIRED: "Google says this key has expired. Make a new key and save it in Settings → Keys",
  CONSUMER_SUSPENDED: `Google has suspended this key's project. Check the project in Google Cloud, ${OR_GEMINI_KEY}`,
  BILLING_DISABLED: `Billing is switched off for this key's project, so Gemini will not answer. Turn billing on in Google Cloud, ${OR_GEMINI_KEY}`,
};

/** Plain words for a refused Gemini call. With the separate Gemini key, the "add a Gemini key" advice is left out. */
export function geminiRefusalText(httpStatus: number, json: unknown, key: GeminiKeyName = "google_api_key"): string {
  const { status, reason } = googleErrorWords(json);
  let text: string;
  if (REASON_TEXT[reason]) text = REASON_TEXT[reason]!;
  else if (reason === "RATE_LIMIT_EXCEEDED" || reason === "RESOURCE_EXHAUSTED" || status === "RESOURCE_EXHAUSTED" || httpStatus === 429) text = "Gemini's limit was reached. Try again later";
  else if (httpStatus === 401 || status === "UNAUTHENTICATED") text = REASON_TEXT.API_KEY_INVALID!;
  else if (httpStatus === 403 && status === "PERMISSION_DENIED")
    text = `Google refused this key for Gemini (permission denied). Check that 'Generative Language API' is turned on for the key's project and allowed for the key (${CREDENTIALS} → API restrictions), ${OR_GEMINI_KEY}`;
  else if (httpStatus === 403) text = `Google refused this key for Gemini (403). Check that 'Generative Language API' is allowed for the key (${CREDENTIALS} → API restrictions), ${OR_GEMINI_KEY}`;
  else if (httpStatus >= 500) text = `Gemini answered ${httpStatus}. Try again in a minute`;
  else text = `Gemini did not accept the request (${httpStatus})`;
  if (key === "gemini_api_key") text = text.replace("Your Google key", "Your Gemini key").replace(`, ${OR_GEMINI_KEY}`, "");
  return `${text}.`;
}
