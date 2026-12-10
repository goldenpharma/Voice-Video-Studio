import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { OwnerOnly } from "@/components/shell/OwnerOnly";
import { PageHeader } from "@/components/shell/PageHeader";
import { ErrorState } from "@/components/ui";
import { getSettings } from "@/lib/settings";
import { workerConnected } from "@/lib/worker-config";
import { listRuns } from "@/lib/selftest/runner";
import { toRunView, type RunView } from "@/lib/selftest/view";
import { FIXTURES, SELFTEST_LOOKS, estimatedSeconds } from "@/lib/selftest/fixtures/scripts";
import { realCostLine } from "@/lib/selftest/core";
import { formatDuration } from "@/lib/format";
import { SelfTestView, type LookCard } from "@/components/selftest/SelfTestView";

export const metadata: Metadata = { title: "Self-test" };
export const dynamic = "force-dynamic";

export default async function SelfTestPage() {
  const me = await requireMember();
  if (me.role !== "owner") return <OwnerOnly />;
  let body: React.ReactNode;
  try {
    const [settings, connected, runs] = await Promise.all([getSettings(), workerConnected(), listRuns(40)]);
    const latest = new Map<string, RunView>();
    for (const r of runs) if (!latest.has(r.look)) latest.set(r.look, toRunView(r));
    const cards: LookCard[] = SELFTEST_LOOKS.map((look) => {
      const f = FIXTURES[look];
      return {
        look,
        label: f.label,
        channel: look === "painted" ? `uses ${f.channel}'s profile` : f.channel,
        script: f.title,
        length: formatDuration(estimatedSeconds(f, "full")),
        realCost: realCostLine(look),
        run: latest.get(look) ?? null,
      };
    });
    body = <SelfTestView cards={cards} pretend={settings.selftest_pretend !== false} autoApprove={settings.selftest_auto_approve !== false} workerConnected={connected} />;
  } catch {
    body = <ErrorState reason="Could not load the self-test." fix="Check the database settings on the server, then reload the page." />;
  }
  return (
    <div>
      <PageHeader title="Self-test" line="Makes one TEST video in each look, from script to hand-off pack, and checks the studio's connections." />
      <p className="mb-4 text-sm">
        <Link href="/settings?tab=about" className="inline-flex min-h-11 items-center text-indigo-600 underline dark:text-indigo-400">
          Back to Settings
        </Link>
      </p>
      {body}
    </div>
  );
}
