import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { startJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import type { JobRow } from "@/lib/jobs-core";
import type { Member } from "@/lib/members";
import { getSettings } from "@/lib/settings";
import { voiceMoney } from "@/lib/voice-money";
import { getVoiceRow, providerConnections, signedUrlForPath } from "@/lib/voices";
import { CATEGORIES, PREVIEW_SENTENCE, PROVIDERS, capReachedText, cleanSettings } from "@/lib/voice-core";

/** Voices library: 8-second previews (made once and kept) and the ElevenLabs "Refresh list". */

type Fail = { ok: false; error: string; reason?: "confirm" | "cap_reached" | "not_connected"; estimateInr?: number };

/** Plays the kept preview if there is one; otherwise starts voice.preview (paid voices: cost checked first). */
export async function previewVoice(
  member: Member,
  voiceId: string,
  confirmed: boolean,
): Promise<{ ok: true; url: string } | { ok: true; jobId: string } | Fail> {
  const voice = await getVoiceRow(voiceId);
  if (!voice || !voice.enabled) return { ok: false, error: "That voice is not here." };
  const kept = await signedUrlForPath(voice.preview_path);
  if (kept) return { ok: true, url: kept };
  if (voice.provider === "chatterbox" && !voice.sample_path) return { ok: false, error: "This voice is not ready yet." };
  const info = PROVIDERS[voice.provider];
  const conn = await providerConnections();
  if (info.paid && !conn[voice.provider]) return { ok: false, reason: "not_connected", error: NOT_CONNECTED_MESSAGE };

  const text = PREVIEW_SENTENCE[voice.language];
  const money = await voiceMoney(voice.provider, text.length, "voice.preview");
  if (money.blocked) return { ok: false, reason: "cap_reached", error: money.line?.text ?? capReachedText((await getSettings()).budget_cap_inr) };
  if (money.plan.needsConfirm && !confirmed) return { ok: false, reason: "confirm", error: "Please confirm the cost.", estimateInr: money.plan.estimateInr };

  const s = cleanSettings(voice.default_settings as Record<string, unknown> | null);
  const started = await startJob({
    type: "voice.preview",
    projectId: null,
    title: `Voice preview — ${voice.name}`,
    input: {
      voice_row_id: voice.id,
      provider: voice.provider,
      voice: voice.provider_voice_id,
      language: voice.language,
      text,
      settings: { speed: s.speed, stability: s.stability, similarity: s.similarity, style: s.style },
      ...(money.plan.paid ? { pricing: money.plan.pricing, char_budget: money.plan.charBudget } : {}),
    },
    files: voice.provider === "chatterbox" && voice.sample_path ? { sample: voice.sample_path } : undefined,
    keys: info.key ? [info.key] : [],
    compute: info.compute,
    spend: money.plan.paid ? money.spend : null,
    actor: { id: member.id, name: member.display_name || member.email },
  });
  if (!started.ok) {
    if (started.reason === "cap_reached") return { ok: false, reason: "cap_reached", error: started.videoCap ? started.message : capReachedText((await getSettings()).budget_cap_inr) };
    return { ok: false, reason: started.reason === "not_connected" ? "not_connected" : undefined, error: started.message };
  }
  return { ok: true, jobId: started.jobId };
}

/** The kept preview's play link (after a preview job finished). */
export async function previewUrl(voiceId: string): Promise<string | null> {
  const voice = await getVoiceRow(voiceId);
  return voice && voice.enabled ? signedUrlForPath(voice.preview_path) : null;
}

/** Owner: fetch the voices on the ElevenLabs account. */
export async function refreshRemoteVoices(owner: Member): Promise<{ ok: true; jobId: string } | Fail> {
  const conn = await providerConnections();
  if (!conn.elevenlabs) return { ok: false, reason: "not_connected", error: NOT_CONNECTED_MESSAGE };
  const started = await startJob({
    type: "voice.list_remote",
    projectId: null,
    title: "Fetching your ElevenLabs voices",
    input: { provider: "elevenlabs" },
    actor: { id: owner.id, name: owner.display_name || owner.email },
  });
  if (!started.ok) return { ok: false, reason: started.reason === "not_connected" ? "not_connected" : undefined, error: started.message };
  return { ok: true, jobId: started.jobId };
}

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * voice.list_remote finished: add or update the account's ElevenLabs voices; voices no longer on the account
 * are hidden (not deleted, so old takes keep their voice name).
 */
export async function onListRemoteComplete(_job: JobRow, result: Record<string, unknown>): Promise<void> {
  if (result.provider !== "elevenlabs" || !Array.isArray(result.voices)) return;
  const seen = new Map<string, Record<string, unknown>>();
  for (const raw of (result.voices as Record<string, unknown>[]).slice(0, 300)) {
    const id = clip(raw.voice_id, 100);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) continue;
    const category = (CATEGORIES as readonly string[]).includes(String(raw.category)) ? String(raw.category) : "Conversational";
    seen.set(id, {
      provider: "elevenlabs",
      provider_voice_id: id,
      name: clip(raw.name, 80) || "ElevenLabs voice",
      style: clip(raw.style, 60),
      accent: clip(raw.accent, 40),
      language: "en-US",
      category,
      is_paid: true,
      is_clone: false,
      enabled: true,
    });
  }
  const db = studioDb();
  if (seen.size) {
    const { error } = await db.from("voices").upsert([...seen.values()], { onConflict: "provider,provider_voice_id" });
    if (error) throw new Error("Could not save the ElevenLabs voices");
  }
  const { data } = await db.from("voices").select("id, provider_voice_id").eq("provider", "elevenlabs").eq("enabled", true);
  const gone = ((data ?? []) as { id: string; provider_voice_id: string }[]).filter((v) => !seen.has(v.provider_voice_id)).map((v) => v.id);
  if (gone.length) await db.from("voices").update({ enabled: false }).in("id", gone);
}

/** Settings → Test for a voice key (one word, or the ElevenLabs voice list). The words match the worker's TEST_WORDS. */
export const KEY_TEST_TEXT: Record<"google_chirp" | "sarvam", string> = { google_chirp: "Hello.", sarvam: "வணக்கம்." };
export type KeyTestProvider = "elevenlabs" | "google_chirp" | "sarvam";

export async function startKeyTest(owner: Member, provider: KeyTestProvider): Promise<{ ok: true; jobId: string } | Fail> {
  const info = PROVIDERS[provider];
  const conn = await providerConnections();
  if (!info.key || !conn[provider]) return { ok: false, reason: "not_connected", error: NOT_CONNECTED_MESSAGE };
  const money = provider === "elevenlabs" ? null : await voiceMoney(provider, KEY_TEST_TEXT[provider].length, "voice.key_test");
  if (money?.blocked) return { ok: false, reason: "cap_reached", error: money.line?.text ?? capReachedText((await getSettings()).budget_cap_inr) };
  const started = await startJob({
    type: "voice.key_test",
    projectId: null,
    title: `Testing the ${info.label} key`,
    input: { provider, ...(money?.plan.paid ? { pricing: money.plan.pricing, char_budget: money.plan.charBudget } : {}) },
    keys: [info.key],
    compute: "cpu",
    spend: money?.plan.paid && money.plan.reserveInr > 0 ? money.spend : null,
    actor: { id: owner.id, name: owner.display_name || owner.email },
  });
  if (!started.ok) {
    if (started.reason === "cap_reached") return { ok: false, reason: "cap_reached", error: started.videoCap ? started.message : capReachedText((await getSettings()).budget_cap_inr) };
    return { ok: false, reason: started.reason === "not_connected" ? "not_connected" : undefined, error: started.message };
  }
  return { ok: true, jobId: started.jobId };
}
