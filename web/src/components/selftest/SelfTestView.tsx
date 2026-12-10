"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Circle, Info, Loader2, Minus, X } from "lucide-react";
import { Button, Card, CardHint, CardTitle, NotConnected, Pill, useToast } from "@/components/ui";
import { formatINR } from "@/lib/format";
import type { RunView } from "@/lib/selftest/view";
import type { RowState } from "@/lib/selftest/core";
import type { SystemCheck } from "@/lib/selftest/checks";
import { advanceSelfTestAction, approveSelfTestPackAction, runSelfTestAction, runSystemChecksAction, saveSelftestSwitchAction } from "@/app/(app)/settings/self-test/actions";

export type LookCard = { look: RunView["look"]; label: string; channel: string; script: string; length: string; realCost: string; run: RunView | null };

const POLL_MS = 4000;

function RowIcon({ state }: { state: RowState }) {
  if (state === "done") return <Check className="h-4 w-4 shrink-0 text-green-600" aria-label="Done" />;
  if (state === "failed") return <X className="h-4 w-4 shrink-0 text-accent" aria-label="Failed" />;
  if (state === "skipped") return <Minus className="h-4 w-4 shrink-0 text-zinc-400" aria-label="Skipped" />;
  if (state === "running") return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" aria-label="Running" />;
  return <Circle className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" aria-label="Waiting" />;
}

function statusPill(run: RunView | null) {
  if (!run) return <Pill>Not run yet</Pill>;
  if (run.status === "passed") return <Pill tone="green">Passed</Pill>;
  if (run.status === "failed") return <Pill tone="red">Failed</Pill>;
  return <Pill tone="indigo">Running</Pill>;
}

function LookTest({ card, pretend, canRun, onRun, onApprovePack, busy }: { card: LookCard; pretend: boolean; canRun: boolean; onRun: () => void; onApprovePack: () => void; busy: boolean }) {
  const run = card.run;
  const running = run?.status === "running";
  const failed = run?.rows.find((r) => r.state === "failed");
  return (
    <Card data-testid={`selftest-${card.look}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <CardTitle>{card.label}</CardTitle>
          <CardHint>
            {card.channel} · “{card.script}” · about {card.length}
          </CardHint>
        </div>
        {statusPill(run)}
      </div>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{pretend ? "Free — pretend services, nothing is spent." : `Real services: ${card.realCost}.`}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onRun} disabled={!canRun || running} loading={busy} data-testid={`run-${card.look}`}>
          {running ? "Running…" : "Run test"}
        </Button>
        {run?.waitingForPack ? (
          <Button variant="secondary" onClick={onApprovePack}>
            Approve hand-off pack
          </Button>
        ) : null}
        {run?.projectId ? (
          <Link href={`/projects/${run.projectId}`} className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-indigo-600 underline dark:text-indigo-400">
            Open test video
          </Link>
        ) : null}
      </div>
      {run ? (
        <>
          <p className="text-sm font-medium" data-testid={`summary-${card.look}`}>
            {run.summary}
            {run.costInr > 0 || run.claudeUsd > 0 ? ` · spent ${formatINR(run.costInr)}${run.claudeUsd > 0 ? ` + $${run.claudeUsd.toFixed(2)} Claude` : ""}` : ""}
          </p>
          {failed?.fix ? (
            <p className="rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm" role="alert">
              <span className="font-medium">Step {failed.no} failed:</span> {failed.line}. <span className="block">What to try: {failed.fix}</span>
            </p>
          ) : null}
          <ol className="space-y-1.5 text-sm" aria-label={`${card.label} test steps`}>
            {run.rows.map((r) => (
              <li key={r.no} className="flex items-start gap-2" data-state={r.state}>
                <span className="mt-0.5">
                  <RowIcon state={r.state} />
                </span>
                <span className="min-w-0 break-words">
                  <span className="font-medium">
                    {r.no}. {r.name}
                  </span>{" "}
                  <span className="text-zinc-600 dark:text-zinc-400">— {r.line}</span>
                </span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Shows 13 steps here, filling in as the test runs. Steps 12 and 13 are skipped for test videos.</p>
      )}
    </Card>
  );
}

function CheckIcon({ tone }: { tone: SystemCheck["tone"] }) {
  if (tone === "pass") return <Check className="h-4 w-4 text-green-600" aria-label="OK" />;
  if (tone === "fail") return <X className="h-4 w-4 text-accent" aria-label="Problem" />;
  return <Info className="h-4 w-4 text-zinc-400" aria-label="Note" />;
}

export function SelfTestView({ cards: initial, pretend: pretendIn, autoApprove: autoIn, workerConnected }: { cards: LookCard[]; pretend: boolean; autoApprove: boolean; workerConnected: boolean }) {
  const toast = useToast();
  const [cards, setCards] = useState(initial);
  const [pretend, setPretend] = useState(pretendIn);
  const [autoApprove, setAutoApprove] = useState(autoIn);
  const [starting, setStarting] = useState<string | null>(null);
  const [checks, setChecks] = useState<SystemCheck[] | null>(null);
  const [checking, setChecking] = useState(false);
  const polling = useRef(false);

  const setRun = useCallback((run: RunView) => setCards((cs) => cs.map((c) => (c.look === run.look ? { ...c, run } : c))), []);
  const runningIds = cards.filter((c) => c.run?.status === "running").map((c) => c.run!.id);
  const key = runningIds.join(",");

  useEffect(() => {
    if (!key) return;
    let stop = false;
    const tick = async () => {
      if (stop || polling.current) return;
      polling.current = true;
      try {
        for (const id of key.split(",")) {
          const r = await advanceSelfTestAction(id);
          if (r.ok && r.data && !stop) setRun(r.data);
        }
      } finally {
        polling.current = false;
      }
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    let timer = setTimeout(tick, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [key, setRun]);

  async function flip(which: "selftest_pretend" | "selftest_auto_approve", on: boolean) {
    if (which === "selftest_pretend") setPretend(on);
    else setAutoApprove(on);
    const r = await saveSelftestSwitchAction({ key: which, on });
    if (!r.ok) {
      toast(r.error, "error");
      if (which === "selftest_pretend") setPretend(!on);
      else setAutoApprove(!on);
    }
  }

  async function run(look: string) {
    setStarting(look);
    const r = await runSelfTestAction(look);
    setStarting(null);
    if (!r.ok) return toast(r.error, "error");
    if (r.data) setRun(r.data);
    toast(r.message ?? "Test started.");
  }

  async function approvePack(id: string) {
    const r = await approveSelfTestPackAction(id);
    toast(r.ok ? (r.message ?? "Approved.") : r.error, r.ok ? "ok" : "error");
    const next = await advanceSelfTestAction(id);
    if (next.ok && next.data) setRun(next.data);
  }

  async function runChecks() {
    setChecking(true);
    const r = await runSystemChecksAction();
    setChecking(false);
    if (!r.ok) return toast(r.error, "error");
    setChecks(r.data ?? []);
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" role="switch" className="h-5 w-5 accent-indigo-600" checked={pretend} onChange={(e) => flip("selftest_pretend", e.target.checked)} data-testid="pretend-switch" />
          <span>
            Use pretend services (free, no keys needed)
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">Voices, Claude, AI pictures and music are faked by the worker. The video is still really built and checked.</span>
          </span>
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" role="switch" className="h-5 w-5 accent-indigo-600" checked={autoApprove} onChange={(e) => flip("selftest_auto_approve", e.target.checked)} data-testid="auto-approve-switch" />
          <span>
            Approve the three stops automatically for test videos
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">Only for videos marked TEST. Test videos are never scheduled or uploaded; they stop at the hand-off pack.</span>
          </span>
        </label>
      </Card>

      {!workerConnected ? <NotConnected isOwner what="the worker" /> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {cards.map((c) => (
          <LookTest key={c.look} card={c} pretend={pretend} canRun={workerConnected && starting === null} busy={starting === c.look} onRun={() => run(c.look)} onApprovePack={() => c.run && approvePack(c.run.id)} />
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>System checks</CardTitle>
            <CardHint>Free checks of the worker, storage, cleanup, keys and the money and upload stops.</CardHint>
          </div>
          <Button variant="secondary" onClick={runChecks} loading={checking} data-testid="run-checks">
            Run checks
          </Button>
        </div>
        {checks ? (
          <ul className="mt-4 space-y-2 text-sm" data-testid="system-checks">
            {checks.map((c) => (
              <li key={c.key} className="flex items-start gap-2" data-tone={c.tone}>
                <span className="mt-0.5">
                  <CheckIcon tone={c.tone} />
                </span>
                <span className="min-w-0 break-words">
                  <span className="font-medium">{c.label}</span> <span className="text-zinc-600 dark:text-zinc-400">— {c.line}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">Press Run checks to see each one.</p>
        )}
      </Card>
    </div>
  );
}
