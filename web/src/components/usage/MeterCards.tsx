import { Card, CardTitle, ProgressBar } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatBytes, formatINR, formatUSD } from "@/lib/format";
import type { UsageView } from "@/lib/usage";

/** Supabase bills data out in decimal gigabytes. */
const GB = 1e9;
const group = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const tone = (level: "ok" | "warn" | "stopped" | "high") => (level === "stopped" || level === "high" ? "red" : level === "warn" ? "amber" : "indigo");

function Split({ items }: { items: { label: string; value: string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
      {items.map((i) => (
        <li key={i.label}>
          {i.label} <span className="tabular-nums text-zinc-700 dark:text-zinc-300">{i.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Big({ children, level }: { children: React.ReactNode; level?: "ok" | "warn" | "stopped" | "high" }) {
  return (
    <p className={cn("mt-2 text-2xl font-semibold tabular-nums", (level === "stopped" || level === "high") && "text-accent", level === "warn" && "text-amber-600 dark:text-amber-400")}>{children}</p>
  );
}

/** The five meter cards on the Usage page (every member sees these; no prices, no ledger rows). */
export function MeterCards({ view }: { view: UsageView }) {
  const { paid, claude, modal, google, youtube, files, egress } = view;
  const egressGb = egress.bytes / GB;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="usage-meters">
      <Card data-testid="meter-paid">
        <CardTitle>Paid services</CardTitle>
        <Big level={paid.level}>
          {formatINR(paid.spentInr)} of {formatINR(paid.capInr)}
        </Big>
        <ProgressBar className="mt-2" value={paid.spentInr} max={paid.capInr || 1} tone={tone(paid.level)} label={undefined} />
        {paid.level === "stopped" ? <p className="mt-1 text-sm font-medium text-accent">Paid actions stopped</p> : null}
        {paid.level === "warn" ? <p className="mt-1 text-sm font-medium text-amber-600 dark:text-amber-400">{Math.floor(paid.percent)}% used</p> : null}
        <Split items={paid.split.map((s) => ({ label: s.label, value: formatINR(s.inr) }))} />
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">At this pace: about {formatINR(paid.paceInr)} by month end</p>
      </Card>

      <Card data-testid="meter-claude">
        <CardTitle>Claude credit</CardTitle>
        <Big level={claude.level}>
          {formatUSD(claude.spentUsd)} ({formatINR(claude.spentInr)}) of {formatUSD(claude.capUsd)}
        </Big>
        <ProgressBar className="mt-2" value={claude.spentInr} max={claude.capUsd * view.usdRate || 1} tone={tone(claude.level)} />
        {claude.level === "stopped" ? <p className="mt-1 text-sm font-medium text-accent">Claude buttons stopped</p> : null}
        {claude.level === "warn" ? <p className="mt-1 text-sm font-medium text-amber-600 dark:text-amber-400">{Math.floor(claude.percent)}% used</p> : null}
        <Split items={claude.split.map((s) => ({ label: s.label, value: formatUSD(s.usd) }))} />
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Its own limit, separate from the paid services.</p>
      </Card>

      <Card data-testid="meter-modal">
        <CardTitle>Worker free credit</CardTitle>
        <Big level={modal.level}>
          {formatUSD(modal.usedUsd)} of {formatUSD(modal.freeUsd)} used
        </Big>
        <ProgressBar className="mt-2" value={modal.usedUsd} max={modal.freeUsd || 1} tone={modal.level === "warn" ? "amber" : "green"} />
        <Split
          items={[
            { label: "CPU", value: `${group.format(modal.cpuMinutes)} min` },
            { label: "Graphics card", value: `${group.format(modal.gpuMinutes)} min` },
          ]}
        />
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          {modal.overUsd > 0
            ? `Over the free credit by ${formatUSD(modal.overUsd)} — added to Paid services.`
            : `An estimate. Free credit — not counted in the ${formatINR(paid.capInr)} limit unless it runs out.`}
        </p>
      </Card>

      <Card data-testid="meter-free">
        <CardTitle>Free allowances</CardTitle>
        <p className="mt-2 text-sm">
          <span className="font-semibold tabular-nums">{group.format(google.used)}</span> of {group.format(google.free)} free Google voice characters used
        </p>
        <ProgressBar className="mt-2" value={google.used} max={google.free || 1} tone={google.used >= google.free && google.free > 0 ? "amber" : "green"} />
        <p className="mt-4 text-sm">
          About <span className="font-semibold tabular-nums">{group.format(youtube.usedToday)}</span> of {group.format(youtube.daily)} YouTube units used today
        </p>
        <ProgressBar className="mt-2" value={youtube.usedToday} max={youtube.daily} tone={youtube.usedToday >= youtube.daily * 0.8 ? "amber" : "green"} />
        <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">YouTube&rsquo;s count starts again at 1:30 PM IST (12:30 PM IST in US summer).</p>
      </Card>

      <Card data-testid="meter-files">
        <CardTitle>Stored files</CardTitle>
        <p className="mt-2 text-sm">
          Stored now: <span className="font-semibold tabular-nums">{formatBytes(files.storedBytes)}</span> (deleted after 10 days, or once downloaded)
        </p>
        <p className="mt-3 text-sm">
          Data sent out this month: about <span className={cn("font-semibold tabular-nums", egress.level === "high" && "text-accent", egress.level === "warn" && "text-amber-600 dark:text-amber-400")}>{egressGb < 1 ? formatBytes(egress.bytes) : `${group.format(egressGb)} GB`}</span> of {group.format(egress.quotaGb)} GB (estimate)
        </p>
        <ProgressBar className="mt-2" value={egressGb} max={egress.quotaGb} tone={egress.level === "high" ? "red" : egress.level === "warn" ? "amber" : "green"} />
        {egress.level !== "ok" ? (
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">Download finished videos once, and avoid replaying full videos many times.</p>
        ) : null}
      </Card>
    </div>
  );
}
