"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "./Button";
import { Card } from "./Card";

/** Red card: one line saying what failed, one line with the fix, and a Try again button. */
export function ErrorState({ reason, fix, onRetry, retryLabel = "Try again" }: { reason: string; fix?: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <Card role="alert" className="border-accent/50">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
        <div className="flex-1">
          <p className="font-medium">{reason}</p>
          {fix ? <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Try this instead: {fix}</p> : null}
          {onRetry ? (
            <Button variant="secondary" className="mt-3" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
