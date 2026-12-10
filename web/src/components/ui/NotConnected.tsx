import Link from "next/link";
import { PlugZap } from "lucide-react";
import { cn } from "./cn";

/** Settings → API keys card for each feature name the cards show (so the owner lands on the right card). */
const KEY_CARD: Record<string, string> = { Worker: "worker", "Google sign-in": "google_oauth", ElevenLabs: "elevenlabs", Google: "google", "Google Chirp": "google", Sarvam: "sarvam", RunPod: "runpod", Claude: "anthropic" };

export function settingsKeysHref(what?: string): string {
  const card = what ? KEY_CARD[what] : undefined;
  return card ? `/settings?tab=keys#key-card-${card}` : "/settings?tab=keys";
}

/** Grey card for a feature whose key or account is missing. Never crashes the page. */
export function NotConnected({ isOwner, what, className }: { isOwner: boolean; what?: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border border-zinc-200 bg-zinc-100 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400",
        className,
      )}
    >
      <PlugZap className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p>
        {what ? <span className="font-medium text-zinc-800 dark:text-zinc-200">{what}: </span> : null}
        {isOwner ? (
          <>
            Not connected yet — add your key in{" "}
            <Link href={settingsKeysHref(what)} className="font-medium text-indigo-600 underline underline-offset-2 hover:text-indigo-500 dark:text-indigo-400">
              Settings
            </Link>
          </>
        ) : (
          "Not connected yet — ask the owner to add the key in Settings"
        )}
      </p>
    </div>
  );
}
