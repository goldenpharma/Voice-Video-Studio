"use client";

import { useTransition } from "react";
import { Sparkles } from "lucide-react";
import { Button, CostTag, NotConnected, useToast } from "@/components/ui";
import type { ActionResult } from "@/lib/action-result";

/**
 * "Suggest with Claude" (cost tag first — every paid action shows its ₹ cost before it runs). With no Claude key the
 * button is replaced by the grey NotConnected card; everything else in the pack still works by hand (A15.6).
 */
export function Suggest({
  label = "Suggest with Claude",
  inr,
  connected,
  isOwner,
  disabled,
  run,
  onStarted,
  testId,
}: {
  label?: string;
  inr: number;
  connected: boolean;
  isOwner: boolean;
  disabled?: boolean;
  run: () => Promise<ActionResult<{ jobId: string }>>;
  onStarted?: (jobId: string) => void;
  testId?: string;
}) {
  const toast = useToast();
  const [pending, start] = useTransition();
  if (!connected) return <NotConnected isOwner={isOwner} what="Claude" />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        className="w-full sm:w-auto"
        loading={pending}
        disabled={disabled}
        data-testid={testId}
        onClick={() =>
          start(async () => {
            const r = await run();
            if (!r.ok) return toast(r.error, "error");
            if (r.data) onStarted?.(r.data.jobId);
            toast(r.message ?? "Claude is writing — this takes about a minute.");
          })
        }
      >
        <Sparkles className="h-4 w-4" aria-hidden /> {label}
      </Button>
      <CostTag inr={inr} />
    </div>
  );
}
