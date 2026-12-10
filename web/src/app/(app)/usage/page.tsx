import type { Metadata } from "next";
import { Suspense } from "react";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, Skeleton } from "@/components/ui";
import { MonthPicker } from "@/components/usage/MonthPicker";
import { UsageBody } from "@/components/usage/UsageBody";
import type { ActivityQuery } from "@/components/usage/ActivityList";
import { isMonthKey, istMonthKey, monthLabel, recentMonths } from "@/lib/usage-core";

export const metadata: Metadata = { title: "Usage" };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;
const ID = /^[0-9a-f-]{36}$/i;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

function UsageSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading">
      {[0, 1, 2, 3, 4].map((k) => (
        <Card key={k}>
          <Skeleton className="h-6 w-40" />
          <Skeleton className="mt-3 h-8 w-48" />
          <Skeleton className="mt-3 h-2 w-full" />
        </Card>
      ))}
    </div>
  );
}

/** Usage (Phase 17): every ₹ and credit by meter and month, from the studio's own spending records. */
export default async function UsagePage({ searchParams }: { searchParams: Search }) {
  const me = await requireMember();
  const sp = await searchParams;
  const now = new Date();
  const month = isMonthKey(one(sp.month)) ? (one(sp.month) as string) : istMonthKey(now);
  const pick = (k: string, ok: (v: string) => boolean) => {
    const v = one(sp[k]);
    return v && ok(v) ? v : undefined;
  };
  const query: ActivityQuery = {
    month,
    meter: pick("meter", (v) => v === "paid" || v === "claude"),
    service: pick("service", (v) => /^[a-z_]{2,20}$/.test(v)),
    project: pick("project", (v) => ID.test(v)),
    member: pick("member", (v) => ID.test(v)),
  };
  const months = recentMonths(now, 12);
  if (!months.includes(month)) months.push(month);
  const owner = me.role === "owner";
  return (
    <div>
      <PageHeader
        title="Usage"
        line="Where the money and free credits go this month. Paid services stop at the monthly limit; free tools keep working."
        action={<MonthPicker months={months.map((k) => ({ key: k, label: monthLabel(k) }))} value={month} />}
      />
      <Suspense key={JSON.stringify(query)} fallback={<UsageSkeleton />}>
        <UsageBody query={query} owner={owner} />
      </Suspense>
    </div>
  );
}
