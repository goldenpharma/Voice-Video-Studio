import { channelColor, channelInitials } from "@/lib/channels-core";

/** Card picture: the latest frame arrives with later phases; until then a channel-coloured placeholder with its initials. */
export function ProjectThumb({ slug, name }: { slug: string; name: string }) {
  const color = channelColor(slug);
  return (
    <div
      className="flex aspect-video w-full items-center justify-center rounded-lg"
      style={{ background: `linear-gradient(135deg, ${color}, ${color}99)` }}
      aria-hidden
    >
      <span className="font-heading text-4xl text-white/90">{channelInitials(name)}</span>
    </div>
  );
}
