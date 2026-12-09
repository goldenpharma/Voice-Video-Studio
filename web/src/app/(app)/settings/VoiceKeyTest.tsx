"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { fetchJob } from "@/components/jobs/api";
import { testVoiceKeyAction } from "./voice-key-actions";

const POLL_MS = 2000;
const GIVE_UP_MS = 3 * 60_000;

const WHAT: Record<string, string> = {
  elevenlabs: "Lists the voices on your account. Free.",
  google_chirp: "Makes one word. Free within the monthly free characters.",
  sarvam: "Makes one word. Costs under ₹1.",
};

/** Settings → Keys → Test for a voice key: runs a tiny worker job and says whether the key works. */
export function VoiceKeyTest({ provider, connected }: { provider: "elevenlabs" | "google_chirp" | "sarvam"; connected: boolean }) {
  const [state, setState] = useState<{ tone: "grey" | "green" | "red"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);

  const test = async () => {
    const me = ++run.current;
    setBusy(true);
    setState({ tone: "grey", text: "Testing…" });
    try {
      const r = await testVoiceKeyAction(provider);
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
          setState({ tone: "green", text: typeof job.result?.line === "string" ? job.result.line : "Key works." });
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
        <span className="text-xs text-zinc-500 dark:text-zinc-400">{WHAT[provider]}</span>
      </div>
      {state && Icon ? (
        <p
          role="status"
          className={
            "mt-2 flex items-start gap-2 text-sm " +
            (state.tone === "green" ? "text-green-700 dark:text-green-400" : state.tone === "red" ? "text-accent" : "text-zinc-600 dark:text-zinc-400")
          }
        >
          <Icon className={"mt-0.5 h-4 w-4 shrink-0" + (state.tone === "grey" ? " animate-spin" : "")} aria-hidden />
          {state.text}
        </p>
      ) : null}
    </div>
  );
}
