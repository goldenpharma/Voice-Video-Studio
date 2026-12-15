/**
 * Voice Studio rules without any wiring (pure; safe for the browser and tests).
 * Providers mirror worker/studio_worker/voice/*.py (capabilities table in the Phase 4 plan).
 */
import { isMostlyTamil, spokenLength } from "@/lib/script-length";
import { formatINR } from "@/lib/format";
import type { BudgetLevel } from "@/lib/budget-status";
import type { SecretName } from "@/lib/secret-names";

export type VoiceProvider = "kokoro" | "chatterbox" | "elevenlabs" | "google_chirp" | "sarvam";
export type VoiceLanguage = "en-US" | "ta";
export type Slider = "speed" | "stability" | "similarity" | "style";

export type ProviderInfo = {
  label: string;
  sliders: Slider[];
  maxChars: number;
  languages: VoiceLanguage[];
  compute: "cpu" | "gpu";
  paid: boolean;
  priceKey: string | null;
  key: SecretName | null;
};

export const PROVIDERS: Record<VoiceProvider, ProviderInfo> = {
  kokoro: { label: "Kokoro", sliders: ["speed"], maxChars: 1700, languages: ["en-US"], compute: "gpu", paid: false, priceKey: null, key: null },
  chatterbox: { label: "Your voice", sliders: ["speed", "style", "stability"], maxChars: 600, languages: ["en-US"], compute: "gpu", paid: false, priceKey: null, key: null },
  elevenlabs: {
    label: "ElevenLabs",
    sliders: ["speed", "stability", "similarity", "style"],
    maxChars: 1700,
    languages: ["en-US"],
    compute: "cpu",
    paid: true,
    priceKey: "elevenlabs.tts",
    key: "elevenlabs_api_key",
  },
  google_chirp: { label: "Google", sliders: ["speed"], maxChars: 1700, languages: ["en-US", "ta"], compute: "cpu", paid: true, priceKey: "google.chirp3", key: "google_api_key" },
  sarvam: { label: "Sarvam", sliders: ["speed"], maxChars: 1400, languages: ["ta"], compute: "cpu", paid: true, priceKey: "sarvam.tts", key: "sarvam_api_key" },
};

export function isVoiceProvider(v: unknown): v is VoiceProvider {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(PROVIDERS, v);
}

export const LANGUAGE_LABELS: Record<VoiceLanguage, string> = { "en-US": "English (United States)", ta: "Tamil" };
export const CATEGORIES = ["Commentary", "Documentary", "Storytelling", "Short videos", "Announcer", "Conversational", "Tamil"] as const;

export type VoiceSettings = { speed: number; stability: number; similarity: number; style: number; pause: number; fixPronunciations: boolean };

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { speed: 1, stability: 50, similarity: 75, style: 0, pause: 0.35, fixPronunciations: true };

export const SLIDERS: Record<Slider, { label: string; min: number; max: number; step: number }> = {
  speed: { label: "Speed", min: 0.7, max: 1.3, step: 0.05 },
  stability: { label: "Stability", min: 0, max: 100, step: 1 },
  similarity: { label: "Similarity", min: 0, max: 100, step: 1 },
  style: { label: "Style exaggeration", min: 0, max: 100, step: 1 },
};

const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

export function cleanSettings(raw: Partial<Record<keyof VoiceSettings, unknown>> | null | undefined): VoiceSettings {
  const r = raw ?? {};
  return {
    speed: Math.round(clamp(r.speed, 0.7, 1.3, 1) * 100) / 100,
    stability: Math.round(clamp(r.stability, 0, 100, 50)),
    similarity: Math.round(clamp(r.similarity, 0, 100, 75)),
    style: Math.round(clamp(r.style, 0, 100, 0)),
    pause: Math.round(clamp(r.pause, 0.2, 0.8, 0.35) * 100) / 100,
    fixPronunciations: r.fixPronunciations === undefined ? true : Boolean(r.fixPronunciations),
  };
}

/**
 * Which worker pool a voice job with a speech check runs on. Tamil is checked with the large speech model, which
 * took about 2 minutes a paragraph on the CPU pool (11/12/2026); on the GPU it takes seconds. English keeps the
 * provider's own pool.
 */
export function voiceJobCompute(provider: VoiceProvider, language: string): "cpu" | "gpu" {
  return language === "ta" ? "gpu" : PROVIDERS[provider].compute;
}

// ------------------------------------------------------------------ script stats

export const MAX_SCRIPT_CHARS = 60_000;
/** Caspian ≈179 words per minute (build decisions). */
export const DEFAULT_WPM = 179;

export function scriptStats(text: string, wpm = DEFAULT_WPM): { chars: number; words: number; seconds: number } {
  const chars = text.trim().length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  // A Tamil script is timed by characters, not English words a minute (spokenLength).
  const seconds = isMostlyTamil(text) ? spokenLength(text, wpm).seconds : wpm > 0 ? Math.round((words / wpm) * 60) : 0;
  return { chars, words, seconds };
}

// ------------------------------------------------------------------ pronunciations

export type Pronunciation = { id?: string; written: string; spoken: string; channel_id?: string | null };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces each written form (whole word, any case) with its spoken form; longest first. */
export function applyPronunciations(text: string, list: Pronunciation[]): string {
  const rows = [...list].filter((p) => p.written.trim() && p.spoken.trim()).sort((a, b) => b.written.length - a.written.length);
  let out = text;
  for (const p of rows) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(p.written.trim())}(?![\\p{L}\\p{N}])`, "giu");
    out = out.replace(re, p.spoken.trim());
  }
  return out;
}

// ------------------------------------------------------------------ money

export type VoicePrices = Record<string, { inrPerChar: number; freeChars: number }>;

/** Price per character in ₹ from a price_table row (₹ price wins; else $ × rate). */
export function inrPerChar(row: { price_inr: number | string | null; price_usd: number | string | null } | undefined, usdInr: number): number {
  if (!row) return 0;
  const inr = row.price_inr === null ? NaN : Number(row.price_inr);
  if (Number.isFinite(inr)) return inr;
  const usd = row.price_usd === null ? NaN : Number(row.price_usd);
  return Number.isFinite(usd) ? usd * usdInr : 0;
}

/** Room for one automatic redo of a paragraph that fails its check (the worker never sends more than this). */
export const REDO_ROOM = 1.2;

export type VoiceCostPlan = {
  paid: boolean;
  chars: number;
  /** Shown before it runs ("About ₹24"). */
  estimateInr: number;
  /** Reserved against the cap: the estimate with room for one automatic redo. */
  reserveInr: number;
  /** Characters the worker may send (null = no limit, free voices). */
  charBudget: number | null;
  pricing: { inr_per_char: number; free_chars: number };
  needsConfirm: boolean;
};

export function planVoiceCost(opts: { provider: VoiceProvider; chars: number; prices: VoicePrices; freeCharsLeft?: number; confirmOverInr: number }): VoiceCostPlan {
  const info = PROVIDERS[opts.provider];
  const chars = Math.max(0, Math.round(opts.chars));
  if (!info.paid || !info.priceKey) {
    return { paid: false, chars, estimateInr: 0, reserveInr: 0, charBudget: null, pricing: { inr_per_char: 0, free_chars: 0 }, needsConfirm: false };
  }
  const price = opts.prices[info.priceKey]?.inrPerChar ?? 0;
  // Only Google Chirp has free characters each month. The browser gets one "free left" number for the whole
  // screen, so it must never lower another provider's price (11/12/2026: Sarvam showed "About ₹0").
  const free = opts.provider === "google_chirp" ? Math.max(0, Math.floor(opts.freeCharsLeft ?? 0)) : 0;
  const cost = (n: number) => Math.max(0, n - free) * price;
  const charBudget = Math.ceil(chars * REDO_ROOM);
  const estimateInr = Math.round(cost(chars) * 100) / 100;
  const reserveInr = Math.round(cost(charBudget) * 100) / 100;
  return { paid: true, chars, estimateInr, reserveInr, charBudget, pricing: { inr_per_char: price, free_chars: free }, needsConfirm: estimateInr >= opts.confirmOverInr };
}

/** The line shown above Generate for paid voices: red at the cap, amber at the warning level (80%). */
export function budgetLine(level: BudgetLevel, percent: number, capInr: number | null): { tone: "red" | "amber"; text: string } | null {
  if (capInr === null) return null;
  if (level === "stopped") return { tone: "red", text: capReachedText(capInr) };
  if (level === "warn") return { tone: "amber", text: `You have used ${Math.floor(percent)}% of this month's ${formatINR(capInr)} limit. Paid voices stop at the limit.` };
  return null;
}

export function capReachedText(capInr: number): string {
  return `This month's ${formatINR(capInr)} limit is reached. Use a free voice or ask the owner to raise the limit.`;
}

export function costLabel(plan: Pick<VoiceCostPlan, "paid" | "estimateInr">): string {
  return plan.paid ? `About ${formatINR(plan.estimateInr)}` : "Free";
}

// ------------------------------------------------------------------ takes and chunks

export type ChunkStatus = "waiting" | "making" | "checking" | "good" | "check" | "failed" | "changed";
export type TakeStatus = "draft" | "making" | "review" | "ready" | "failed";

export const CHUNK_LABELS: Record<ChunkStatus, { label: string; tone: "grey" | "indigo" | "green" | "amber" | "red" }> = {
  waiting: { label: "Waiting", tone: "grey" },
  making: { label: "Making", tone: "indigo" },
  checking: { label: "Checking", tone: "indigo" },
  good: { label: "Good", tone: "green" },
  check: { label: "Check this", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
  changed: { label: "Changed — Redo", tone: "amber" },
};

export type ChunkView = {
  idx: number;
  paragraph: number;
  text: string;
  status: ChunkStatus;
  accepted: boolean;
  hasAudio: boolean;
  duration: number | null;
  heard: string | null;
  matchPercent: number | null;
  note: string | null;
  attempt: number;
};

/** A take is ready when every chunk is Good or accepted; review while any needs a look. */
export function takeStatusFrom(chunks: Pick<ChunkView, "status" | "accepted" | "hasAudio">[], joined: boolean): TakeStatus {
  if (chunks.some((c) => c.status === "waiting" || c.status === "making" || c.status === "checking")) return "making";
  if (chunks.length && joined && chunks.every((c) => c.status === "good" || (c.status === "check" && c.accepted))) return "ready";
  return "review";
}

export const PREVIEW_SENTENCE: Record<VoiceLanguage, string> = {
  "en-US": "In two thousand seven, one phone changed everything. This is how it happened, and why nobody saw it coming.",
  ta: "வணக்கம். இது ஒரு குரல் மாதிரி. இந்த குரலில் உங்கள் வீடியோவை கேளுங்கள்.",
};

/** Colour for a voice's orb, from its name (same name, same colour). */
export function orbColour(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 55%)`;
}

// ------------------------------------------------------------------ your own voice (rule 9)

/** The exact sentence the owner ticks before a voice is cloned. Stored with who ticked it and when. */
export const CONSENT_SENTENCE = "This is my voice or I have written permission";

export const SAMPLE_TYPES = ["wav", "mp3", "m4a", "webm", "ogg"] as const;
export const SAMPLE_MAX_BYTES = 25 * 1024 * 1024;

/** Lines the owner reads when recording (about 30 seconds at a calm pace). */
export const RECORD_SCRIPT =
  "Hello, and welcome back to the channel. Today I am going to tell you a story about a phone that everyone loved, and then nobody wanted. " +
  "It started with a simple idea: make it smaller, make it faster, and make it last all day. For a while it worked. " +
  "But the market moved quickly, and the company did not. By the end, the shops were full of boxes that nobody opened.";

export function checkSampleFile(fileName: string, bytes: number): { ok: true; ext: string } | { ok: false; error: string } {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  if (!(SAMPLE_TYPES as readonly string[]).includes(ext)) return { ok: false, error: "Use a WAV, MP3 or M4A file." };
  if (!Number.isFinite(bytes) || bytes <= 0) return { ok: false, error: "This file is empty." };
  if (bytes > SAMPLE_MAX_BYTES) return { ok: false, error: "This file is too big. Use a recording of 20–60 seconds (under 25 MB)." };
  return { ok: true, ext };
}
