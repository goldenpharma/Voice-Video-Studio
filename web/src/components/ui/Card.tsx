import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900",
        className,
      )}
      {...rest}
    />
  );
}

export function CardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cn("font-heading text-xl leading-tight", className)}>{children}</h2>;
}

export function CardHint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("mt-1 text-sm text-zinc-500 dark:text-zinc-400", className)}>{children}</p>;
}
