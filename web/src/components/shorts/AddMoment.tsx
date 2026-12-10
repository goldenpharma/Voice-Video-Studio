"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button, Card, TextField, useToast } from "@/components/ui";
import { addMomentAction } from "@/app/(app)/shorts/actions";
import { parseTime, snapWindow, type Pause } from "@/lib/shorts-core";
import { clock } from "@/lib/render-core";

/** "Add my own": type a start and an end; both move to the nearest pause before saving (rule 17). */
export function AddMoment({ sourceId, pauses, duration, disabled, onAdded }: { sourceId: string; pauses: Pause[]; duration: number; disabled: boolean; onAdded: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const a = parseTime(from);
  const b = parseTime(to);
  const snapped = a !== null && b !== null ? snapWindow(a, b, pauses, duration) : null;
  return (
    <Card className="space-y-3" data-testid="add-moment">
      <h3 className="font-heading text-lg">Add my own</h3>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        Type where it starts and ends (for example 3:12 and 3:54). Both move to the nearest pause in the voice. The video is {clock(duration)} long.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Start" inputMode="decimal" placeholder="3:12" value={from} onChange={(e) => setFrom(e.target.value)} error={from && a === null ? "Type a time like 3:12." : null} />
        <TextField label="End" inputMode="decimal" placeholder="3:54" value={to} onChange={(e) => setTo(e.target.value)} error={to && b === null ? "Type a time like 3:54." : null} />
      </div>
      {snapped ? (
        <p className={snapped.ok ? "text-sm text-zinc-600 dark:text-zinc-300" : "text-sm text-accent"} data-testid="add-moment-line">
          {snapped.ok ? `On the pauses: ${clock(snapped.t0, 1)}–${clock(snapped.t1, 1)} · ${Math.round(snapped.t1 - snapped.t0)} s` : snapped.error}
        </p>
      ) : null}
      <Button
        loading={busy}
        disabled={disabled || !snapped?.ok}
        onClick={async () => {
          if (a === null || b === null) return;
          setBusy(true);
          const r = await addMomentAction(sourceId, a, b);
          setBusy(false);
          if (!r.ok) {
            toast(r.error, "error");
            return;
          }
          setFrom("");
          setTo("");
          toast("Moment added.");
          onAdded();
        }}
      >
        <Plus className="h-4 w-4" aria-hidden /> Add moment
      </Button>
    </Card>
  );
}
