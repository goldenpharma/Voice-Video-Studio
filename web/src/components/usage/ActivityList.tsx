import Link from "next/link";
import { Download } from "lucide-react";
import { Card, CardTitle, EmptyState, Pill, inputClass } from "@/components/ui";
import { formatDate, formatINR, formatTime, formatUSD } from "@/lib/format";
import type { ActivityRow } from "@/lib/usage-core";
import type { UsagePrivate } from "@/lib/usage";

const SHOW = 200;
const STATUS_TONE = { Reserved: "amber", Final: "green", Released: "grey" } as const;

export type ActivityQuery = { month: string; meter?: string; service?: string; project?: string; member?: string };

function csvHref(q: ActivityQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  return `/api/usage/csv?${p.toString()}`;
}

function Row({ r }: { r: ActivityRow }) {
  return (
    <li className="grid grid-cols-1 gap-1 py-3 text-sm md:grid-cols-[7.5rem_7rem_1fr_7rem_6rem_7rem] md:items-center md:gap-3" data-testid="activity-row">
      <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
        {formatDate(r.at)} <span className="md:block">{formatTime(r.at)}</span>
      </span>
      <span className="truncate">{r.who}</span>
      <span className="min-w-0 break-words">
        {r.what}
        <span className="block text-xs text-zinc-500 dark:text-zinc-400">{r.serviceLabel}</span>
      </span>
      <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{r.units}</span>
      <span className="tabular-nums">
        <span className="font-medium">{formatINR(r.inr)}</span>
        {r.usd !== null ? <span className="ml-1 text-xs text-zinc-500 dark:text-zinc-400 md:ml-0 md:block">{formatUSD(r.usd)}</span> : null}
      </span>
      <span>
        <Pill tone={STATUS_TONE[r.status]}>{r.status}</Pill>
      </span>
    </li>
  );
}

/** Owner only: every paid action with who did it and what it cost, filters and the CSV download. */
export function ActivityList({ data, query }: { data: UsagePrivate; query: ActivityQuery }) {
  const rows = data.activity;
  return (
    <Card data-testid="activity">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle>Every paid action</CardTitle>
        <a href={csvHref(query)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
          <Download className="h-4 w-4" aria-hidden />
          Download CSV
        </a>
      </div>
      <form method="get" action="/usage" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <input type="hidden" name="month" value={query.month} />
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Meter</span>
          <select name="meter" defaultValue={query.meter ?? ""} className={inputClass}>
            <option value="">All</option>
            <option value="paid">Paid services</option>
            <option value="claude">Claude credit</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Service</span>
          <select name="service" defaultValue={query.service ?? ""} className={inputClass}>
            <option value="">All</option>
            {data.filters.services.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Video</span>
          <select name="project" defaultValue={query.project ?? ""} className={inputClass}>
            <option value="">All</option>
            {data.filters.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Person</span>
          <select name="member" defaultValue={query.member ?? ""} className={inputClass}>
            <option value="">All</option>
            {data.filters.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
          Show
        </button>
      </form>
      {rows.length === 0 ? (
        <EmptyState className="mt-4" text="No paid actions match. Clear the filters to see everything." action={<Link className="underline" href={`/usage?month=${query.month}`}>Clear filters</Link>} />
      ) : (
        <>
          <div className="mt-4 hidden grid-cols-[7.5rem_7rem_1fr_7rem_6rem_7rem] gap-3 border-b border-zinc-200 pb-2 text-xs font-medium uppercase tracking-wide text-zinc-400 dark:border-zinc-800 md:grid">
            <span>When</span>
            <span>Who</span>
            <span>What</span>
            <span>Units</span>
            <span>Amount</span>
            <span>Status</span>
          </div>
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {rows.slice(0, SHOW).map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ul>
          {rows.length > SHOW ? <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Showing the latest {SHOW}. Download the CSV for all {rows.length}.</p> : null}
        </>
      )}
    </Card>
  );
}

/** Owner only: this month's videos with their paid, Claude and worker totals, and the average per video. */
export function PerVideoTable({ data }: { data: UsagePrivate["perVideo"] }) {
  return (
    <Card data-testid="per-video">
      <CardTitle>Cost per video</CardTitle>
      {data.rows.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">No video has used anything this month.</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
            {data.rows.map((v) => (
              <li key={v.projectId} className="grid grid-cols-1 gap-1 py-3 text-sm sm:grid-cols-[1fr_7rem_7rem_8rem] sm:items-center sm:gap-3">
                <Link href={`/projects/${v.projectId}`} className="min-w-0 break-words font-medium underline-offset-2 hover:underline">
                  {v.title}
                </Link>
                <span className="tabular-nums">
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 sm:hidden">Paid </span>
                  {formatINR(v.paidInr)}
                </span>
                <span className="tabular-nums">
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 sm:hidden">Claude </span>
                  {formatINR(v.claudeInr)}
                </span>
                <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{v.modalMinutes} worker min</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm font-medium">
            Average {formatINR(data.averagePaidInr)} per video
            <span className="font-normal text-zinc-500 dark:text-zinc-400"> (plus {formatINR(data.averageClaudeInr)} Claude)</span>
          </p>
        </>
      )}
    </Card>
  );
}
