"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { MeterReading } from "@/lib/budget-status";
import { dismissKey, limitBanners, type LimitBanner } from "@/lib/limit-messages";

/**
 * The one limit banner pair under the top bar (rule 4): amber at 80% (can be hidden for the rest of the day) and red at
 * 100% (always shown). Claude's pair only on screens with Claude buttons.
 */
export function LimitBanners({ meters, pathname }: { meters: { paid: MeterReading; claude: MeterReading } | null; pathname: string }) {
  const banners = limitBanners(meters, pathname);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const h: Record<string, boolean> = {};
    for (const m of ["paid", "claude"] as const) h[m] = window.localStorage.getItem(dismissKey(m)) === "1";
    setHidden(h);
  }, []);
  const shown = banners.filter((b) => !(b.dismissible && hidden[b.meter]));
  if (!shown.length) return null;
  const hide = (b: LimitBanner) => {
    window.localStorage.setItem(dismissKey(b.meter), "1");
    setHidden((h) => ({ ...h, [b.meter]: true }));
  };
  return (
    <div className="space-y-2 px-3 pt-3 md:px-6" data-testid="limit-banners">
      {shown.map((b) => (
        <div
          key={b.meter}
          role={b.tone === "red" ? "alert" : "status"}
          data-testid={`limit-banner-${b.meter}`}
          className={cn(
            "mx-auto flex w-full max-w-6xl items-start gap-3 rounded-xl border px-4 py-3 text-sm",
            b.tone === "red" ? "border-accent/50 bg-accent/10 text-accent" : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
          )}
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1 break-words">{b.text}</p>
          {b.dismissible ? (
            <button
              type="button"
              onClick={() => hide(b)}
              aria-label="Hide for today"
              className="-my-2 -mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-amber-500/15"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
