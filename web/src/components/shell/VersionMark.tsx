"use client";

import { useEffect, useState } from "react";
import { websiteLabel, workerLabel, type WorkerVersion } from "@/lib/version-core";

/** Version mark at the foot of every page (phone and computer), so the owner can see the newest build is open. */
export function VersionMark() {
  const [worker, setWorker] = useState<WorkerVersion | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/version", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { ok?: boolean; worker?: WorkerVersion }) => {
        if (live) setWorker(d?.ok && d.worker ? d.worker : { state: "off" });
      })
      .catch(() => live && setWorker({ state: "off" }));
    return () => {
      live = false;
    };
  }, []);
  return (
    <footer className="mx-auto w-full max-w-6xl px-4 pb-4 text-xs text-zinc-500 md:px-8" data-testid="version-mark">
      {websiteLabel(process.env.NEXT_PUBLIC_BUILD_SHA, process.env.NEXT_PUBLIC_BUILD_TIME)} · {workerLabel(worker)}
    </footer>
  );
}
