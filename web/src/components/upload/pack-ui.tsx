"use client";

import type { ReactNode } from "react";
import { CheckCircle2, ChevronDown, Circle, Copy } from "lucide-react";
import { Button, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** A copy button that is full width on a phone. */
export function CopyButton({ text, label, what, disabled, testId }: { text: string; label: string; what: string; disabled?: boolean; testId?: string }) {
  const toast = useToast();
  return (
    <Button
      variant="secondary"
      className="w-full sm:w-auto"
      disabled={disabled || !text}
      data-testid={testId}
      onClick={async () => {
        if (await copyText(text)) toast(`${what} copied.`);
        else toast("Could not copy. Select the text and copy it by hand.", "error");
      }}
    >
      <Copy className="h-4 w-4" aria-hidden /> {label}
    </Button>
  );
}

export function Counter({ n, max, min, unit = "" }: { n: number; max: number; min?: number; unit?: string }) {
  const bad = n > max || (min !== undefined && n < min);
  return <span className={cn("text-xs tabular-nums", bad ? "font-medium text-accent" : "text-zinc-500 dark:text-zinc-400")}>{`${n} / ${max}${unit}`}</span>;
}

export function Problems({ items, tone = "red", testId }: { items: string[]; tone?: "red" | "amber"; testId?: string }) {
  if (!items.length) return null;
  return (
    <ul className={cn("mt-2 space-y-1 text-sm", tone === "red" ? "text-accent" : "text-amber-700 dark:text-amber-400")} data-testid={testId}>
      {items.map((p) => (
        <li key={p} className="break-words">
          {p}
        </li>
      ))}
    </ul>
  );
}

export function DoneMark({ done }: { done: boolean }) {
  return done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" aria-label="Complete" /> : <Circle className="h-3 w-3 shrink-0 fill-accent text-accent" aria-label="Not complete yet" />;
}

/** One pack section: a card on desktop, an accordion item on a phone (the header opens and closes it). */
export function Section({ id, title, step, done, open, onToggle, children }: { id: string; title: string; step?: number | null; done: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section id={`pack-${id}`} className="scroll-mt-4 rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" data-testid={`pack-section-${id}`}>
      <h2>
        <button type="button" className="flex min-h-11 w-full items-center gap-2 px-4 py-3 text-left" aria-expanded={open} aria-controls={`pack-body-${id}`} onClick={onToggle}>
          <DoneMark done={done} />
          <span className="font-heading text-xl leading-tight">{title}</span>
          {step ? <span className="text-xs text-zinc-500 dark:text-zinc-400">Step {step}</span> : null}
          <ChevronDown className={cn("ml-auto h-5 w-5 shrink-0 transition-transform", open ? "rotate-180" : "")} aria-hidden />
        </button>
      </h2>
      <div id={`pack-body-${id}`} hidden={!open} className="px-4 pb-4">
        {children}
      </div>
    </section>
  );
}
