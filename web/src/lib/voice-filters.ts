import type { VoiceCard } from "@/lib/voices";
import { PROVIDERS, type VoiceProvider } from "@/lib/voice-core";

/** Voices page filters. Pure (browser + tests). */

export type VoiceTab = "all" | "free" | "paid" | "mine";
export type VoiceFilter = { tab: VoiceTab; q: string; language: string; accent: string; category: string };
export const NO_FILTER: VoiceFilter = { tab: "all", q: "", language: "", accent: "", category: "" };

/** Voices of paid services without a key are hidden (the grey "Not connected yet" card stands in for them). */
export function filterVoices(cards: VoiceCard[], f: VoiceFilter): VoiceCard[] {
  const needle = f.q.trim().toLowerCase();
  return cards.filter((v) => {
    if (!v.connected) return false;
    if (f.tab === "free" && v.isPaid) return false;
    if (f.tab === "paid" && !v.isPaid) return false;
    if (f.tab === "mine" && !v.isClone) return false;
    if (f.language && v.language !== f.language) return false;
    if (f.accent && v.accent !== f.accent) return false;
    if (f.category && v.category !== f.category) return false;
    if (needle && !`${v.name} ${v.style} ${v.accent} ${v.category} ${PROVIDERS[v.provider].label}`.toLowerCase().includes(needle)) return false;
    return true;
  });
}

export function isFiltered(f: VoiceFilter): boolean {
  return Boolean(f.q.trim() || f.language || f.accent || f.category || f.tab !== "all");
}

export function accentsOf(cards: VoiceCard[]): string[] {
  return [...new Set(cards.filter((c) => c.connected && c.accent).map((c) => c.accent))].sort((a, b) => a.localeCompare(b));
}

/** Paid services whose key is not saved (one grey card each at the end of the grid). */
export function unconnectedPaid(connections: Record<VoiceProvider, boolean>): VoiceProvider[] {
  return (Object.keys(PROVIDERS) as VoiceProvider[]).filter((p) => PROVIDERS[p].paid && !connections[p]);
}
