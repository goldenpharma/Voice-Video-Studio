import Link from "next/link";
import { Card, CardHint, CardTitle } from "@/components/ui";
import { APP_NAME } from "@/components/brand/Wordmark";
import pkg from "../../../../package.json";
import type { AuditSwitchView } from "@/lib/audit-switch";
import { AuditSwitch } from "./AuditSwitch";
import { ConnectClaude } from "./ConnectClaude";

const PLAN_SUMMARY = [
  "Turns a script into a finished, captioned 1080p video for your faceless channels.",
  "Free voices on a rented computer first; paid services only when you switch them on.",
  "Keeps paid running costs inside your monthly cap (₹1,000 by default).",
  "Deletes videos and working files automatically after 10 days (voiceovers and finished videos are kept until the video is made and downloaded).",
  "Uploads go through a YouTube Studio hand-off until the YouTube audit is approved.",
];

export function AboutTab({ audit }: { audit: AuditSwitchView }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardTitle>{APP_NAME}</CardTitle>
        <CardHint>Version {pkg.version}</CardHint>
        <h3 className="mt-4 text-sm font-medium">Approved plan</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
          {PLAN_SUMMARY.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardTitle>Styles for AI pictures</CardTitle>
        <CardHint>The 11 painting styles: change their wording or switch them off.</CardHint>
        <Link href="/settings/styles" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-indigo-600 underline dark:text-indigo-400">
          Open Styles
        </Link>
      </Card>
      <Card>
        <CardTitle>Self-test</CardTitle>
        <CardHint>Make one TEST video in each look, from script to hand-off pack, and check the studio&rsquo;s connections.</CardHint>
        <Link href="/settings/self-test" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-indigo-600 underline dark:text-indigo-400" data-testid="open-self-test">
          Open Self-test
        </Link>
      </Card>
      <ConnectClaude />
      <Card>
        <CardTitle>YouTube</CardTitle>
        <AuditSwitch data={audit} />
      </Card>
    </div>
  );
}
