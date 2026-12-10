import Link from "next/link";
import { Card, EmptyState } from "@/components/ui";
import { formatDate } from "@/lib/format";
import type { ChannelNote } from "@/lib/uploads";

/** Channels → profile → Notes (Phase 16): wrap-up entries, newest first. */
export function ChannelNotes({ notes }: { notes: ChannelNote[] }) {
  if (!notes.length) return <EmptyState text="No notes yet. Wrap-up notes appear here after step 13 of a video." />;
  return (
    <ul className="space-y-3" data-testid="channel-notes">
      {notes.map((n) => (
        <li key={n.id}>
          <Card>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{formatDate(new Date(n.date))}</p>
            <p className="mt-1 break-words font-medium">
              {n.projectId ? (
                <Link href={`/projects/${n.projectId}?tab=upload#wrap-up`} className="underline-offset-2 hover:underline">
                  {n.title}
                </Link>
              ) : (
                n.title
              )}
            </p>
            <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[8rem_1fr]">
              {n.worked ? (
                <>
                  <dt className="text-zinc-500 dark:text-zinc-400">What worked</dt>
                  <dd className="whitespace-pre-line break-words">{n.worked}</dd>
                </>
              ) : null}
              {n.broke ? (
                <>
                  <dt className="text-zinc-500 dark:text-zinc-400">What broke</dt>
                  <dd className="whitespace-pre-line break-words">{n.broke}</dd>
                </>
              ) : null}
              {n.nextTopic ? (
                <>
                  <dt className="text-zinc-500 dark:text-zinc-400">Next idea</dt>
                  <dd className="break-words">{n.nextTopic}</dd>
                </>
              ) : null}
            </dl>
          </Card>
        </li>
      ))}
    </ul>
  );
}
