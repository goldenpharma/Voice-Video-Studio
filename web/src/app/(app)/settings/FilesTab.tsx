"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button, Card, CardHint, CardTitle, inputClass, useToast } from "@/components/ui";
import { formatBytes, formatDateTime } from "@/lib/format";
import { saveKeepHoursAction } from "./actions";
import { runCleanupNowAction } from "./cleanup-action";

const KEEP_OPTIONS = [
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
  { hours: 240, label: "10 days" },
];

export function FilesTab({
  keepHours,
  stats,
  nextRun,
}: {
  keepHours: number;
  stats: { count: number; bytes: number } | null;
  nextRun: string;
}) {
  const toast = useToast();
  const [keep, setKeep] = useState(keepHours);
  const [saving, startSave] = useTransition();
  const [cleaning, startClean] = useTransition();

  const save = () =>
    startSave(async () => {
      const r = await saveKeepHoursAction(keep);
      toast(r.ok ? "Saved." : r.error, r.ok ? "ok" : "error");
    });
  const clean = () =>
    startClean(async () => {
      const r = await runCleanupNowAction();
      toast(r.ok ? (r.message ?? "Cleanup done.") : r.error, r.ok ? "ok" : "error");
    });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardTitle>The 10-day rule</CardTitle>
        <CardHint>Finished videos and working files are deleted automatically after they are made.</CardHint>
        <CardHint>Two things are kept longer: a voiceover stays until its full video is built, and a full video stays until someone downloads it.</CardHint>
        <CardHint>Only small records are kept: scripts, settings, transcripts and upload history.</CardHint>
        <div className="mt-4">
          <label htmlFor="keep-hours" className="mb-1 block text-sm font-medium">
            Keep working files for
          </label>
          <select id="keep-hours" className={inputClass} value={keep} onChange={(e) => setKeep(Number(e.target.value))}>
            {KEEP_OPTIONS.map((o) => (
              <option key={o.hours} value={o.hours}>
                {o.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Finished videos are kept for 10 days, and always until someone downloads them.</p>
        </div>
        <Button className="mt-4" onClick={save} loading={saving}>
          Save
        </Button>
      </Card>
      <Card>
        <CardTitle>Stored now</CardTitle>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-zinc-500 dark:text-zinc-400">Files</dt>
            <dd className="text-2xl font-semibold tabular-nums">{stats ? stats.count : "—"}</dd>
          </div>
          <div>
            <dt className="text-zinc-500 dark:text-zinc-400">Space used</dt>
            <dd className="text-2xl font-semibold tabular-nums">{stats ? formatBytes(stats.bytes) : "—"}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-zinc-500 dark:text-zinc-400">Next cleanup</dt>
            <dd>{formatDateTime(nextRun)}</dd>
          </div>
        </dl>
        <Button variant="secondary" className="mt-4" onClick={clean} loading={cleaning}>
          <Trash2 className="h-4 w-4" aria-hidden />
          Run cleanup now
        </Button>
      </Card>
    </div>
  );
}
