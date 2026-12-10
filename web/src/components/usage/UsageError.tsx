"use client";

import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/ui";

export function UsageError() {
  const router = useRouter();
  return <ErrorState reason="Could not read this month's spending." fix="Wait a moment, then press Try again." onRetry={() => router.refresh()} />;
}
