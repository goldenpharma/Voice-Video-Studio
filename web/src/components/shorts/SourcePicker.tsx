"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Film } from "lucide-react";
import { Button, Card, EmptyState, NotConnected, Pill, useToast } from "@/components/ui";
import { openShortsSourceAction } from "@/app/(app)/shorts/actions";
import { clock } from "@/lib/render-core";
import type { SourceCard } from "@/lib/shorts";

export function SourcePicker({ cards, workerOn, isOwner }: { cards: SourceCard[]; workerOn: boolean; isOwner: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {!workerOn ? <NotConnected isOwner={isOwner} what="Worker" /> : null}
      <section aria-labelledby="shorts-sources">
        <h2 id="shorts-sources" className="font-heading text-xl">
          Choose a video
        </h2>
        {cards.length === 0 ? (
          <EmptyState className="mt-3" icon={<Film className="h-7 w-7" aria-hidden />} text="No finished videos right now. Build a video first — videos are kept for 24 hours." />
        ) : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => (
              <li key={`${c.kind}-${c.id}`}>
                <Card className="flex h-full flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words font-medium">{c.title}</p>
                    <Pill tone={c.kind === "render" ? "indigo" : "grey"}>{c.sub}</Pill>
                  </div>
                  <p className="text-sm text-zinc-500 dark:text-zinc-400">{c.seconds ? clock(c.seconds) : "Length not known"}</p>
                  {c.countdown ? <p className="text-xs text-zinc-500 dark:text-zinc-400">{c.countdown}</p> : null}
                  <div className="mt-auto pt-2">
                    <Button
                      loading={busy === c.id}
                      disabled={busy !== null}
                      aria-label={`Cut Shorts from ${c.title}`}
                      onClick={async () => {
                        setBusy(c.id);
                        const r = await openShortsSourceAction(c.kind, c.id);
                        if (!r.ok || !r.data) {
                          setBusy(null);
                          toast(r.ok ? "Try again." : r.error, "error");
                          return;
                        }
                        router.push(`/shorts/${r.data.sourceId}`);
                      }}
                    >
                      Cut Shorts
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
