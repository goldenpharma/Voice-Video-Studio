import { channelColor, channelInitials } from "@/lib/channels-core";
import { cn } from "@/components/ui/cn";

/** Small square with the channel's initials in its colour. */
export function ChannelBadge({ slug, name, className }: { slug: string; name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center rounded-lg font-heading text-white", className ?? "h-10 w-10 text-lg")}
      style={{ backgroundColor: channelColor(slug) }}
    >
      {channelInitials(name)}
    </span>
  );
}

/** Channel chip used on cards and the project top bar. */
export function ChannelChip({ slug, name }: { slug: string; name: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-zinc-200 px-2.5 py-0.5 text-xs font-medium dark:border-zinc-700">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: channelColor(slug) }} aria-hidden />
      <span className="truncate">{name}</span>
    </span>
  );
}
