"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { fetchJob } from "@/components/jobs/api";
import { testClaudeKeyAction, testYouTubeKeyAction } from "./research-key-actions";

const POLL_MS = 2000;
const GIVE_UP_MS = 3 * 60_000;

type Line = { tone: "grey" | "green" | "red"; text: string };

function Status({ state }: { state: Line | null }) {
  if (!state) return null;
  const Icon = state.tone === "green" ? CheckCircle2 : state.tone === "red" ? XCircle : Loader2;
  return (
    <p role="status" className={"mt-2 flex items-start gap-2 text-sm " + (state.tone === "green" ? "text-green-700 dark:text-green-400" : state.tone === "red" ? "text-accent" : "text-zinc-600 dark:text-zinc-400")}>
      <Icon className={"mt-0.5 h-4 w-4 shrink-0" + (state.tone === "grey" ? " animate-spin" : "")} aria-hidden />
      {state.text}
    </p>
  );
}

/** Settings → Keys → Claude → Test: a 5-token worker job on the Claude meter (the cost is shown before you press it). */
export function ClaudeKeyTest({ connected }: { connected: boolean }) {
  const [state, setState] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);

  const test = async () => {
    const me = ++run.current;
    setBusy(true);
    setState({ tone: "grey", text: "Testing…" });
    try {
      const r = await testClaudeKeyAction();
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
        setState(job.status === "done" ? { tone: "green", text: "Claude answered. The key works." } : { tone: "red", text: [job.errorWhat, job.errorTry].filter(Boolean).join(" ") || "The key did not work. Check it and save it again." });
        return;
      }
      setState({ tone: "red", text: "The test took too long. Check the worker in the Worker card, then try again." });
    } finally {
      if (me === run.current) setBusy(false);
    }
  };

  return (
    <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={test} loading={busy} disabled={!connected}>
          Test
        </Button>
        <span className="text-xs text-amber-700 dark:text-amber-400">Sends a 5-token message. Costs under ₹1 from your Claude credit.</span>
      </div>
      <Status state={state} />
    </div>
  );
}

/** Settings → Keys → Google → Test YouTube search: one videos.list call (1 unit of the free daily quota). */
export function YouTubeKeyTest({ connected }: { connected: boolean }) {
  const [state, setState] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    setState({ tone: "grey", text: "Testing…" });
    const r = await testYouTubeKeyAction().catch(() => ({ ok: false as const, error: "Could not test YouTube search. Try again." }));
    setState(r.ok ? { tone: "green", text: r.message ?? "YouTube search works." } : { tone: "red", text: r.error });
    setBusy(false);
  };
  return (
    <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={test} loading={busy} disabled={!connected}>
          Test YouTube search
        </Button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">One YouTube lookup. Free (daily quota).</span>
      </div>
      <Status state={state} />
    </div>
  );
}
