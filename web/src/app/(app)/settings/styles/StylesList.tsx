"use client";

import { useState, useTransition } from "react";
import { Button, Card, Pill, inputClass, useToast } from "@/components/ui";
import { PROMPT_TAIL, type StylePreset } from "@/lib/ai-core";
import { checkContent } from "@/lib/content-check";
import { ContentCheckLine } from "@/components/content/ContentCheckLine";
import { resetStyleAction, saveStyleAction } from "./actions";

const TILE_TINTS = ["from-indigo-500/30", "from-amber-500/30", "from-emerald-500/30", "from-rose-500/30", "from-sky-500/30", "from-violet-500/30"];

/** One card per style: sample tile (a name card until real samples exist, A11.6), wording, On/Off, Save, Reset. */
export function StylesList({ styles }: { styles: StylePreset[] }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">Every AI prompt ends with: “{PROMPT_TAIL}”, so frames never carry words or labels.</p>
      <ul className="grid gap-3 lg:grid-cols-2">
        {styles.map((s, k) => (
          <li key={s.slug}>
            <StyleCard style={s} tint={TILE_TINTS[k % TILE_TINTS.length]!} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function StyleCard({ style, tint }: { style: StylePreset; tint: string }) {
  const toast = useToast();
  const [wording, setWording] = useState(style.wording);
  const [enabled, setEnabled] = useState(style.enabled);
  const [pending, start] = useTransition();
  const check = checkContent(wording, { ai: true });
  const changed = wording !== style.wording || enabled !== style.enabled;
  return (
    <Card className="space-y-3" data-testid={`style-${style.slug}`}>
      <div className="flex items-center gap-3">
        <div className={`flex h-16 w-28 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br ${tint} to-transparent px-2 text-center text-xs font-medium`} aria-hidden>
          {style.name}
        </div>
        <div className="min-w-0">
          <p className="font-medium">{style.name}</p>
          <Pill tone={enabled ? "green" : "grey"}>{enabled ? "On" : "Off"}</Pill>
        </div>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Style wording</span>
        <textarea className={`${inputClass} min-h-20 py-2`} value={wording} maxLength={400} onChange={(e) => setWording(e.target.value)} />
      </label>
      <ContentCheckLine check={check} />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Show this style when painting
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          loading={pending}
          disabled={!changed || check.blocked}
          onClick={() =>
            start(async () => {
              const r = await saveStyleAction(style.slug, { wording, enabled });
              toast(r.ok ? (r.message ?? "Saved.") : r.error, r.ok ? "ok" : "error");
            })
          }
        >
          Save
        </Button>
        <Button
          variant="ghost"
          disabled={pending || wording === style.seed_wording}
          onClick={() =>
            start(async () => {
              const r = await resetStyleAction(style.slug);
              if (r.ok && r.data) setWording(r.data.wording);
              toast(r.ok ? (r.message ?? "Reset.") : r.error, r.ok ? "ok" : "error");
            })
          }
        >
          Reset to starting wording
        </Button>
      </div>
    </Card>
  );
}
