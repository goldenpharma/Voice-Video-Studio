import { orbColour } from "@/lib/voice-core";
import { cn } from "@/components/ui/cn";

/** Coloured orb for a voice; the colour comes from its name. */
export function VoiceOrb({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const c = orbColour(name);
  return (
    <span
      aria-hidden
      className={cn("inline-block shrink-0 rounded-full", size === "sm" ? "h-6 w-6" : size === "lg" ? "h-12 w-12" : "h-9 w-9")}
      style={{ background: `radial-gradient(circle at 30% 30%, #fff8, ${c} 55%, ${c})` }}
    />
  );
}
