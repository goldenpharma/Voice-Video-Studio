import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Card } from "@/components/ui";
import { Wordmark } from "./Wordmark";

/** Centred card (max 400 px) used by the login and setup pages. */
export function AuthCard({ children, line }: { children: ReactNode; line: string }) {
  return (
    <main className="relative flex min-h-dvh items-center justify-center px-4 py-10">
      <ThemeToggle className="absolute right-3 top-3" />
      <div className="w-full max-w-[400px]">
        <Card className="p-6">
          <Wordmark />
          <p className="mb-6 mt-2 text-sm text-zinc-500 dark:text-zinc-400">{line}</p>
          {children}
        </Card>
      </div>
    </main>
  );
}
