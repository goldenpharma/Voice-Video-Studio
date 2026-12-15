"use client";

import { useMemo, useState } from "react";
import { Star } from "lucide-react";
import { Dialog, Pill, inputClass } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { VoiceCard } from "@/lib/voices";
import { PROVIDERS, type VoiceLanguage } from "@/lib/voice-core";
import { VoiceOrb } from "./VoiceOrb";

export function ProviderBadge({ paid }: { paid: boolean }) {
  return <Pill tone={paid ? "amber" : "green"}>{paid ? "Paid" : "Free"}</Pill>;
}

/** Pick a voice for the current language. Tamil shows the Sarvam and Google Tamil voices. */
export function VoicePickerDialog({
  open,
  onClose,
  voices,
  language,
  selectedId,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  voices: VoiceCard[];
  language: VoiceLanguage;
  selectedId: string | null;
  onPick: (v: VoiceCard) => void;
}) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return voices
      .filter((v) => v.language === language && v.connected)
      .filter((v) => !needle || `${v.name} ${v.style} ${v.accent} ${v.category}`.toLowerCase().includes(needle));
  }, [voices, language, q]);
  return (
    <Dialog open={open} onClose={onClose} title="Pick a voice">
      <input className={inputClass} placeholder="Search voices" aria-label="Search voices" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">No voice matches. Clear the search.</p>
      ) : (
        <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
          {list.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(v);
                  onClose();
                }}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800",
                  v.id === selectedId && "bg-indigo-600/10",
                )}
              >
                <VoiceOrb name={v.name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-sm font-medium">
                    {v.name}
                    {v.favourite ? <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" aria-label="Favourite" /> : null}
                  </span>
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {[v.style, v.accent].filter(Boolean).join(" • ")} · {v.isClone ? "Your voice" : PROVIDERS[v.provider].label}
                  </span>
                </span>
                <ProviderBadge paid={v.isPaid} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
