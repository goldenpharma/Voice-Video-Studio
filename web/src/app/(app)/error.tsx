"use client";

import { ErrorState } from "@/components/ui";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg py-10">
      <ErrorState reason="Something went wrong loading this page." fix="Wait a moment and press Try again. If it keeps happening, sign out and in again." onRetry={reset} />
    </div>
  );
}
