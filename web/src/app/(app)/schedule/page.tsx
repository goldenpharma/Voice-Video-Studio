import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, EmptyState, ErrorState, Pill, SectionSkeleton, type PillTone } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { clock12, ddMmYyyy, toIst } from "@/lib/schedule/slots";
import { scheduleBoard, type BoardChannel, type BoardState } from "@/lib/uploads";

export const metadata: Metadata = { title: "Schedule" };
export const dynamic = "force-dynamic";

const TONE: Record<BoardState, PillTone> = {
  "Waiting for owner": "amber",
  "Approved — upload in Studio": "indigo",
  Uploading: "indigo",
  Scheduled: "green",
  Live: "green",
  Done: "grey",
  Failed: "red",
};

/** Schedule board (Phase 16): upcoming and recent uploads per channel; gaps under 6 hours are red (rule 11). */
export default async function SchedulePage() {
  await requireMember();
  return (
    <div>
      <PageHeader title="Schedule" line="Upcoming and recent uploads on each channel. Videos on one channel must be at least 6 hours apart." />
      <Suspense fallback={<SectionSkeleton rows={2} label="Loading the schedule" />}>
        <Board />
      </Suspense>
    </div>
  );
}

async function Board() {
  let channels: BoardChannel[];
  try {
    channels = (await scheduleBoard()).channels;
  } catch {
    return <ErrorState reason="Could not load the schedule." fix="Reload the page." />;
  }
  const any = channels.some((c) => c.items.length);
  return (
    <>
      {!any ? (
        <EmptyState text="Nothing scheduled." />
      ) : (
        <div className="space-y-4" data-testid="schedule-board">
          {channels
            .filter((c) => c.items.length)
            .map((c) => (
              <Card key={c.id}>
                <h2 className="font-heading text-xl">{c.name}</h2>
                <ul className="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
                  {c.items.map((i) => {
                    const at = i.at ? new Date(i.at) : null;
                    return (
                      <li key={i.projectId} className={cn("flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-3", i.tooClose && "rounded-lg bg-accent/10 px-2")} data-testid="board-item">
                        <span className="shrink-0 text-sm tabular-nums sm:w-48">
                          {at ? `${ddMmYyyy(toIst(at))} · ${clock12(at)} IST` : "No time yet"}
                        </span>
                        <Link href={`/projects/${i.projectId}?tab=upload#schedule`} className="min-w-0 flex-1 break-words font-medium underline-offset-2 hover:underline">
                          {i.title}
                        </Link>
                        <span className="flex flex-wrap items-center gap-2">
                          <Pill tone={TONE[i.state]}>{i.state}</Pill>
                          {i.tooClose ? (
                            <Pill tone="red">
                              <span data-testid="board-too-close">Under 6 hours apart</span>
                            </Pill>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ))}
        </div>
      )}
    </>
  );
}
