"use client";

import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/ui";

/** Error card whose Try again reloads the page's data. */
export function RetryError({ reason, fix }: { reason: string; fix?: string }) {
  const router = useRouter();
  return <ErrorState reason={reason} fix={fix} onRetry={() => router.refresh()} />;
}
