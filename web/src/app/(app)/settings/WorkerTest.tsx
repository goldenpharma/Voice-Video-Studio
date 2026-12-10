"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, PlugZap, TriangleAlert, XCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { fetchJob, stopJob } from "@/components/jobs/api";
import { jobVerdict, serverVerdict, TEST_TEXT, type TestVerdict } from "@/lib/worker-test";
import { testWorkerAction } from "./worker-actions";

const POLL_MS = 2000;
const WAKE_RETRIES = 6;
const WAKE_PAUSE_MS = 10_000;

const ICONS = { green: CheckCircle2, amber: TriangleAlert, red: XCircle, grey: PlugZap };
const COLORS = {
  green: "text-green-700 dark:text-green-400",
  amber: "text-amber-700 dark:text-amber-400",
  red: "text-accent",
  grey: "text-zinc-600 dark:text-zinc-400",
};

/** Settings → Keys → Worker → Test: sends a tiny job and says in plain words whether the worker works. */
export function WorkerTest({ connected }: { connected: boolean }) {
  const [verdict, setVerdict] = useState<TestVerdict | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const test = async () => {
    const me = ++run.current;
    setBusy(true);
    setVerdict({ tone: "grey", text: "Testing…", final: false });
    try {
      for (let wake = 0; wake <= WAKE_RETRIES; wake++) {
        const r = await testWorkerAction();
        if (me !== run.current) return;
        if (r.state === "forbidden") {
          setVerdict({ tone: "red", text: "Only the owner can do this.", final: true });
          return;
        }
        const early = serverVerdict(r);
        if (early) {
          setVerdict(early);
          if (early.final) return;
          await sleep(WAKE_PAUSE_MS);
          continue;
        }
        if (r.state !== "sent") return;
        const sentAt = Date.now();
        for (;;) {
          await sleep(POLL_MS);
          if (me !== run.current) return;
          const job = await fetchJob(r.jobId);
          if (!job) {
            setVerdict({ tone: "red", text: "Could not read the test result. Reload the page and try again.", final: true });
            return;
          }
          const v = jobVerdict(job, Date.now() - sentAt);
          setVerdict(v.tone === "grey" && !v.final ? { ...v, text: "Testing…" } : v);
          if (v.final) {
            if (v.text === TEST_TEXT.noCallback) await stopJob(job.id);
            return;
          }
        }
      }
      setVerdict({ tone: "red", text: TEST_TEXT.unreachable, final: true });
    } finally {
      if (me === run.current) setBusy(false);
    }
  };

  const Icon = verdict ? (busy && verdict.tone === "grey" ? Loader2 : ICONS[verdict.tone]) : null;
  return (
    <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={test} loading={busy} disabled={!connected}>
          Test
        </Button>
        {!connected ? <span className="text-sm text-zinc-500 dark:text-zinc-400">Save the address and secret first.</span> : null}
      </div>
      {verdict && Icon ? (
        <p role="status" className={cn("mt-2 flex items-start gap-2 text-sm", COLORS[verdict.tone])}>
          <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", busy && verdict.tone === "grey" && "animate-spin")} aria-hidden />
          <span>{verdict.text}</span>
        </p>
      ) : null}
    </div>
  );
}
