"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { claudeLimitLine, hasClaudeButtons, paidLimitLine, type LimitLine } from "@/lib/limit-messages";
import type { MeterReading } from "@/lib/budget-status";

const KEY = "dhamaka-limit-dismissed";

/** IST calendar day, so "dismissed for today" ends at midnight IST. */
function istDay(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function Banner({ id, line }: { id: string; line: LimitLine }) {
  const [hidden, setHidden] = useState(true);
  const dismissKey = `${KEY}:${id}`;
  useEffect(() => {
    setHidden(line.tone === "amber" && window.localStorage.getItem(dismissKey) === istDay());
  }, [dismissKey, line.tone]);
  if (hidden && line.tone === "amber") return null;
  return (
    <div
      role={line.tone === "red" ? "alert" : "status"}
      data-testid={`limit-banner-${id}`}
      className={cn(
        "flex items-start gap-3 border-b px-4 py-2 text-sm md:px-6",
        line.tone === "red" ? "border-accent/40 bg-accent/10 text-accent" : "border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200",
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">{line.text}</p>
      {line.tone === "amber" ? (
        <button
          type="button"
          aria-label="Hide this message for today"
          className="-my-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-amber-500/20"
          onClick={() => {
            window.localStorage.setItem(dismissKey, istDay());
            setHidden(true);
          }}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/**
 * The shared limit banners under the top bar (Phase 17): paid services on every screen; the Claude credit only on
 * screens with Claude buttons. Amber can be hidden for the day; red cannot.
 */
export function LimitBanners({ paid, claude, pathname }: { paid: MeterReading; claude: MeterReading; pathname: string }) {
  const paidLine = paidLimitLine(paid.level, paid.percent, paid.capInr);
  const rate = claude.usdRate && claude.usdRate > 0 ? claude.usdRate : 95;
  const claudeLine = hasClaudeButtons(pathname) ? claudeLimitLine(claude.level, claude.percent, (claude.capInr ?? 0) / rate) : null;
  if (!paidLine && !claudeLine) return null;
  return (
    <div>
      {paidLine ? <Banner key={`paid-${paidLine.tone}`} id={`paid-${paidLine.tone}`} line={paidLine} /> : null}
      {claudeLine ? <Banner key={`claude-${claudeLine.tone}`} id={`claude-${claudeLine.tone}`} line={claudeLine} /> : null}
    </div>
  );
}
