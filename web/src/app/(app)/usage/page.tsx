import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { requireMember } from "@/lib/auth";
import { isOwner } from "@/lib/members";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, EmptyState, Pill, ProgressBar, Skeleton } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatBytes, formatDate, formatINR, formatTime, formatUSD } from "@/lib/format";
import { loadUsage, type UsageView } from "@/lib/usage";
import type { ActivityFilter } from "@/lib/usage-core";
import { ActivityFilters, DownloadCsv, MonthPicker } from "@/components/usage/UsageControls";
import { PricesEditor } from "@/components/usage/PricesEditor";
import { UsageError } from "@/components/usage/UsageError";

export const metadata: Metadata = { title: "Usage" };
export const dynamic = "force-dynamic";

type Search = { month?: string; meter?: string; service?: string; project?: string; person?: string };

const grouping = new Intl.NumberFormat("en-IN");

function tone(level: "ok" | "warn" | "stopped" | "stop"): "indigo" | "amber" | "red" {
  return level === "stopped" || level === "stop" ? "red" : level === "warn" ? "amber" : "indigo";
}

function Meter({ title, big, children, testid }: { title: string; big: ReactNode; children: ReactNode; testid: string }) {
  return (
    <Card className="flex min-w-0 flex-col gap-2" data-testid={testid}>
      <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">{title}</h2>
      <p className="break-words font-heading text-2xl leading-tight">{big}</p>
      {children}
    </Card>
  );
}

function Split({ items }: { items: { label: string; value: string }[] }) {
  return (
    <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
      {items.map((i, n) => (
        <span key={i.label} className="whitespace-nowrap">
          {i.label} {i.value}
          {n < items.length - 1 ? " · " : ""}
        </span>
      ))}
    </p>
  );
}

function MeterCards({ v }: { v: UsageView }) {
  const r = v.usdRate || 95;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5" data-testid="usage-meters">
      <Meter title="Paid services" big={`${formatINR(v.paid.spentInr)} of ${formatINR(v.paid.capInr)}`} testid="meter-paid">
        <ProgressBar value={v.paid.spentInr} max={v.paid.capInr || 1} tone={tone(v.paid.level)} label={undefined} />
        {v.paid.level === "stopped" ? <p className="text-xs font-medium text-accent">Paid actions stopped</p> : null}
        {v.paid.level === "warn" ? <p className="text-xs font-medium text-amber-600 dark:text-amber-400">{Math.floor(v.paid.percent)}% used</p> : null}
        <Split items={v.paid.split.map((s) => ({ label: s.label, value: formatINR(s.amount) }))} />
        {v.isCurrentMonth ? <p className="text-xs text-zinc-500 dark:text-zinc-400">At this pace: about {formatINR(v.paid.paceInr)} by month end</p> : null}
      </Meter>

      <Meter title="Claude credit" big={`${formatUSD(v.claude.spentUsd)} (${formatINR(v.claude.spentInr)}) of ${formatUSD(v.claude.capUsd)}`} testid="meter-claude">
        <ProgressBar value={v.claude.spentInr} max={v.claude.capUsd * r || 1} tone={tone(v.claude.level)} />
        {v.claude.level === "stopped" ? <p className="text-xs font-medium text-accent">Claude buttons stopped</p> : null}
        {v.claude.level === "warn" ? <p className="text-xs font-medium text-amber-600 dark:text-amber-400">{Math.floor(v.claude.percent)}% used</p> : null}
        <Split items={v.claude.split.map((s) => ({ label: s.label, value: formatUSD(s.amount) }))} />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Its own meter, separate from the {formatINR(v.paid.capInr)}.</p>
      </Meter>

      <Meter title="Modal free credit" big={`${formatUSD(v.modal.usedUsd)} of ${formatUSD(v.modal.freeUsd)} used`} testid="meter-modal">
        <ProgressBar value={v.modal.usedUsd} max={v.modal.freeUsd || 1} tone={v.modal.level === "warn" ? "amber" : "indigo"} />
        <Split
          items={[
            { label: "CPU", value: `${grouping.format(v.modal.cpuMinutes)} min` },
            { label: "GPU", value: `${grouping.format(v.modal.gpuMinutes)} min` },
          ]}
        />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {v.modal.overUsd > 0
            ? `${formatUSD(v.modal.overUsd)} over the free credit — added to Paid services.`
            : `Estimate. Free credit — not counted in the ${formatINR(v.paid.capInr)} unless it runs out.`}
        </p>
      </Meter>

      <Meter title="Free limits" big={`${grouping.format(v.google.used)} of ${grouping.format(v.google.free)}`} testid="meter-free">
        <ProgressBar value={v.google.used} max={v.google.free || 1} tone={v.google.used >= v.google.free ? "amber" : "indigo"} />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Google free voice characters used this month</p>
        <p className="mt-1 text-sm">
          About {grouping.format(v.youtube.used)} of {grouping.format(v.youtube.daily)} units
        </p>
        <ProgressBar value={v.youtube.used} max={v.youtube.daily} tone={v.youtube.used >= v.youtube.daily * 0.8 ? "amber" : "indigo"} />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">YouTube daily limit, used today (resets at 1:30 PM IST)</p>
      </Meter>

      <Meter title="Supabase files" big={`About ${v.files.sentGb} GB of ${v.files.quotaGb} GB`} testid="meter-files">
        <ProgressBar value={v.files.sentGb} max={v.files.quotaGb || 1} tone={tone(v.files.level)} />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Data sent out this month (estimate)</p>
        <p className="text-sm">Stored now: {formatBytes(v.files.storedBytes)}</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Deleted within 24 hours</p>
        {v.files.tip ? <p className={cn("text-xs font-medium", v.files.level === "stop" ? "text-accent" : "text-amber-600 dark:text-amber-400")}>{v.files.tip}</p> : null}
      </Meter>
    </div>
  );
}

function Activity({ v, filter }: { v: UsageView; filter: ActivityFilter }) {
  if (!v.activity || !v.filterOptions) return null;
  const rows = v.activity;
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="activity">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-heading text-xl leading-tight">Every paid action</h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Paid services and Claude, newest first. Only you can see this list.</p>
        </div>
        <DownloadCsv month={v.month.key} filter={filter} />
      </div>
      <div className="mt-3">
        <ActivityFilters options={v.filterOptions} value={filter} />
      </div>
      {rows.length === 0 ? (
        <EmptyState className="mt-3" text="No paid actions match these filters." />
      ) : (
        <ul className="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
          {rows.slice(0, 300).map((r) => (
            <li key={r.id} className="grid grid-cols-1 gap-1 py-3 text-sm md:grid-cols-[9rem_1fr_8rem_7rem] md:items-center md:gap-3" data-testid="activity-row">
              <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatDate(r.at)} · {formatTime(r.at).replace(" IST", "")}
              </span>
              <span className="min-w-0 break-words">
                <span className="font-medium">{r.what}</span>
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                  {r.who} · {r.service}
                  {r.units ? ` · ${r.units}` : ""}
                </span>
              </span>
              <span className="tabular-nums md:text-right">
                {formatINR(r.amountInr)}
                {r.amountUsd !== null ? <span className="ml-1 text-xs text-zinc-500 dark:text-zinc-400">({formatUSD(r.amountUsd)})</span> : null}
              </span>
              <span className="md:text-right">
                <Pill tone={r.status === "Final" ? "grey" : r.status === "Reserved" ? "amber" : "green"}>{r.status}</Pill>
              </span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 300 ? <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">Showing the newest 300. Download CSV for all {grouping.format(rows.length)}.</p> : null}
    </section>
  );
}

function PerVideo({ v }: { v: UsageView }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="per-video">
      <h2 className="font-heading text-xl leading-tight">Cost per video</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">This month&apos;s videos with what they cost.</p>
      {v.perVideo.rows.length === 0 ? (
        <EmptyState className="mt-3" text="No video has used paid services, Claude or the worker this month." />
      ) : (
        <>
          <ul className="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
            {v.perVideo.rows.map((r) => (
              <li key={r.projectId} className="grid grid-cols-1 gap-1 py-3 text-sm md:grid-cols-[1fr_8rem_8rem_8rem] md:items-center md:gap-3">
                <span className="min-w-0 break-words font-medium">{r.title}</span>
                <span className="tabular-nums md:text-right">
                  <span className="text-zinc-500 md:hidden dark:text-zinc-400">Paid </span>
                  {formatINR(r.paidInr)}
                </span>
                <span className="tabular-nums md:text-right">
                  <span className="text-zinc-500 md:hidden dark:text-zinc-400">Claude </span>
                  {formatINR(r.claudeInr)}
                </span>
                <span className="tabular-nums md:text-right">
                  <span className="text-zinc-500 md:hidden dark:text-zinc-400">Worker </span>
                  {grouping.format(r.modalMinutes)} min
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm font-medium" data-testid="per-video-average">
            Average {formatINR(v.perVideo.averageInr)} per video
          </p>
        </>
      )}
    </section>
  );
}

async function UsageBody({ search, owner }: { search: Search; owner: boolean }) {
  const me = { role: owner ? ("owner" as const) : ("editor" as const) };
  const filter: ActivityFilter = {
    meter: search.meter === "paid" || search.meter === "claude" ? search.meter : undefined,
    service: search.service || undefined,
    project: search.project || undefined,
    person: search.person || undefined,
  };
  let v: UsageView;
  try {
    v = await loadUsage(me, search.month ?? null, filter);
  } catch {
    return <UsageError />;
  }
  return (
    <div className="space-y-6">
      <MonthPicker months={v.months} value={v.month.key} />
      {!v.spentAnything ? <EmptyState text="Nothing spent this month." /> : null}
      <MeterCards v={v} />
      <PerVideo v={v} />
      <Activity v={v} filter={filter} />
      {v.prices ? <PricesEditor prices={v.prices} usdRate={v.usdRate} /> : null}
    </div>
  );
}

function UsageSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading usage">
      <Skeleton className="h-11 w-60" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
      <Skeleton className="h-48" />
    </div>
  );
}

/** Usage (Phase 17): where the money and free credits go this month. Meters for everyone; the list and prices for the owner. */
export default async function UsagePage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMember();
  const search = await searchParams;
  return (
    <div>
      <PageHeader title="Usage" line="Where the money and free credits go this month, against your limits." />
      <Suspense fallback={<UsageSkeleton />}>
        <UsageBody search={search} owner={isOwner(me)} />
      </Suspense>
    </div>
  );
}
