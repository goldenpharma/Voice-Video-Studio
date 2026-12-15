"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { testGeminiKeyAction } from "./gemini-key-actions";

type Line = { tone: "grey" | "green" | "red"; text: string };

/** Settings → Keys → Gemini → Test: tests the key the photo check will use (the Gemini key, else the Google key). Free. */
export function GeminiKeyTest({ connected }: { connected: boolean }) {
  const [state, setState] = useState<Line | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    setState({ tone: "grey", text: "Testing…" });
    const r = await testGeminiKeyAction().catch(() => ({ ok: false as const, error: "Could not test the Gemini key. Try again." }));
    setState(r.ok ? { tone: "green", text: r.message ?? "Gemini answered." } : { tone: "red", text: r.error });
    setBusy(false);
  };
  const Icon = state ? (state.tone === "green" ? CheckCircle2 : state.tone === "red" ? XCircle : Loader2) : null;
  return (
    <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={test} loading={busy} disabled={!connected}>
          Test
        </Button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Asks Gemini for its model list with the key the photo check uses. Free.</span>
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
