import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { logTransfer } from "@/lib/transfer-log";
import { secretStatus } from "@/lib/secrets";
import { PROVIDERS, isVoiceProvider, type VoiceLanguage, type VoiceProvider } from "@/lib/voice-core";

/** The voice library (studio.voices). Browser-safe cards only; sample and preview paths never leave the server. */

export const VOICE_COLUMNS =
  "id, provider, provider_voice_id, name, style, accent, language, category, is_paid, is_clone, sample_path, preview_path, consent_text, consent_by, consent_at, default_settings, enabled, created_by, created_at";

export type VoiceRow = {
  id: string;
  provider: VoiceProvider;
  provider_voice_id: string;
  name: string;
  style: string;
  accent: string;
  language: VoiceLanguage;
  category: string;
  is_paid: boolean;
  is_clone: boolean;
  sample_path: string | null;
  preview_path: string | null;
  consent_text: string | null;
  consent_by: string | null;
  consent_at: string | null;
  default_settings: Record<string, unknown> | null;
  enabled: boolean;
  created_by: string | null;
  created_at: string;
};

export type VoiceCard = {
  id: string;
  provider: VoiceProvider;
  name: string;
  style: string;
  accent: string;
  language: VoiceLanguage;
  category: string;
  isPaid: boolean;
  isClone: boolean;
  hasPreview: boolean;
  favourite: boolean;
  /** The paid provider's key is saved (free providers are always connected). */
  connected: boolean;
};

export type ProviderConnection = Record<VoiceProvider, boolean>;

/** Which voice services have their key saved (names only; values are never read here). */
export async function providerConnections(): Promise<ProviderConnection> {
  let saved = new Set<string>();
  try {
    saved = new Set((await secretStatus()).filter((s) => s.connected).map((s) => s.name));
  } catch {
    // Vault not readable: paid voices count as not connected.
  }
  const out = {} as ProviderConnection;
  for (const p of Object.keys(PROVIDERS) as VoiceProvider[]) {
    const key = PROVIDERS[p].key;
    out[p] = key ? saved.has(key) : true;
  }
  return out;
}

export function toCard(v: VoiceRow, favourites: Set<string>, conn: ProviderConnection): VoiceCard {
  return {
    id: v.id,
    provider: v.provider,
    name: v.name,
    style: v.style,
    accent: v.accent,
    language: v.language,
    category: v.category,
    isPaid: v.is_paid,
    isClone: v.is_clone,
    hasPreview: Boolean(v.preview_path),
    favourite: favourites.has(v.id),
    connected: conn[v.provider] ?? false,
  };
}

export async function getVoiceRow(id: string): Promise<VoiceRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("voices").select(VOICE_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the voice");
  const row = data as VoiceRow | null;
  return row && isVoiceProvider(row.provider) ? row : null;
}

/** Enabled voices as cards, favourites first then by name. Includes voices of services without a key (flagged). */
export async function listVoiceCards(memberId: string): Promise<VoiceCard[]> {
  const db = studioDb();
  const [voices, favs, conn] = await Promise.all([
    db.from("voices").select(VOICE_COLUMNS).eq("enabled", true).order("name", { ascending: true }).limit(500),
    db.from("voice_favourites").select("voice_id").eq("member_id", memberId),
    providerConnections(),
  ]);
  if (voices.error) throw new Error("Could not read voices");
  const favourites = new Set(((favs.data ?? []) as { voice_id: string }[]).map((f) => f.voice_id));
  const rows = ((voices.data ?? []) as VoiceRow[]).filter((v) => isVoiceProvider(v.provider));
  return rows
    .map((v) => toCard(v, favourites, conn))
    .sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name));
}

/** Voices that can be picked right now: enabled and, for paid services, with a key saved. */
export function usableVoices(cards: VoiceCard[]): VoiceCard[] {
  return cards.filter((c) => c.connected);
}

export async function setFavourite(memberId: string, voiceId: string, on: boolean): Promise<void> {
  const db = studioDb();
  if (on) {
    const { error } = await db.from("voice_favourites").upsert({ member_id: memberId, voice_id: voiceId }, { onConflict: "member_id,voice_id" });
    if (error) throw new Error("Could not save the favourite");
  } else {
    const { error } = await db.from("voice_favourites").delete().eq("member_id", memberId).eq("voice_id", voiceId);
    if (error) throw new Error("Could not remove the favourite");
  }
}

/** A short-lived link for a stored file by its storage path, if it still exists (signed for 1 hour). */
export async function signedUrlForPath(path: string | null, downloadName?: string): Promise<string | null> {
  if (!path) return null;
  const db = studioDb();
  const { data } = await db.from("media_files").select("id, deleted_at, expires_at").eq("path", path).maybeSingle();
  const row = data as { deleted_at: string | null; expires_at: string | null } | null;
  if (!row || row.deleted_at || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) return null;
  const s = downloadName ? await db.bucket().createSignedUrl(path, 3600, { download: downloadName }) : await db.bucket().createSignedUrl(path, 3600);
  if (s.error || !s.data) return null;
  await logTransfer({ who: "browser", path });
  return s.data.signedUrl;
}

/** Deletes stored files now (storage + their records). Used for a deleted take or a deleted clone. */
export async function deleteStoredFiles(paths: (string | null | undefined)[]): Promise<void> {
  const list = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  if (!list.length) return;
  const db = studioDb();
  await db.bucket().remove(list);
  await db.from("media_files").update({ deleted_at: new Date().toISOString() }).in("path", list);
}

export async function listPronunciations(channelId: string | null): Promise<{ id: string; written: string; spoken: string; channel_id: string | null }[]> {
  const { data, error } = await studioDb().from("pronunciations").select("id, written, spoken, channel_id").order("written", { ascending: true }).limit(500);
  if (error) return [];
  return ((data ?? []) as { id: string; written: string; spoken: string; channel_id: string | null }[]).filter((p) => p.channel_id === null || p.channel_id === channelId);
}
