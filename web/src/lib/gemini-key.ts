import "server-only";
import { getSecret, secretStatus } from "@/lib/secrets";
import { geminiKeyFrom, geminiRefusalText, type GeminiKeyName } from "@/lib/gemini-key-core";

/**
 * Auto video A4: the key the Gemini photo check uses (the separate Gemini key when saved, else the Google Cloud key),
 * and Settings → Keys → Test for it. The test lists Gemini's models (a free metadata call, no model is run, so it
 * stays light on Vercel). The key goes in a header, never in the address, an error or a log.
 */

const MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";
const TIMEOUT_MS = 12_000;

export async function geminiKeyName(): Promise<GeminiKeyName | null> {
  return geminiKeyFrom(await secretStatus().catch(() => []));
}

const LABEL: Record<GeminiKeyName, string> = { gemini_api_key: "your Gemini key", google_api_key: "your Google Cloud key" };

export async function testGeminiKey(fetchImpl: typeof fetch = fetch): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const name = await geminiKeyName();
  if (!name) return { ok: false, message: "Not connected yet — add your key in Settings" };
  const key = await getSecret(name).catch(() => null);
  if (!key) return { ok: false, message: "Not connected yet — add your key in Settings" };
  let res: Response;
  try {
    res = await fetchImpl(MODELS_URL, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch {
    return { ok: false, message: "Gemini did not answer. Try again in a minute." };
  }
  if (res.ok) return { ok: true, message: `Gemini answered. The photo check will use ${LABEL[name]}.` };
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { ok: false, message: geminiRefusalText(res.status, json, name) };
}
