"use client";

import { ErrorState } from "@/components/ui";

export default function RootError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg items-center px-4">
      <div className="w-full">
        <ErrorState reason="Something went wrong." fix="Wait a moment and press Try again." onRetry={reset} />
      </div>
    </main>
  );
}
