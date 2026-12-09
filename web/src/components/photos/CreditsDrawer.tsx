"use client";

import { useState } from "react";
import { Copy, ListChecks } from "lucide-react";
import { Button, Dialog, cn, inputClass, useToast } from "@/components/ui";
import { creditsFullList, creditsOneLine, missingCredit, type CreditRow } from "@/lib/assets-core";
import { saveCreditAction } from "@/app/(app)/projects/[id]/photos-actions";

/** Credits drawer (Phase 8): every attached photo once, in order of first use. Credits are saved automatically
 *  with each photo; a missing one is flagged red and can be added here. */
export function CreditsDrawer({ rows, readOnly, onChanged }: { rows: CreditRow[]; readOnly: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const missing = rows.filter(missingCredit).length;

  const copy = async (text: string, done: string) => {
    if (!text) {
      toast("No credits to copy yet.", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      toast("Could not copy. Select the text and copy it yourself.", "error");
    }
  };

  const save = async (assetId: string) => {
    setBusy(assetId);
    try {
      const r = await saveCreditAction(assetId, drafts[assetId] ?? "");
      if (!r.ok) toast(r.error, "error");
      else {
        toast("Credit saved.");
        onChanged();
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <ListChecks className="h-4 w-4" aria-hidden /> Credits
        {rows.length ? ` (${rows.length})` : ""}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Image credits"
        className="sm:max-w-2xl"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => void copy(creditsOneLine(rows), "Copied as one line.")}>
              <Copy className="h-4 w-4" aria-hidden /> Copy as one line
            </Button>
            <Button onClick={() => void copy(creditsFullList(rows), "Full list copied.")}>
              <Copy className="h-4 w-4" aria-hidden /> Copy full list
            </Button>
          </div>
        }
      >
        {rows.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No photos attached yet. Credits appear here as you attach photos.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              In order of first use. Saved automatically with each photo
              {missing ? ` · ${missing} missing` : ""}.
            </p>
            <ol className="space-y-2">
              {rows.map((r) => (
                <li key={r.assetId} className={cn("rounded-lg border p-3 text-sm", missingCredit(r) ? "border-accent" : "border-zinc-200 dark:border-zinc-800")}>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Scene {r.firstScene}</p>
                  {missingCredit(r) ? (
                    <div className="space-y-2">
                      <p className="font-medium text-accent">Add a credit line</p>
                      <p className="break-words">{r.title}</p>
                      {!readOnly ? (
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            className={cn(inputClass, "min-w-0 flex-1")}
                            aria-label={`Credit line for ${r.title}`}
                            placeholder="Photo by …, licence, source"
                            value={drafts[r.assetId] ?? ""}
                            maxLength={500}
                            onChange={(e) =>
                              setDrafts((d) => ({
                                ...d,
                                [r.assetId]: e.target.value,
                              }))
                            }
                          />
                          <Button variant="secondary" disabled={busy === r.assetId} onClick={() => void save(r.assetId)}>
                            Save
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <p className="break-words">{r.creditLine}</p>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </Dialog>
    </>
  );
}
