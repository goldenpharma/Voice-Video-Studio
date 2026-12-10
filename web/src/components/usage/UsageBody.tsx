import "server-only";
import { Card } from "@/components/ui";
import { RetryError } from "@/components/projects/RetryError";
import { MeterCards } from "@/components/usage/MeterCards";
import { ActivityList, PerVideoTable, type ActivityQuery } from "@/components/usage/ActivityList";
import { PricesEditor } from "@/components/usage/PricesEditor";
import { listPrices, loadUsage, usagePrivate } from "@/lib/usage";

/** The Usage page body. The ledger rows and prices are read only for the owner (A17.5). */
export async function UsageBody({ query, owner }: { query: ActivityQuery; owner: boolean }) {
  let data;
  try {
    data = await loadUsage(query.month);
  } catch {
    return <RetryError reason="Could not read this month's usage." fix="Wait a moment and try again." />;
  }
  const { view, rows } = data;
  let priv = null;
  let prices = null;
  if (owner) {
    try {
      [priv, prices] = await Promise.all([usagePrivate(rows, query), listPrices()]);
    } catch {
      priv = null;
    }
  }
  return (
    <div className="space-y-6">
      {view.nothingSpent ? (
        <Card>
          <p className="font-medium">Nothing spent this month.</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Paid voices, AI pictures, AI clips and Claude buttons show here as soon as they are used.</p>
        </Card>
      ) : null}
      <MeterCards view={view} />
      {owner && priv ? (
        <>
          <ActivityList data={priv} query={query} />
          <PerVideoTable data={priv.perVideo} />
          {prices ? <PricesEditor prices={prices} usdRate={view.usdRate} /> : null}
        </>
      ) : null}
      {owner && !priv ? <RetryError reason="Could not read the list of paid actions." fix="Wait a moment and try again." /> : null}
      {!owner ? <p className="text-sm text-zinc-500 dark:text-zinc-400">The list of paid actions and the prices are for the owner.</p> : null}
    </div>
  );
}

