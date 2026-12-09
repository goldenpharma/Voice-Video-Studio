"use client";

import { AlertTriangle, Camera } from "lucide-react";
import { Button } from "@/components/ui";
import type { ContentCheck } from "@/lib/content-check";

/**
 * The line under any prompt or on-screen text box (content check v2). Red when the text hits a content rule
 * (Save/Generate stay disabled); amber with "Switch to photo" when an AI prompt names a real product (rule 2).
 * Nothing is shown for people, faces or animals — there is no such rule.
 */
export function ContentCheckLine({ check, onSwitchToPhoto, id }: { check: ContentCheck; onSwitchToPhoto?: () => void; id?: string }) {
  if (!check.message && !check.productMessage) return null;
  return (
    <div id={id} className="mt-1 space-y-1" aria-live="polite">
      {check.message ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-accent">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{check.message}</span>
        </p>
      ) : null}
      {check.productMessage ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/60 bg-amber-500/10 p-2 text-sm text-amber-700 dark:text-amber-300">
          <Camera className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {check.productMessage} <span className="text-xs">({check.products.join(", ")})</span>
          </span>
          {onSwitchToPhoto ? (
            <Button variant="secondary" onClick={onSwitchToPhoto}>
              Switch to photo
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
