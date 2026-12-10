import { IndianRupee } from "lucide-react";
import { formatINR } from "@/lib/format";
import { cn } from "./cn";

/** Shown on every paid button before it runs ("About ₹12"). */
export function CostTag({ inr, free = false, className }: { inr: number; free?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        free ? "bg-green-600/15 text-green-700 dark:text-green-400" : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
        className,
      )}
    >
      {free ? null : <IndianRupee className="h-3 w-3" aria-hidden />}
      {free ? "Free" : `About ${formatINR(inr)}`}
    </span>
  );
}
