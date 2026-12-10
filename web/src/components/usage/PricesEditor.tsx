"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button, inputClass, useToast } from "@/components/ui";
import { formatDate, formatINR } from "@/lib/format";
import type { PriceRow } from "@/lib/usage";
import { savePriceAction } from "@/app/(app)/usage/actions";

const METER_LABEL = { paid: "Paid services", claude: "Claude credit", modal: "Worker free credit" } as const;

function toField(v: number | null): string {
  return v === null ? "" : String(v);
}
function toNumber(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

function PriceForm({ row }: { row: PriceRow }) {
  const router = useRouter();
  const toast = useToast();
  const [usd, setUsd] = useState(toField(row.priceUsd));
  const [inr, setInr] = useState(toField(row.priceInr));
  const [free, setFree] = useState(String(row.freeUnits));
  const [busy, setBusy] = useState(false);
  const changed = usd !== toField(row.priceUsd) || inr !== toField(row.priceInr) || free !== String(row.freeUnits);

  async function save() {
    const priceUsd = toNumber(usd);
    const priceInr = toNumber(inr);
    const freeUnits = toNumber(free) ?? 0;
    if (Number.isNaN(priceUsd) || Number.isNaN(priceInr) || Number.isNaN(freeUnits)) {
      toast("Enter numbers only.", "error");
      return;
    }
    setBusy(true);
    const r = await savePriceAction({ key: row.key, priceUsd, priceInr, freeUnits });
    setBusy(false);
    if (!r.ok) {
      toast(r.error, "error");
      return;
    }
    toast(r.message ?? "Saved.", "ok");
    router.refresh();
  }

  return (
    <li className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950" data-testid={`price-${row.key}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{row.label}</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {METER_LABEL[row.meter]} · per {row.unitLabel}
        </p>
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-4 sm:items-end">
        <label className="text-xs text-zinc-500 dark:text-zinc-400">
          Price in $
          <input className={inputClass} inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} aria-label={`${row.label} price in dollars`} />
        </label>
        <label className="text-xs text-zinc-500 dark:text-zinc-400">
          Price in ₹ (wins over $)
          <input className={inputClass} inputMode="decimal" value={inr} onChange={(e) => setInr(e.target.value)} aria-label={`${row.label} price in rupees`} />
        </label>
        <label className="text-xs text-zinc-500 dark:text-zinc-400">
          Free {row.unitLabel}s per month
          <input className={inputClass} inputMode="numeric" value={free} onChange={(e) => setFree(e.target.value)} aria-label={`${row.label} free units per month`} />
        </label>
        <Button onClick={save} loading={busy} disabled={!changed}>
          Save
        </Button>
      </div>
      <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
        {row.updatedBy && row.updatedAt ? `Last changed by ${row.updatedBy} on ${formatDate(row.updatedAt)}` : row.updatedAt ? `Last changed on ${formatDate(row.updatedAt)}` : "Not changed yet"}
      </p>
    </li>
  );
}

/** Owner-only, folded by default: every price the app uses to work out a cost before it runs. */
export function PricesEditor({ prices, usdRate }: { prices: PriceRow[]; usdRate: number }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900" data-testid="prices">
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>
          <span className="block font-heading text-xl leading-tight">Prices</span>
          <span className="block text-sm text-zinc-500 dark:text-zinc-400">
            What each service costs. ₹ per $ is {formatINR(usdRate)}
            {" — "}
            <Link href="/settings?tab=budget" className="text-indigo-600 underline underline-offset-2 dark:text-indigo-400" onClick={(e) => e.stopPropagation()}>
              change it in Settings
            </Link>
            .
          </span>
        </span>
        <ChevronDown className={`h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <ul className="mt-3 space-y-3">
          {prices.map((p) => (
            <PriceForm key={p.key} row={p} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
