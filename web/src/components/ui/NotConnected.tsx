import { PlugZap } from "lucide-react";
import { cn } from "./cn";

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
        {isOwner ? "Not connected yet — add your key in Settings" : "Not connected yet — ask the owner to add the key in Settings"}
      </p>
    </div>
  );
}
