"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { fetchJob } from "@/components/jobs/api";
import { testRunpodKeyAction } from "./runpod-actions";

const POLL_MS = 2000;
const GIVE_UP_MS = 3 * 60_000;

type Line = { tone: "grey" | "green" | "red"; text: string };

/** Settings → Keys → RunPod → Test: asks the picture endpoint's health on the worker (free; nothing is painted). */
export function RunpodKeyTest({ connected }: { connected: boolean }) {
  const [state, setState] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);

  const test = async () => {
    const me = ++run.current;
    setBusy(true);
    setState({ tone: "grey", text: "Testing…" });
    try {
      const r = await testRunpodKeyAction();
      if (!r.ok || !r.data) {
        setState({ tone: "red", text: r.ok ? "Could not start the test." : r.error });
        return;
      }
      const started = Date.now();
      while (Date.now() - started < GIVE_UP_MS) {
        await new Promise((res) => setTimeout(res, POLL_MS));
        if (me !== run.current) return;
        const job = await fetchJob(r.data.jobId);
        if (!job || job.status === "queued" || job.status === "running") continue;
        if (job.status === "done") {
          const ready = Number(job.result?.workers_ready ?? 0);
          const endpoint = typeof job.result?.endpoint === "string" ? job.result.endpoint : "the picture endpoint";
          setState({ tone: "green", text: `RunPod answered. ${endpoint}: ${ready > 0 ? `${ready} worker${ready === 1 ? "" : "s"} ready` : "no worker warm right now (the first picture takes longer)"}.` });
        } else {
          setState({ tone: "red", text: [job.errorWhat, job.errorTry].filter(Boolean).join(" ") || "The key did not work. Check it and save it again." });
        }
        return;
      }
      setState({ tone: "red", text: "The test took too long. Check the worker in the Worker card, then try again." });
    } finally {
      if (me === run.current) setBusy(false);
    }
  };

  const Icon = state ? (state.tone === "green" ? CheckCircle2 : state.tone === "red" ? XCircle : Loader2) : null;
  return (
    <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={test} loading={busy} disabled={!connected}>
          Test
        </Button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Checks the account and the picture endpoint. Free.</span>
      </div>
      {state && Icon ? (
        <p role="status" className={"mt-2 flex items-start gap-2 text-sm " + (state.tone === "green" ? "text-green-700 dark:text-green-400" : state.tone === "red" ? "text-accent" : "text-zinc-600 dark:text-zinc-400")}>
          <Icon className={"mt-0.5 h-4 w-4 shrink-0" + (state.tone === "grey" ? " animate-spin" : "")} aria-hidden />
          {state.text}
        </p>
      ) : null}
    </div>
  );
}
