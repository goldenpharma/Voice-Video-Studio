import { cn } from "@/components/ui/cn";

export const APP_NAME = "Khasim's Dhamaka Studio";

/** Small red spark, drawn for this app. */
export function Spark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("h-6 w-6 shrink-0", className)}>
      <path d="M12 1.5l2.1 6.6L21 9.6l-6.9 1.8L12 22.5l-2.1-11.1L3 9.6l6.9-1.5z" fill="#D03F2D" />
      <circle cx="19.5" cy="3.5" r="1.5" fill="#D03F2D" />
    </svg>
  );
}

export function Wordmark({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Spark />
      {compact ? <span className="sr-only">{APP_NAME}</span> : <span className="font-heading text-lg leading-tight">{APP_NAME}</span>}
    </span>
  );
}
