"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, PlugZap } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, NotConnected, useToast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { disconnectYouTubeAction } from "@/app/(app)/channels/actions";

export type ConnectionCardData = {
  clientReady: boolean;
  connected: boolean;
  youtubeChannelId: string | null;
  youtubeChannelTitle: string | null;
  connectedAt: string | null;
  mismatch: boolean;
};

/** Channels → profile → "YouTube connection" (owner only, Phase 16). The page never receives a token. */
export function YouTubeConnectionCard({ slug, name, data, message }: { slug: string; name: string; data: ConnectionCardData; message: { text: string; bad: boolean } | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  async function disconnect() {
    setBusy(true);
    const r = await disconnectYouTubeAction(slug);
    setBusy(false);
    setAsking(false);
    if (!r.ok) toast(r.error, "error");
    else {
      toast("YouTube disconnected.");
      router.refresh();
    }
  }

  return (
    <Card className="mt-6" data-testid="yt-connection">
      <CardTitle>YouTube connection</CardTitle>
      <CardHint>Google sign-in for this channel, asking for upload and read access. Pick the channel&apos;s own brand account.</CardHint>
      {message ? (
        <p className={message.bad ? "mt-3 text-sm text-accent" : "mt-3 text-sm text-green-700 dark:text-green-400"} role="status" data-testid="yt-message">
          {message.text}
        </p>
      ) : null}
      {!data.clientReady && !data.connected ? (
        <NotConnected isOwner what="Google sign-in" className="mt-3" />
      ) : data.connected ? (
        <div className="mt-3 space-y-3 text-sm">
          <p className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-green-600" aria-hidden />
            <span>
              Connected: <span className="font-medium">{data.youtubeChannelTitle ?? "YouTube channel"}</span>{" "}
              <span className="break-all text-zinc-500 dark:text-zinc-400">({data.youtubeChannelId})</span>
              {data.connectedAt ? ` · since ${formatDate(new Date(data.connectedAt))}` : ""}
            </span>
          </p>
          {data.mismatch ? (
            <p className="flex gap-2 rounded-lg bg-accent/10 p-3 text-accent" data-testid="yt-mismatch">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              You connected &apos;{data.youtubeChannelTitle}&apos; but this profile is {name} — connect the right account.
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <a href={`/api/youtube/connect?channel=${slug}`} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
              Connect again
            </a>
            <Button variant="danger" onClick={() => setAsking(true)} data-testid="yt-disconnect">
              Disconnect
            </Button>
          </div>
          <Dialog
            open={asking}
            onClose={() => (busy ? undefined : setAsking(false))}
            title={`Disconnect ${name} from YouTube?`}
            footer={
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy} data-testid="yt-disconnect-cancel">
                  Keep connected
                </Button>
                <Button variant="danger" loading={busy} onClick={disconnect} data-testid="yt-disconnect-confirm">
                  Disconnect
                </Button>
              </div>
            }
          >
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              The app forgets this channel&apos;s Google sign-in. Direct uploads and &ldquo;Check on YouTube&rdquo; stop working for {name} until you connect it again. Videos already on YouTube are not touched.
            </p>
          </Dialog>
        </div>
      ) : (
        <div className="mt-3 space-y-2 text-sm">
          <p className="text-zinc-600 dark:text-zinc-400">Not connected</p>
          <a
            href={`/api/youtube/connect?channel=${slug}`}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500 sm:w-auto"
            data-testid="yt-connect"
          >
            <PlugZap className="h-4 w-4" aria-hidden /> Connect YouTube
          </a>
        </div>
      )}
    </Card>
  );
}
