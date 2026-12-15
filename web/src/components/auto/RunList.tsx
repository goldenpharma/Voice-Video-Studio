import Link from "next/link";
import { Card, Pill, ProgressBar, type PillTone } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import type { RunCard } from "@/lib/auto/engine";

export const STATUS_TONE: Record<RunCard["status"], PillTone> = { running: "indigo", paused: "amber", failed: "red", ready: "green", cancelled: "grey" };

/** Runs as stacked cards (works at 380 px). */
export function RunList({ runs }: { runs: RunCard[] }) {
  return (
    <ul className="space-y-2">
      {runs.map((r) => (
        <li key={r.id}>
          <Link href={`/auto/${r.id}`} className="group block" aria-label={`Open ${r.projectTitle}`}>
            <Card className="flex flex-col gap-2 transition-colors group-hover:border-indigo-500 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{r.projectTitle}</p>
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  {r.status === "ready" ? "All steps done" : r.stageLabel} · started {formatDateTime(r.createdAt)}
                </p>
                <ProgressBar value={r.percent} tone={r.status === "failed" ? "red" : r.status === "ready" ? "green" : "indigo"} className="mt-2" />
              </div>
              <Pill tone={STATUS_TONE[r.status]} className="self-start sm:self-center">
                {r.statusText}
              </Pill>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}
